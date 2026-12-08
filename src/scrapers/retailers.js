// Adapters for retailers beyond the supermarket chains, grouped by platform so one parser serves
// every store on that platform. Each source is verified separately (see sources.js): a generic
// Shopify parser does NOT mean a Shopify retailer is supported.
//
// Output is the scraper's normal price record (normalize.js), so it goes through the same runner,
// change detection and ingest endpoint as Woolworths and Foodstuffs.
//
// Never invented: a missing barcode stays null, a missing stock flag stays null, a price that
// can't be read skips the row (counted), and nothing is assigned to a store the source didn't name.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodeHtml, money, priceRecord, storeRecord } from '../lib/normalize.js';
import { guardedGet, SourceBlocked } from '../lib/guard.js';
import { StoreSkipped } from '../lib/run.js';
import { collectionRefusal } from '../sources.js';

// ---------------------------------------------------------------------------------------------
// Barcodes: keep only GTIN-8/12/13/14 with a valid check digit; anything else becomes null.

export function validGtin(value) {
  const digits = String(value ?? '').replace(/\s/g, '');
  if (!/^(\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits)) return null;
  const body = digits.slice(0, -1).split('').reverse().map(Number);
  const sum = body.reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === Number(digits.at(-1)) ? digits : null;
}

// ---------------------------------------------------------------------------------------------
// Shopify storefront JSON (products.json page). One record per variant.

const SIZE_IN_TEXT = /(\d+(?:\.\d+)?\s*(?:x\s*\d+(?:\.\d+)?\s*)?(?:kg|g|ml|l|litre|litres|pk|pack|ea|each|tablets|capsules|sachets)\b)/i;

/**
 * @param {object} page   a products.json page: { products: [...] }
 * @param {{ domain: string }} source
 * @returns {{ records: object[], skipped: number }}
 */
export function parseShopifyProducts(page, source) {
  const records = [];
  let skipped = 0;
  for (const product of page?.products ?? []) {
    const image = product.images?.[0]?.src ?? null;
    for (const variant of product.variants ?? []) {
      const price = money(variant.price);
      if (!(price > 0)) { skipped++; continue; }
      const compareAt = money(variant.compare_at_price);
      const variantTitle = variant.title && variant.title !== 'Default Title' ? decodeHtml(variant.title) : '';
      const name = decodeHtml([product.title, variantTitle].filter(Boolean).join(' - '));
      const size = (variantTitle.match(SIZE_IN_TEXT) ?? product.title?.match(SIZE_IN_TEXT))?.[1] ?? null;
      records.push(priceRecord({
        product_id: `shopify:${variant.id}`,
        name,
        brand: product.vendor ? decodeHtml(product.vendor) : null,
        size_text: size,
        barcode: validGtin(variant.barcode),
        category: product.product_type || null,
        price,
        regular_price: compareAt && compareAt > price ? compareAt : price,
        in_stock: typeof variant.available === 'boolean' ? variant.available : null,
        image_url: image,
        product_url: product.handle ? `https://${source.domain}/products/${product.handle}?variant=${variant.id}` : null,
      }));
    }
  }
  return { records, skipped };
}

// ---------------------------------------------------------------------------------------------
// WooCommerce Store API (/wp-json/wc/store/v1/products). Prices come in minor units.

export function parseWooProducts(list) {
  const records = [];
  let skipped = 0;
  for (const product of Array.isArray(list) ? list : []) {
    const prices = product.prices ?? {};
    if (prices.currency_code && prices.currency_code !== 'NZD') { skipped++; continue; }
    const scale = 10 ** Number(prices.currency_minor_unit ?? 2);
    const price = money(Number(prices.price) / scale);
    if (!(price > 0)) { skipped++; continue; }
    const regular = money(Number(prices.regular_price) / scale);
    const name = decodeHtml(product.name ?? '');
    records.push(priceRecord({
      product_id: `woo:${product.id}`,
      name,
      size_text: name.match(SIZE_IN_TEXT)?.[1] ?? null,
      barcode: null, // the Store API doesn't carry GTINs
      category: product.categories?.[0]?.name ? decodeHtml(product.categories[0].name) : null,
      price,
      regular_price: regular && regular > price ? regular : price,
      in_stock: typeof product.is_in_stock === 'boolean' ? product.is_in_stock : null,
      image_url: product.images?.[0]?.src ?? null,
      product_url: product.permalink ?? null,
    }));
  }
  return { records, skipped };
}

