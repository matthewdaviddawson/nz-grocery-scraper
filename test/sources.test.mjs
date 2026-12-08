import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SOURCES, collectionRefusal, findSourceById } from '../src/sources.js';
import { guardedGet, looksBlocked, resetGuard, robotsAllows, SourceBlocked } from '../src/lib/guard.js';
import { HttpError } from '../src/lib/http.js';
import { mapFeedRows, parseCsv, parseShopifyProducts, parseWooProducts, validGtin, makeSourceScraper, parseCommonsenseSpecials, parseShopifyCollectionHtml, sizeFromProductTitle } from '../src/scrapers/retailers.js';
import { Run } from '../src/lib/run.js';
import { loadConfig } from '../src/config.js';

const FIXTURES = join(import.meta.dirname, 'fixtures', 'sources');
const fixture = async (name) => JSON.parse(await readFile(join(FIXTURES, name), 'utf8'));
const approved = (id, extra = {}) => ({ ...findSourceById(id), status: 'approved', permissionRef: 'test-only', ...extra });

const OWNER_DECIDED = ['commonsense_organics', 'the_meat_box'];

test('every new-retailer source starts off, with a recorded blocker, except the two the owner decided', () => {
  assert.deepEqual(SOURCES.filter((source) => source.status === 'approved').map((source) => source.id).sort(), OWNER_DECIDED);
  for (const id of OWNER_DECIDED) assert.match(findSourceById(id).permissionRef, /owner decision.*no agreement with the retailer/);
  for (const source of SOURCES.filter((entry) => !OWNER_DECIDED.includes(entry.id))) {
    assert.notEqual(source.status, 'approved', source.id);
    assert.equal(source.permissionRef, null, source.id);
    assert.ok(source.blocker.length > 10, source.id);
    // Switched on but not in a bounded sample run: every source refuses.
    assert.match(collectionRefusal(source, { [`SOURCE_${source.id.toUpperCase()}`]: 'on' }), source.status === 'sample-only' ? /Sample only/ : /Not approved/);
    assert.ok(source.id.length <= 20 && /^[a-z0-9_]+$/.test(source.id), `${source.id} must fit the ingest chain column`);
  }
});

test('approval alone is not enough: the run must also switch the source on', () => {
  const source = approved('paddock_to_pantry');
  assert.match(collectionRefusal(source, {}), /SOURCE_PADDOCK_TO_PANTRY=on/);
  assert.equal(collectionRefusal(source, { SOURCE_PADDOCK_TO_PANTRY: 'on' }), null);
  assert.match(collectionRefusal({ ...source, permissionRef: null }, { SOURCE_PADDOCK_TO_PANTRY: 'on' }), /permission reference/);
});

test('the guard makes no request for an unapproved source', async () => {
  resetGuard();
  let calls = 0;
  const deps = { get: async () => { calls++; return {}; } };
  for (const source of SOURCES.filter((entry) => !OWNER_DECIDED.includes(entry.id))) {
    await assert.rejects(guardedGet(source, `https://${source.domain ?? 'example.invalid'}/products.json`, { env: { [`SOURCE_${source.id.toUpperCase()}`]: 'on' }, deps }), SourceBlocked);
  }
  assert.equal(calls, 0);
});

test('the guard keeps to the source domain, https and robots.txt', async () => {
  resetGuard();
  const env = { SOURCE_BIN_INN_ROTORUA: 'on', SOURCE_PADDOCK_TO_PANTRY: 'on' };
  const deps = { get: async () => [] };
  const rotorua = approved('bin_inn_rotorua');
  await assert.rejects(guardedGet(rotorua, 'https://bininnrotorua.co.nz/wp-json/wc/store/v1/products', { env, deps }), /robots.txt disallows/);
  const paddock = approved('paddock_to_pantry');
  await assert.rejects(guardedGet(paddock, 'https://evil.example/products.json', { env, deps }), /is not paddocktopantry/);
  await assert.rejects(guardedGet(paddock, 'http://paddocktopantry.co.nz/products.json', { env, deps }), /https only/);
  assert.equal(robotsAllows(paddock, '/products.json'), true);
  assert.equal(robotsAllows(paddock, '/checkout/x'), false);
});

