// The only way a new-retailer adapter reaches the network. Before every request it checks the
// source is approved and switched on, the host is the source's own domain over https, and the
// path isn't disallowed by robots.txt. It stops the source for the rest of the run on 401, 403, 429,
// a CAPTCHA, a bot challenge or a sign-in page: it never retries past a block.

import { http, HttpError } from './http.js';
import { collectionRefusal } from '../sources.js';

/** Thrown when a source must not (or can no longer) be fetched. The runner reports, not retries. */
export class SourceBlocked extends Error {
  constructor(sourceId, reason) {
    super(`${sourceId}: ${reason}`);
    this.sourceId = sourceId;
    this.reason = reason;
  }
}

const stopped = new Map();

const CHALLENGE = [
  /captcha/i, /cf-chl|challenge-platform|cf_chl_opt/i, /just a moment\.\.\./i, /attention required/i,
  /access denied/i, /are you a robot|verify you are human|bot verification/i, /please log in|sign in to continue/i,
];

export const looksBlocked = (text) => CHALLENGE.some((pattern) => pattern.test(String(text).slice(0, 20_000)));

/** For tests. */
export function resetGuard() {
  stopped.clear();
  lastRequest.clear();
}

/** robots.txt rule match: a path prefix, where "*" matches any run of characters. */
const escapeRegex = (text) => text.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const ruleMatches = (rule, path) => (rule.includes('*')
  ? new RegExp(`^${rule.split('*').map(escapeRegex).join('.*')}`).test(path)
  : path.startsWith(rule));

/** `path` includes the query string when there is one (robots rules can match it). */
export function robotsAllows(source, path) {
  return !source.robotsDisallow.some((rule) => ruleMatches(rule, path));
}

/** Says who is asking instead of passing as a browser. */
export const SOURCE_USER_AGENT = 'PriceSmartNZ-PriceCheck/0.1 (NZ grocery price comparison; https://pricesmart.nz)';

const lastRequest = new Map();
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * GET a URL for a source. `deps.fetchJson` / `deps.fetchText` replace the network in tests.
 * @returns parsed JSON (json: true) or text
 */
export async function guardedGet(source, url, { json = true, env = process.env, deps = {} } = {}) {
  if (stopped.has(source.id)) throw new SourceBlocked(source.id, `stopped earlier this run: ${stopped.get(source.id)}`);
  const refusal = collectionRefusal(source, env);
  if (refusal) throw new SourceBlocked(source.id, refusal);
  const target = new URL(url);
  if (target.protocol !== 'https:') throw new SourceBlocked(source.id, 'https only');
  if (target.host !== source.domain) throw new SourceBlocked(source.id, `host ${target.host} is not ${source.domain}`);
  if (!robotsAllows(source, target.pathname + target.search)) throw new SourceBlocked(source.id, `robots.txt disallows ${target.pathname}${target.search}`);
  const gap = source.minIntervalMs ?? 0;
  const since = Date.now() - (lastRequest.get(source.id) ?? 0);
  if (gap && !deps.get && since < gap) await wait(gap - since);
  lastRequest.set(source.id, Date.now());
  const get = deps.get ?? ((address, options) => http(address, options));
  try {
    const body = await get(target.toString(), { json, retries: 0, timeoutMs: 30_000, headers: { 'user-agent': SOURCE_USER_AGENT } });
    if (!json && looksBlocked(body)) throw new HttpError(403, url, 'challenge page');
    return body;
  } catch (error) {
    if (error instanceof HttpError && (error.status === 401 || error.status === 403 || error.status === 429)) {
      const reason = `blocked (HTTP ${error.status}) at ${target.pathname}; stopped, not retried`;
      stopped.set(source.id, reason);
      throw new SourceBlocked(source.id, reason);
    }
    throw error;
  }
}