// ---------------------------------------------------------------------------------------------
// PriceSmart merchant feed (app/docs/merchant-feed). The app re-validates everything on import;
// this side only maps rows and refuses rows that must never reach a consumer comparison.

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((value) => value !== '')) rows.push(row);
  const [header = [], ...body] = rows;
  const keys = header.map((key) => key.trim().replace(/^﻿/, ''));
  return body.map((values) => Object.fromEntries(keys.map((key, index) => [key, (values[index] ?? '').trim()])));
}

const truthy = (value) => /^(true|yes|1)$/i.test(String(value ?? '').trim());
const falsy = (value) => /^(false|no|0)$/i.test(String(value ?? '').trim());
const exactMoney = (value) => (/^\d+(\.\d{1,2})?$/.test(String(value ?? '').trim()) ? money(value) : null);

/**
 * @returns {{ records: object[], rejected: { row: number, reason: string }[] }}
 */
export function mapFeedRows(rows, source) {
  const records = [];
  const rejected = [];
  const knownStores = new Set(source.stores.map((store) => store.store_id));
  rows.forEach((row, index) => {
    const line = index + 2;
    const reject = (reason) => rejected.push({ row: line, reason });
    if ((row.currency || 'NZD').toUpperCase() !== 'NZD') return reject('not NZD');
    if (truthy(row.trade_only)) return reject('trade-only price: never in consumer comparisons');
    if (!truthy(row.gst_included)) return reject(falsy(row.gst_included) ? 'ex-GST price: never in consumer comparisons' : 'GST status unknown: not guessed');
    if (truthy(row.membership_required)) return reject('needs a membership: send it as member_price instead');
    if (!row.retailer_product_id || !row.product_name || !row.observed_at || Number.isNaN(Date.parse(row.observed_at))) return reject('missing product id, name or observed_at');
    const storeId = row.store_id || 'online';
    if (!knownStores.has(storeId)) return reject(`store "${storeId}" isn't one of this source's stores`);
    const price = exactMoney(row.current_price);
    if (!(price > 0)) return reject('no readable current_price (discount-only rows are not prices)');
    const regular = exactMoney(row.regular_price);
    const multibuy = (row.promotion_type || '').toLowerCase() === 'multibuy';
    const size = feedSize(row);
    records.push({
      store_id: storeId,
      record: priceRecord({
        product_id: `feed:${row.retailer_product_id}`,
        name: [row.product_name, row.variant].filter(Boolean).join(' - '),
        brand: row.brand || null,
        size_text: size.text,
        size_value: size.value,
        size_unit: size.unit,
        barcode: validGtin(row.barcode),
        category: row.category || null,
        price,
        regular_price: regular && regular > price ? regular : price,
        member_price: exactMoney(row.member_price),
        multibuy_qty: multibuy ? Number.parseInt(row.promotion_quantity, 10) || null : null,
        multibuy_total: multibuy ? exactMoney(row.promotion_total) : null,
        promo_label: row.promotion_type ? [row.promotion_type, row.promotion_end ? `ends ${row.promotion_end}` : ''].filter(Boolean).join(', ') : null,
        in_stock: row.stock_status ? row.stock_status !== 'out_of_stock' : null,
        image_url: null, // images only once the retailer has allowed them
        product_url: /^https:\/\//.test(row.product_url ?? '') ? row.product_url : null,
      }),
    });
  });
  return { records, rejected };
}

const FEED_UNITS = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000], each: ['ea', 1], wash: ['ea', 1], tablet: ['ea', 1], capsule: ['ea', 1], sheet: ['ea', 1], bag: ['ea', 1] };