test('a 403 or a challenge page stops the source for the rest of the run', async () => {
  resetGuard();
  const env = { SOURCE_PADDOCK_TO_PANTRY: 'on' };
  const source = approved('paddock_to_pantry');
  let calls = 0;
  const forbidden = { get: async (url) => { calls++; throw new HttpError(403, url, ''); } };
  await assert.rejects(guardedGet(source, 'https://paddocktopantry.co.nz/products.json', { env, deps: forbidden }), /blocked \(HTTP 403\)/);
  await assert.rejects(guardedGet(source, 'https://paddocktopantry.co.nz/products.json?page=2', { env, deps: forbidden }), /stopped earlier this run/);
  assert.equal(calls, 1);
  resetGuard();
  const challenge = { get: async () => '<html><title>Just a moment...</title></html>' };
  await assert.rejects(guardedGet(source, 'https://paddocktopantry.co.nz/pages/x', { env, json: false, deps: challenge }), /blocked/);
  assert.equal(looksBlocked('<div class="cf-chl-widget">'), true);
  assert.equal(looksBlocked('<h1>Rolled oats</h1>'), false);
});

test('GTINs are kept only with a valid check digit', () => {
  assert.equal(validGtin('9415007012344'), '9415007012344');
  assert.equal(validGtin('9415007012345'), null);
  assert.equal(validGtin('123'), null);
  assert.equal(validGtin(''), null);
});

test('Shopify: one record per variant, regular vs special, no invented barcode or price', async () => {
  const { records, skipped } = parseShopifyProducts(await fixture('paddock_to_pantry-products-1.json'), findSourceById('paddock_to_pantry'));
  assert.equal(records.length, 3);
  assert.equal(skipped, 1); // the $0.00 sample variant
  const [oats, oneLitre, twoLitre] = records;
  assert.equal(oats.product_id, 'shopify:50001');
  assert.equal(oats.price, 5.99);
  assert.equal(oats.regular_price, 7.49);
  assert.equal(oats.on_special, true);
  assert.equal(oats.barcode, '9415007012344');
  assert.equal(oats.size_value, 750);
  assert.equal(oats.product_url, 'https://paddocktopantry.co.nz/products/synthetic-rolled-oats-750g?variant=50001');
  assert.equal(oneLitre.name, 'SYNTHETIC Laundry Liquid - 1L');
  assert.equal(oneLitre.barcode, null); // "123" isn't a GTIN
  assert.equal(oneLitre.size_value, 1000);
  assert.equal(twoLitre.in_stock, false);
  assert.equal(twoLitre.on_special, false); // compare_at equal to price is not a special
});

test('WooCommerce: minor units, sale prices, NZD only', async () => {
  const { records, skipped } = parseWooProducts(await fixture('bin_inn_rotorua-products-1.json'));
  assert.equal(records.length, 2);
  assert.equal(skipped, 1); // AUD
  assert.deepEqual([records[0].price, records[0].regular_price, records[0].on_special, records[0].size_value], [6.99, 7.99, true, 900]);
  assert.equal(records[1].in_stock, false);
  assert.equal(records[1].barcode, null);
});

test('merchant feed: maps rows and refuses trade-only, ex-GST, unknown GST and member-only prices', async () => {
  const source = findSourceById('chemist_warehouse');
  const rows = parseCsv(await readFile(join(FIXTURES, 'chemist_warehouse-feed.csv'), 'utf8'));
  const { records, rejected } = mapFeedRows(rows, source);
  assert.equal(rejected.length, 0);
  const [wipes, tablets, shampoo] = records.map((entry) => entry.record);
  assert.deepEqual([wipes.price, wipes.regular_price, wipes.size_text, wipes.size_value, wipes.size_unit, wipes.barcode], [9.99, 12.99, '3 x 80 pack', 240, 'ea', '9415007012344']);
  assert.deepEqual([shampoo.size_value, shampoo.size_unit, tablets.size_value], [400, 'ml', 40]);
  assert.deepEqual([tablets.multibuy_qty, tablets.multibuy_total], [2, 26]);
  assert.equal(shampoo.in_stock, false);
  assert.ok(records.every((entry) => entry.store_id === 'online'));

  const base = rows[0];
  const bad = mapFeedRows([
    { ...base, trade_only: 'true' },
    { ...base, gst_included: 'false' },
    { ...base, gst_included: '' },
    { ...base, membership_required: 'true' },
    { ...base, currency: 'AUD' },
    { ...base, current_price: '', promotion_type: 'discount_only' },
    { ...base, current_price: '1.999' },
    { ...base, store_id: 'some-other-store' },
  ], source);
  assert.equal(bad.records.length, 0);
  assert.deepEqual(bad.rejected.map((problem) => problem.reason.split(':')[0]), [
    'trade-only price', 'ex-GST price', 'GST status unknown', 'needs a membership', 'not NZD',
    'no readable current_price (discount-only rows are not prices)', 'no readable current_price (discount-only rows are not prices)', 'store "some-other-store" isn\'t one of this source\'s stores',
  ]);
});

