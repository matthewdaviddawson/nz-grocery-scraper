// Retailers beyond the five supermarket chains. Mirrors the app's permission registry
// (app/shared/retailer-registry.ts), which is the authority on what PriceSmart may collect.
//
// Every source here starts DISABLED. A source can fetch from the network only when:
//   1. status is 'approved' and permissionRef points at the written permission or feed
//      agreement (set by the owner, never by a script), and
//   2. the run's environment switches it on: SOURCE_<CHAIN>=on (e.g. SOURCE_PADDOCK_TO_PANTRY=on).
// Public pages, a robots.txt that allows crawling, or terms that say nothing are not permission.
//
// Facts below were read by hand on 2026-12-08 (app/docs/expansion/retailer-site-check-2026-12-08.md).

/**
 * @typedef {object} Source
 * @property {string} id            chain id used in ingest (<= 20 chars, a-z 0-9 _)
 * @property {string} registryId    id in the app's registry
 * @property {string} name
 * @property {'shopify'|'woocommerce'|'feed'} platform
 * @property {string|null} domain   the only host this source may fetch from
 * @property {'disabled'|'fixture-only'|'sample-only'|'approved'} status
 * @property {string} [sampleRef]   where the bounded-read assessment is recorded (sample-only)
 * @property {'full'|'specials-only'} [catalogue] specials-only sources never send removals
 * @property {number} [minIntervalMs] gap between this source's requests
 * @property {number} [maxSamplePages] most pages a sample run may read
 * @property {string|null} permissionRef where the permission is recorded (never the document)
 * @property {'national-online'|'store'|'online-single-store'} priceScope
 * @property {'online'|'in_store'|'delivery'} channel
 * @property {{store_id: string, name: string, region?: string, address?: string}[]} stores
 * @property {string[]} robotsDisallow path prefixes robots.txt disallows (checked before every request)
 * @property {string} blocker       why it isn't live, in words
 */