/** Pack size from the feed's own numbers: "3 x 80 each" is 240 each. Unknown units stay unknown. */
export function feedSize(row) {
  const quantity = Number(row.pack_quantity);
  const items = Number(row.items_per_pack || 1);
  const unit = FEED_UNITS[(row.pack_unit || '').toLowerCase()];
  if (!(quantity > 0) || !(items >= 1) || !unit) return { text: null, value: null, unit: null };
  const total = Number(row.total_pack_quantity) > 0 ? Number(row.total_pack_quantity) : quantity * items;
  const label = row.pack_unit.toLowerCase() === 'each' ? ' pack' : row.pack_unit.toLowerCase();
  return {
    text: items > 1 ? `${items} x ${quantity}${label}` : `${quantity}${label}`,
    value: Math.round(total * unit[1] * 1000) / 1000,
    unit: unit[0],
  };
}

/** A feed with more than this share of bad rows is rejected whole, so a broken file publishes nothing. */
export const FEED_MAX_REJECT_SHARE = 0.05;

// ---------------------------------------------------------------------------------------------
// Scraper objects for the runner.

const SHOPIFY_PAGE = 250;
const MAX_PAGES = 200;

/**
 * Builds the runner scraper for one source. With `fixtureDir`, reads saved fixture files instead
 * of the network (used to test the runner end to end; never for a real ingest).
 */
export function makeSourceScraper(source, { fixtureDir = null, env = process.env, deps = {} } = {}) {
  const fixture = async (name) => JSON.parse(await readFile(join(fixtureDir, name), 'utf8'));
  return {
    id: source.id,
    source,
    async run(ctx) {
      if (!fixtureDir) {
        const refusal = collectionRefusal(source, env);
        if (refusal) {
          ctx.log(`not collecting: ${refusal}`);
          return;
        }
      }
      const stores = ctx.selectStores(source.stores.map((store) => storeRecord({ ...store, url: source.domain ? `https://${source.domain}/` : null })));
      await ctx.addStores(stores);
      await ctx.forEachStore(stores, (store) => ctx.scrapeStore(store, async (emit) => {
        try {
          if (source.platform === 'shopify') {
            for (let page = 1; page <= (ctx.maxPages || MAX_PAGES); page++) {
              const body = fixtureDir ? await fixture(`${source.id}-products-${page}.json`).catch(() => ({ products: [] }))
                : await guardedGet(source, `https://${source.domain}/products.json?limit=${SHOPIFY_PAGE}&page=${page}`, { env, deps });
              const { records, skipped } = parseShopifyProducts(body, source);
              if (skipped) ctx.log(`${store.name}: page ${page}: ${skipped} variants without a readable price skipped`);
              await emit(records);
              if ((body.products ?? []).length < SHOPIFY_PAGE) break;
            }
          } else if (source.platform === 'woocommerce') {
            for (let page = 1; page <= (ctx.maxPages || MAX_PAGES); page++) {
              const list = fixtureDir ? await fixture(`${source.id}-products-${page}.json`).catch(() => [])
                : await guardedGet(source, `https://${source.domain}/wp-json/wc/store/v1/products?per_page=100&page=${page}`, { env, deps });
              const { records } = parseWooProducts(list);
              await emit(records);
              if (list.length < 100) break;
            }
          } else {
            const file = fixtureDir ? join(fixtureDir, `${source.id}-feed.csv`) : env[`FEED_${source.id.toUpperCase()}_FILE`];
            if (!file) throw new StoreSkipped('no feed file supplied');
            const text = await readFile(file, 'utf8');
            const rows = file.endsWith('.json') ? JSON.parse(text) : parseCsv(text);
            const { records, rejected } = mapFeedRows(rows, source);
            for (const problem of rejected.slice(0, 10)) ctx.log(`feed row ${problem.row} rejected: ${problem.reason}`);
            if (!records.length || rejected.length > rows.length * FEED_MAX_REJECT_SHARE) {
              throw new Error(`feed rejected whole: ${rejected.length} of ${rows.length} rows bad (limit ${FEED_MAX_REJECT_SHARE * 100}%)`);
            }
            await emit(records.filter((entry) => entry.store_id === store.store_id).map((entry) => entry.record));
          }
        } catch (error) {
          // A block stops this source; the store fails, so no prices are marked removed.
          if (error instanceof SourceBlocked) ctx.log(`STOPPED: ${error.reason}`);
          throw error;
        }
      }));
    },
  };
}