test('CSV parsing handles quotes, commas and CRLF', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n'), [{ a: 'x, y', b: 'say "hi"' }]);
});

test('config: sources only by name; fixtures never ingest anywhere but localhost', () => {
  assert.ok(!loadConfig([], {}).chains.includes('paddock_to_pantry'));
  assert.deepEqual(loadConfig(['--chains', 'paddock_to_pantry'], {}).chains, ['paddock_to_pantry']);
  assert.throws(() => loadConfig(['--chains', 'paddock_to_pantry', '--fixtures', 'x'], { INGEST_URL: 'https://pricesmart.nz/api/ingest/prices', INGEST_SECRET: 's' }), /only ingest to localhost/);
  assert.throws(() => loadConfig(['--chains', 'woolworths', '--fixtures', 'x'], {}), /only works with new-retailer sources/);
});

/** A minimal stand-in for the runner's ctx, recording what a scraper does. */
function fakeCtx() {
  const ctx = {
    maxPages: 0, logs: [], stores: [], emitted: [], failed: [],
    log: (message) => ctx.logs.push(message),
    selectStores: (stores) => stores,
    addStores: async (stores) => { ctx.stores.push(...stores); },
    forEachStore: async (stores, fn) => { for (const store of stores) await fn(store); },
    scrapeStore: async (store, fn) => {
      try { await fn(async (records) => ctx.emitted.push(...records.map((record) => ({ store: store.store_id, ...record })))); }
      catch (error) { ctx.failed.push(error.message); }
    },
  };
  return ctx;
}

test('without approval the runner logs why and collects nothing', async () => {
  const ctx = fakeCtx();
  await makeSourceScraper(findSourceById('paddock_to_pantry'), { env: {} }).run(ctx);
  assert.equal(ctx.stores.length, 0);
  assert.match(ctx.logs[0], /not collecting: Not approved/);
});

test('a feed with too many bad rows is rejected whole, so nothing is published or removed', async () => {
  const ctx = fakeCtx();
  const source = { ...approved('chemist_warehouse'), id: 'chemist_warehouse' };
  const csv = await readFile(join(FIXTURES, 'chemist_warehouse-feed.csv'), 'utf8');
  const broken = csv.replace(',true,,false,false,,sale', ',false,,false,false,,sale'); // first row becomes ex-GST
  const { writeFile, mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'feed-'));
  await writeFile(join(dir, 'feed.csv'), broken);
  await makeSourceScraper(source, { env: { SOURCE_CHEMIST_WAREHOUSE: 'on', FEED_CHEMIST_WAREHOUSE_FILE: join(dir, 'feed.csv') } }).run(ctx);
  assert.equal(ctx.emitted.length, 0);
  assert.match(ctx.failed[0], /feed rejected whole: 1 of 3 rows bad/);
});

// --- Bounded-sample sources ------------------------------------------------------------------

const html = (name) => readFile(join(FIXTURES, name), 'utf8');