/** @type {Source[]} */
export const SOURCES = [
  {
    id: 'paddock_to_pantry', registryId: 'retailer:paddock-to-pantry', name: 'Paddock to Pantry',
    platform: 'shopify', domain: 'paddocktopantry.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'national-online', channel: 'online',
    stores: [{ store_id: 'online', name: 'Paddock to Pantry (online, NZ-wide)', region: 'NZ' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account', '/pages/cml_checkout-1'],
    blocker: 'Terms s.12(i) forbid scraping. Needs a product feed (affiliate programme) or written permission.',
  },
  {
    id: 'fruit_world', registryId: 'retailer:fruit-world', name: 'Fruit World (Royal Oak online)',
    platform: 'shopify', domain: 'fruitworld.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'online-single-store', channel: 'online',
    stores: [{ store_id: 'royal-oak', name: 'Fruit World Royal Oak', region: 'Auckland' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account', '/services'],
    blocker: 'Terms s.12(i) forbid scraping. Online prices are Royal Oak only; other franchises differ.',
  },
  {
    id: 'reduced_to_clear', registryId: 'retailer:reduced-to-clear', name: 'Reduced to Clear (online store)',
    platform: 'shopify', domain: 'reducedtoclearonline.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'national-online', channel: 'online',
    stores: [{ store_id: 'online', name: 'Reduced to Clear online', region: 'NZ' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account', '/services'],
    blocker: 'Info-site terms forbid copying or publishing material without consent; online store has no terms of its own. Ask permission.',
  },
  {
    id: 'bargain_chemist', registryId: 'retailer:bargain-chemist', name: 'Bargain Chemist',
    platform: 'shopify', domain: 'www.bargainchemist.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'national-online', channel: 'online',
    stores: [{ store_id: 'online', name: 'Bargain Chemist online', region: 'NZ' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account', '/services', '/recommendations'],
    blocker: 'Terms forbid commercial exploitation and access other than through the site interface. Needs permission or a feed; grocery-type categories only.',
  },
  {
    id: 'bin_inn_stonefields', registryId: 'retailer:bin-inn-stonefields', name: 'Bin Inn Stonefields',
    platform: 'shopify', domain: 'bininnstonefields.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'online-single-store', channel: 'online',
    stores: [{ store_id: 'stonefields', name: 'Bin Inn Stonefields', region: 'Auckland' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account'],
    blocker: 'Terms prohibit reproduction and warn of damages for unauthorised use. Ask the store owner.',
  },
  {
    id: 'marthas_backyard', registryId: 'retailer:marthas-backyard', name: "Martha's Backyard",
    platform: 'shopify', domain: 'marthasbackyard.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'online-single-store', channel: 'online',
    stores: [{ store_id: 'mt-wellington', name: "Martha's Backyard Mt Wellington", region: 'Auckland' }],
    robotsDisallow: ['/admin', '/cart', '/checkout', '/checkouts', '/orders', '/account', '/services'],
    blocker: 'Terms are silent on automated access (not permission). robots.txt asks agents to use Shopify\'s agent interfaces. Ask permission.',
  },
  {
    id: 'bin_inn_rotorua', registryId: 'retailer:bin-inn-rotorua', name: 'Bin Inn Rotorua',
    platform: 'woocommerce', domain: 'bininnrotorua.co.nz', status: 'fixture-only', permissionRef: null,
    priceScope: 'online-single-store', channel: 'online',
    stores: [{ store_id: 'rotorua', name: 'Bin Inn Rotorua', region: 'Bay of Plenty' }],
    // The WooCommerce Store API lives under /wp-json/, which robots.txt disallows.
    robotsDisallow: ['/wp-json/', '/?rest_route='],
    blocker: 'robots.txt disallows /wp-json/ (the Store API). Needs permission or a feed.',
  },
  // --- Bounded live samples (2026-12-08) -------------------------------------------------------
  // Terms checked by hand found no restriction (silent or absent terms) and robots.txt allows the
  // pages read. The owner asked for bounded reads where evidence supports them. That covers a
  // small, paced, hand-run sample to a local dry run only. Scheduled collection and publication
  // are a separate decision: these sources refuse any run that isn't a sample.
  {
    id: 'commonsense_organics', registryId: 'retailer:commonsense-organics', name: 'Commonsense Organics (online specials)',
    platform: 'commonsense-specials', domain: 'commonsenseorganics.co.nz', status: 'approved',
    permissionRef: 'owner decision in chat 2026-12-08: schedule and publish; no agreement with the retailer (app/shared/retailer-registry.ts)',
    sampleRef: 'app/docs/expansion/integrations-2026-12-08.md#commonsense-organics',
    catalogue: 'specials-only', priceScope: 'national-online', channel: 'online',
    stores: [{ store_id: 'online', name: 'Commonsense Organics online (specials only)', region: 'Wellington / Auckland' }],
    // robots.txt for *: Disallow /assets/, /resources/, /*/SearchForm (checked 2026-12-08).
    robotsDisallow: ['/assets/', '/resources/', '/*/SearchForm'],
    minIntervalMs: 3000, maxSamplePages: 3,
    blocker: 'No terms page exists (checked 2026-12-08); no agreement with the retailer. Specials only: no regular price or validity date is shown.',
  },
  {
    id: 'the_meat_box', registryId: 'retailer:the-meat-box', name: 'The Meat Box (online, delivered)',
    platform: 'shopify-collection-html', domain: 'www.themeatbox.co.nz', status: 'approved',
    permissionRef: 'owner decision in chat 2026-12-08: schedule and publish; no agreement with the retailer (app/shared/retailer-registry.ts)',
    sampleRef: 'app/docs/expansion/integrations-2026-12-08.md#the-meat-box',
    catalogue: 'full', priceScope: 'national-online', channel: 'delivery',
    collectionPath: '/collections/all-meat', sizeFromProductPage: true, maxSizeLookups: 8,
    stores: [{ store_id: 'online-delivery', name: 'The Meat Box (online, delivered NZ-wide)', region: 'NZ' }],
    robotsDisallow: ['/admin', '/cart/', '/buy/', '/checkout', '/checkouts/', '/orders', '/account', '/services', '/sf_', '/cart.js', '/recommendations/products', '/collections/*sort_by*', '/collections/*+*', '/collections/*filter*&*filter*', '/collections/all/', '/*?*preview_theme_id=*', '/*?*oseid=*'],
    // 10 s between requests: the site answered 429 to a burst of product-page reads on 2026-12-08.
    minIntervalMs: 10000, maxSamplePages: 3,
    blocker: 'Terms are silent on automated access (checked 2026-12-08). Delivered online prices only; delivery fees are not included. Returned HTTP 429 to product-page reads on 2026-12-08 (after a day of manual checks): size lookups are capped and a 429 stops the run. Sizes found are cached between runs. No agreement with the retailer.',
  },
  {
    id: 'chemist_warehouse', registryId: 'retailer:chemist-warehouse', name: 'Chemist Warehouse',
    platform: 'feed', domain: null, status: 'fixture-only', permissionRef: null,
    priceScope: 'national-online', channel: 'online',
    stores: [{ store_id: 'online', name: 'Chemist Warehouse online', region: 'NZ' }],
    robotsDisallow: [],
    blocker: 'Custom platform; terms forbid non-interface access. Only route is a supplied feed.',
  },
];

export const SOURCE_IDS = SOURCES.map((source) => source.id);

export const findSourceById = (id) => SOURCES.find((source) => source.id === id) ?? null;

/** Why a source may not fetch from the network (null = it may). */
export function collectionRefusal(source, env = process.env) {
  if (!source) return 'Unknown source';
  if (source.status === 'sample-only') {
    // A bounded, hand-run sample to a local dry run; never a schedule, never production ingest.
    if (!source.sampleRef) return 'Sample-only without a recorded assessment';
    if (env.SOURCE_RUN_MODE !== 'sample') return `Sample only: run with --max-pages 1-${source.maxSamplePages ?? 1} and no production ingest (${source.blocker})`;
  } else if (source.status !== 'approved') {
    return `Not approved (${source.status}): ${source.blocker}`;
  } else if (!source.permissionRef) {
    return 'Approved without a permission reference on file';
  }
  if (!source.domain && source.platform !== 'feed') return 'No approved domain';
  const flag = `SOURCE_${source.id.toUpperCase()}`;
  if (!/^(1|true|yes|on)$/i.test(env[flag] ?? '')) return `Switched off (set ${flag}=on for this run)`;
  return null;
}