test('a sample-only source fetches only in a bounded sample run, never on a schedule', () => {
  const source = { ...findSourceById('the_meat_box'), status: 'sample-only', permissionRef: null };
  const flag = { SOURCE_THE_MEAT_BOX: 'on' };
  assert.match(collectionRefusal(source, {}), /Sample only/);
  assert.match(collectionRefusal(source, { ...flag, SOURCE_RUN_MODE: 'full' }), /Sample only/);
  assert.match(collectionRefusal(source, { SOURCE_RUN_MODE: 'sample' }), /Switched off/);
  assert.equal(collectionRefusal(source, { ...flag, SOURCE_RUN_MODE: 'sample' }), null);
  assert.equal(loadConfig(['--chains', 'the_meat_box', '--max-pages', '2'], {}).sampleMode, true);
  assert.equal(loadConfig(['--chains', 'the_meat_box'], {}).sampleMode, false);
  assert.equal(loadConfig(['--chains', 'the_meat_box', '--max-pages', '2'], { INGEST_URL: 'https://pricesmart.nz/api/ingest/prices', INGEST_SECRET: 's' }).sampleMode, false);
  assert.equal(loadConfig(['--chains', 'the_meat_box', '--max-pages', '2'], { INGEST_URL: 'http://127.0.0.1:8799/api/ingest/prices', INGEST_SECRET: 's' }).sampleMode, true);
});

test('robots.txt wildcard rules are honoured, query strings included', () => {
  const meat = findSourceById('the_meat_box');
  assert.equal(robotsAllows(meat, '/collections/all-meat?page=2'), true);
  assert.equal(robotsAllows(meat, '/collections/all-meat?sort_by=price'), false);
  assert.equal(robotsAllows(meat, '/collections/all/x'), false);
  assert.equal(robotsAllows(meat, '/products/beef?preview_theme_id=1'), false);
  const cso = findSourceById('commonsense_organics');
  assert.equal(robotsAllows(cso, '/shop-online/specials/?start=24'), true);
  assert.equal(robotsAllows(cso, '/shop-online/SearchForm?q=oats'), false);
});

test('Commonsense specials: only special cards, current price only, nothing invented', async () => {
  const { records, cards, skipped } = parseCommonsenseSpecials(await html('commonsense_organics-specials-1.html'), findSourceById('commonsense_organics'));
  assert.equal(cards, 4);
  assert.equal(skipped, 2); // not on special; no readable price
  const [butter, almonds] = records;
  assert.deepEqual([butter.product_id, butter.price, butter.size_value, butter.size_unit, butter.sold_by], ['cso:synthetic-peanut-butter', 13.99, 700, 'g', 'each']);
  assert.equal(butter.regular_price, null); // the card doesn't show it
  assert.equal(butter.on_special, true);
  assert.equal(butter.in_stock, null);
  assert.equal(butter.barcode, null);
  assert.equal(butter.product_url, 'https://commonsenseorganics.co.nz/shop-online/grocery/spreads/synthetic-peanut-butter/');
  assert.equal(butter.category, 'grocery > spreads');
  assert.deepEqual([almonds.price, almonds.sold_by, almonds.unit_price, almonds.unit_price_measure, almonds.size_text], [49.9, 'kg', 49.9, 'kg', 'per kg']);
});

test('Shopify collection HTML: each size keeps its own price; no cheapest-variant price for every size', async () => {
  const { records, products, skipped } = parseShopifyCollectionHtml(await html('the_meat_box-collection-1.html'), findSourceById('the_meat_box'));
  assert.equal(products, 5); // the repeated card is counted once
  assert.equal(skipped, 2); // flowers; a $0 sample
  const small = records.find((r) => r.product_id === 'shopify:9011');
  const large = records.find((r) => r.product_id === 'shopify:9012');
  assert.deepEqual([small.name, small.price, small.regular_price, small.size_value, small.in_stock, small.barcode], ['SYNTHETIC Lamb Chops - 500g', 12.99, 12.99, 500, true, '9415007012344']);
  assert.deepEqual([large.name, large.price, large.regular_price, large.on_special, large.size_value, large.in_stock], ['SYNTHETIC Lamb Chops - 1kg', 22.99, 24.99, true, 1000, false]);
  assert.notEqual(small.price, large.price);
  assert.equal(large.product_url, 'https://www.themeatbox.co.nz/products/synthetic-lamb-chops?variant=9012');
  assert.equal(records.find((r) => r.product_id === 'shopify:9031').size_value, null); // listing title has no size
  assert.equal(sizeFromProductTitle('<title>Chicken Thigh, Boneless | Skinless - 500g | The Meat Box</title>'), '500g');
  assert.equal(sizeFromProductTitle('<title>Gift Card | The Meat Box</title>'), null);
});

test('the runner reads the size from the product page only when the listing lacks it', async () => {
  const ctx = fakeCtx();
  await makeSourceScraper(findSourceById('the_meat_box'), { fixtureDir: FIXTURES }).run(ctx);
  assert.deepEqual(ctx.failed, []);
  const steak = ctx.emitted.find((r) => r.product_id === 'shopify:9031');
  assert.deepEqual([steak.size_text, steak.size_value, steak.size_unit, steak.price, steak.store], ['2 x 160g', 320, 'g', 39.99, 'online-delivery']);
  assert.equal(ctx.emitted.length, 4);
});

test('a specials-only source never sends removals; a full catalogue still can', () => {
  const run = new Run({ outputDir: 'output', stateDir: 'state', ingestUrl: '', changesOnly: true, maxPages: 0, fullRefreshDay: -1 });
  assert.equal(run.chain({ id: 'commonsense_organics', source: findSourceById('commonsense_organics') }).removalsAllowed, false);
  assert.equal(run.chain({ id: 'the_meat_box', source: findSourceById('the_meat_box') }).removalsAllowed, true);
  assert.equal(run.chain({ id: 'woolworths' }).removalsAllowed, true);
});

test('a 429 rate limit stops the source at once: no retry, no further requests', async () => {
  resetGuard();
  const env = { SOURCE_THE_MEAT_BOX: 'on', SOURCE_RUN_MODE: 'sample' };
  const source = findSourceById('the_meat_box');
  let calls = 0;
  const limited = { get: async (url, options) => { calls++; assert.equal(options.retries, 0); throw new HttpError(429, url, 'local_rate_limited'); } };
  await assert.rejects(guardedGet(source, 'https://www.themeatbox.co.nz/products/x', { env, json: false, deps: limited }), /blocked \(HTTP 429\)/);
  await assert.rejects(guardedGet(source, 'https://www.themeatbox.co.nz/collections/all-meat?page=2', { env, json: false, deps: limited }), /stopped earlier this run/);
  assert.equal(calls, 1);
});

test('the two owner-approved sources run on a schedule only when switched on, at a polite pace', () => {
  for (const id of OWNER_DECIDED) {
    const source = findSourceById(id);
    assert.match(collectionRefusal(source, { SOURCE_RUN_MODE: 'full' }), /Switched off/);
    assert.equal(collectionRefusal(source, { [`SOURCE_${id.toUpperCase()}`]: 'on', SOURCE_RUN_MODE: 'full' }), null);
    assert.ok(source.minIntervalMs >= 3000);
  }
  assert.ok(findSourceById('the_meat_box').minIntervalMs >= 10000);
});

test('pack sizes read from product pages are cached, so later runs read only new products', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'sizes-'));
  try {
    const source = findSourceById('the_meat_box');
    const env = { SOURCE_THE_MEAT_BOX: 'on', SOURCE_RUN_MODE: 'full' };
    const urls = [];
    const get = async (url) => {
      urls.push(url);
      if (url.includes('/collections/')) return url.endsWith('page=1') ? html('the_meat_box-collection-1.html') : '<html></html>';
      return html('the_meat_box-product-synthetic-eye-fillet.html');
    };
    const run = async () => {
      resetGuard();
      const ctx = { ...fakeCtx(), config: { stateDir } };
      await makeSourceScraper(source, { env, deps: { get } }).run(ctx);
      return ctx;
    };
    const first = await run();
    assert.deepEqual(first.failed, []);
    assert.equal(first.emitted.find((r) => r.product_id === 'shopify:9031').size_text, '2 x 160g');
    const productReads = () => urls.filter((url) => url.includes('/products/')).length;
    assert.equal(productReads(), 1);
    const second = await run();
    assert.equal(second.emitted.find((r) => r.product_id === 'shopify:9031').size_text, '2 x 160g');
    assert.equal(productReads(), 1); // served from the cache: no second product-page read
  } finally {
    await rm(stateDir, { recursive: true, force: true });
  }
});
