/**
 * Bounty Radar — app.js
 *
 * Vanilla ES2020. No dependencies. No imports. Single <script defer> tag.
 *
 * File structure:
 *   1. Schema typedef (JSDoc only — no runtime cost)
 *   2. Source adapters  — fetchDevpost(), fetchSuperteam(), fetchMakeFun(),
 *                         fetchDoraHacks(), fetchGitcoin()
 *
 *   DoraHacks: GET https://dorahacks.io/api/v1/hub/hackathons
 *     (legacy /api/hackathon/list retired 2026-11-21; uname-less rows skipped)
 *   Gitcoin: POST https://grants-stack-indexer-v2.gitcoin.co/graphql
 *     (host unreachable from sandbox — fails gracefully, falls back to snapshot)
 *   3. Schema normalisation helpers
 *   4. Data loader      — loadAllSources() with per-source snapshot fallback
 *   5. Verdict engine   — verdictFor(listing, now)  [pure function]
 *                         verdictExplain(listing, now) [pure function, R12]
 *   6. Render functions — renderCard(), renderSkeleton(), renderEmpty()
 *   6a. Detail panel    — openDetailPanel(listing, triggerEl) [R13]
 *   7. Filter / sort    — applyFilters(), applySort()
 *   8. render()         — main orchestrator; only function that mutates #grid
 *   9. Countdown ticker — updateCountdowns(), setInterval
 *  10. UI event wiring  — search, selects, toggles, clearFilters
 *  11. Init             — DOMContentLoaded entry point
 *
 * Security note: ALL text from API responses is set via .textContent or
 * explicit attribute assignment — never via .innerHTML. URLs are validated
 * to start with https:// before being assigned to href attributes.
 */

'use strict';

// ─────────────────────────────────────────────────────────────────────────────
// 1. SCHEMA TYPEDEF
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @typedef {Object} Listing
 * @property {string}       id           - "<source>-<original-id>"
 * @property {string}       title
 * @property {string}       source       - "Devpost" | "Superteam Earn" | "make.fun"
 * @property {string|null}  sponsor
 * @property {number|null}  prizeUsd     - parsed USD amount, or null
 * @property {string|null}  prizeText    - raw string when prizeUsd is null
 * @property {Date|null}    deadline     - parsed Date, or null
 * @property {string|null}  deadlineText - raw string when deadline is null
 * @property {string}       url          - absolute https:// URL
 * @property {string[]}     tags
 * @property {boolean|null} freeEntry    - true=confirmed, false=no, null=unknown
 * @property {boolean|null} noKyc        - true=confirmed, false=no, null=unknown
 * @property {string|null}  agentAccess  - "AGENT"|"AGENT_ALLOWED"|"HUMAN_ONLY"|null
 * @property {number|null}  submissions
 * @property {boolean|null} idEligible   - Indonesia eligibility; null = not published by any current source
 */

// ─────────────────────────────────────────────────────────────────────────────
// 2. SOURCE ADAPTERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Fetch and normalise listings from Devpost.
 *
 * API shape quirks:
 *   - prize_amount: HTML-wrapped string like "<p>$10,000</p>" — strip tags, parse $
 *   - submission_period_dates: prose range "Oct 15 – Nov 15, 2026" — parse end date
 *   - No freeEntry, noKyc, or agentAccess fields → all null
 *
 * @returns {Promise<Listing[]>}
 */
async function fetchDevpost() {
  const url =
    'https://devpost.com/api/hackathons' +
    '?status[]=upcoming&status[]=open&per_page=50&order_by=deadline&sort_direction=asc';

  const res = await fetchWithTimeout(url, 5000);
  if (!res.ok) throw new Error(`Devpost HTTP ${res.status}`);
  const json = await res.json();

  const items = json.hackathons || json.data || [];
  return items.map(normaliseDevpost).filter(Boolean);
}

/**
 * Fetch and normalise listings from Superteam Earn.
 *
 * API shape quirks:
 *   - rewardAmount (number) + token (string) → prizeUsd if stablecoin, else prizeText
 *   - agentAccess: not a boolean — Superteam uses a string enum we map to our schema
 *   - freeEntry: HEURISTIC — see comment in normaliser below
 *   - Response root key may be "bounties" or "listings"
 *
 * @returns {Promise<Listing[]>}
 */
async function fetchSuperteam() {
  const url = 'https://superteam.fun/api/listings?limit=100';

  const res = await fetchWithTimeout(url, 5000);
  if (!res.ok) throw new Error(`Superteam HTTP ${res.status}`);
  const json = await res.json();

  const items = json.bounties || json.listings || json.data || [];
  return items.map(normaliseSuperteam).filter(Boolean);
}

/**
 * Fetch and normalise listings from make.fun.
 *
 * API shape quirks:
 *   - agentAccess: "AGENT" | "AGENT_ALLOWED" | "HUMAN_ONLY" string — stored verbatim
 *   - entryFeeUsd: 0 or absent → freeEntry true; >0 → false
 *   - prizePool 0 is ambiguous (TBA, not $0) — treat as null
 *   - Cursor pagination — first page only in live fetch (snapshot generator does all pages)
 *   - url may be a relative path
 *
 * @returns {Promise<Listing[]>}
 */
async function fetchMakeFun() {
  const url = 'https://make.fun/api/competitions?limit=20';

  const res = await fetchWithTimeout(url, 5000);
  if (!res.ok) throw new Error(`make.fun HTTP ${res.status}`);
  const json = await res.json();

  const items = json.competitions || json.data || [];
  return items.map(normaliseMakeFun).filter(Boolean);
}

/**
 * Fetch and normalise listings from DoraHacks.
 *
 * API: GET https://dorahacks.io/api/v1/hub/hackathons
 *   ?page=1&page_size=50&sort_by=-timeline_end
 *   Headers: Accept: application/json, Referer: https://dorahacks.io/
 *
 * NOTE: Legacy /api/hackathon/list is RETIRED (404 since 2026-11-21).
 * Rows with no uname are skipped — no verifiable public URL can be formed.
 * Only future timeline_end rows are kept; cap at 20, soonest deadline first.
 *
 * Honesty: freeEntry / noKyc / agentAccess are always null.
 * DoraHacks publishes none of these fields; never infer from title or tags.
 *
 * @returns {Promise<Listing[]>}
 */
async function fetchDoraHacks() {
  const BASE = 'https://dorahacks.io/api/v1/hub/hackathons';
  const opts = {
    headers: {
      'Accept':  'application/json',
      'Referer': 'https://dorahacks.io/',
    },
  };
  const url = BASE + '?page=1&page_size=50&sort_by=-timeline_end';
  const res = await fetchWithTimeout(url, 8000, opts);
  if (!res.ok) throw new Error('DoraHacks HTTP ' + res.status);
  const json = await res.json();
  const rows = json.results || [];
  const nowMs = Date.now();
  const listings = [];
  for (const row of rows) {
    const item = normaliseDoraHacks(row, nowMs);
    if (item) listings.push(item);
    if (listings.length >= 20) break;  // cap at 20 soonest
  }
  return listings;
}

/**
 * Normalise one DoraHacks hackathon row to the unified Listing schema.
 * Rows without a uname slug are skipped — no verifiable URL can be formed.
 * Past-deadline rows are also dropped (caller supplies nowMs for efficiency).
 * Honesty: freeEntry / noKyc / agentAccess are always null.
 * @param {Object} row
 * @param {number} nowMs - Date.now() captured at fetch time
 * @returns {Listing|null}
 */
function normaliseDoraHacks(row, nowMs) {
  try {
    if (!row.uname) return null;
    const rawId = row.id != null ? String(row.id) : row.uname;
    const url = safeUrl(
      'https://dorahacks.io/hackathon/' + encodeURIComponent(row.uname) + '/detail'
    );
    if (!url) return null;
    const rawPrize = Number(row.prize);
    const prizeUsd  = rawPrize > 0 ? rawPrize : null;
    const prizeText = rawPrize > 0 ? null : (String(row.prize_text || '').trim() || null);
    let deadline = null;
    const dStr = row.timeline_end || row.end_time || null;
    if (dStr) {
      const p = new Date(dStr);
      if (!isNaN(p.getTime())) deadline = p;
    }
    if (deadline && deadline.getTime() < nowMs) return null;
    return {
      id:           'dorahacks-' + rawId,
      title:        String(row.title || '').trim() || null,
      source:       'DoraHacks',
      sponsor:      String(row.organization || row.organizer_name || '').trim() || null,
      prizeUsd,
      prizeText,
      deadline,
      deadlineText: null,
      url,
      tags:         Array.isArray(row.tags) ? row.tags.map(String) : [],
      freeEntry:    null,
      noKyc:        null,
      agentAccess:  null,
      submissions:  typeof row.participant_count === 'number' ? row.participant_count : null,
    };
  } catch (e) {
    console.warn('[Bounty Radar] Skipped malformed DoraHacks listing:', row, e);
    return null;
  }
}

/**
 * Fetch listings from Gitcoin Grants Stack Indexer v2 (GraphQL POST).
 * Host is UNREACHABLE from sandbox — throws on failure so loadAllSources()
 * falls back to snapshot. Do NOT catch-and-swallow errors here.
 * Honesty: freeEntry / noKyc / agentAccess are always null.
 * @returns {Promise<Listing[]>}
 */
async function fetchGitcoin() {
  const ENDPOINT = 'https://grants-stack-indexer-v2.gitcoin.co/graphql';
  const nowSec = Math.floor(Date.now() / 1000);
  const query = '{ rounds(first:50,orderBy:donationsEndTime,orderDirection:asc,'
    + 'where:{donationsEndTime_gt:"' + nowSec + '"}) {'
    + 'id chainId roundMetadata applicationsEndTime donationsEndTime matchAmountInUsd } }';
  const res = await fetchWithTimeout(ENDPOINT, 8000, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error('Gitcoin HTTP ' + res.status);
  const json = await res.json();
  if (json.errors && json.errors.length) {
    throw new Error('Gitcoin GraphQL error: ' + json.errors[0].message);
  }
  return ((json.data && json.data.rounds) || []).map(normaliseGitcoin).filter(Boolean);
}

/**
 * Normalise one Gitcoin Grants Stack round to the unified Listing schema.
 * @param {Object} r - raw round from GraphQL response
 * @returns {Listing|null}
 */
function normaliseGitcoin(r) {
  try {
    const chainId = r.chainId != null ? String(r.chainId) : 'unknown';
    const roundId = String(r.id || '');
    if (!roundId) return null;
    const meta  = r.roundMetadata || {};
    const title = String(meta.name || '').trim() || ('Gitcoin round ' + roundId);
    const url   = safeUrl(
      'https://explorer.gitcoin.co/#/round/' + chainId + '/' + roundId
    );
    if (!url) return null;
    const rawMatch = Number(r.matchAmountInUsd);
    const prizeUsd  = rawMatch > 0 ? rawMatch : null;
    const prizeText = rawMatch > 0 ? ('$' + rawMatch.toLocaleString()) : null;
    let deadline = null;
    const dStr = r.donationsEndTime || r.applicationsEndTime || null;
    if (dStr) {
      const p = new Date(dStr);
      if (!isNaN(p.getTime())) deadline = p;
    }
    return {
      id:           'gitcoin-' + chainId + '-' + roundId,
      title,
      source:       'Gitcoin',
      sponsor:      'Gitcoin',
      prizeUsd,
      prizeText,
      deadline,
      deadlineText: null,
      url,
      tags:         [],
      freeEntry:    null,
      noKyc:        null,
      agentAccess:  null,
      submissions:  null,
    };
  } catch (e) {
    console.warn('[Bounty Radar] Skipped malformed Gitcoin round:', r, e);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. SCHEMA NORMALISATION HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {Object} h - raw hackathon object from Devpost API
 * @returns {Listing|null}
 */
function normaliseDevpost(h) {
  try {
    const id = 'devpost-' + h.id;

    // prize_amount: strip HTML tags, then attempt to parse a leading dollar figure.
    // If parsing fails, store raw text in prizeText and leave prizeUsd null.
    const rawPrize = (h.prize_amount || '').replace(/<[^>]+>/g, '').trim();
    const prizeMatch = rawPrize.match(/\$([0-9,]+(\.[0-9]+)?)(k\b)?/i);
    let prizeUsd = null;
    let prizeText = rawPrize || null;
    if (prizeMatch) {
      let amount = parseFloat(prizeMatch[1].replace(/,/g, ''));
      if (prizeMatch[3]) amount *= 1000; // "k" suffix
      if (!isNaN(amount) && amount > 0) prizeUsd = amount;
    }

    // submission_period_dates: prose range like "Oct 15, 2026 - Nov 15, 2026"
    // We want the END date (second date in the range). en-dash OR hyphen.
    let deadline = null;
    let deadlineText = h.submission_period_dates || null;
    if (deadlineText) {
      const rangeMatch = deadlineText.match(
        /[\w]+\s+\d{1,2},?\s*\d{4}\s*[-–]\s*([\w]+\s+\d{1,2},?\s*\d{4})/
      );
      const endStr = rangeMatch ? rangeMatch[1] : deadlineText;
      const parsed = new Date(endStr);
      if (!isNaN(parsed.getTime())) {
        // Set to end of that day in UTC if no time component
        deadline = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 23, 59, 59);
      }
    }

    const url = safeUrl(h.url || h.hackathon_url);
    if (!url) return null;

    return {
      id,
      title:        String(h.title || '').trim() || null,
      source:       'Devpost',
      sponsor:      String(h.organization_name || '').trim() || null,
      prizeUsd,
      prizeText,
      deadline,
      deadlineText,
      url,
      tags:         Array.isArray(h.themes) ? h.themes.map(t => String(t.name)) : [],
      freeEntry:    null,  // Devpost has no such field
      noKyc:        null,  // Devpost has no such field
      agentAccess:  null,  // Devpost has no such field
      submissions:  typeof h.registrations_count === 'number' ? h.registrations_count : null,
    };
  } catch (e) {
    console.warn('[Bounty Radar] Skipped malformed Devpost listing:', h, e);
    return null;
  }
}

/**
 * @param {Object} b - raw bounty/listing object from Superteam API
 * @returns {Listing|null}
 */
function normaliseSuperteam(b) {
  try {
    const id = 'superteam-' + b.id;

    // rewardAmount + token → prizeUsd if stablecoin, else prizeText
    const STABLECOINS = ['USDC', 'USDT', 'DAI', 'BUSD', 'USDG'];
    let prizeUsd = null;
    let prizeText = null;
    const amount = Number(b.rewardAmount);
    const token  = String(b.token || '').trim().toUpperCase();
    if (amount > 0) {
      if (STABLECOINS.includes(token)) {
        prizeUsd = amount;
      } else {
        prizeText = token ? `${amount} ${token}` : String(amount);
      }
    }

    // deadline: ISO 8601 string
    let deadline = null;
    const deadlineStr = b.deadline || b.deadline_date || null;
    if (deadlineStr) {
      const parsed = new Date(deadlineStr);
      if (!isNaN(parsed.getTime())) deadline = parsed;
    }

    // slug → canonical URL
    const slug = b.slug || b.id;
    const urlStr = b.url ||
      `https://superteam.fun/earn/listing/${encodeURIComponent(slug)}/`;
    const url = safeUrl(urlStr);
    if (!url) return null;

    // agentAccess: Superteam returns a string enum that we store verbatim.
    // Values seen: "AGENT_ALLOWED", "HUMAN_ONLY", null.
    // verdictFor() treats "AGENT_ALLOWED" as agent-permitted.
    const agentAccess = b.agentAccess || b.agent_access || null;

    // HEURISTIC — freeEntry inference from applicantType.
    // This is NOT an explicit API field. Treat as approximate.
    // Superteam "ANYONE" applicant type with no external application link
    // suggests open entry, but cannot confirm absence of wallet-verification KYC.
    // Badge is prefixed "~" to signal inference (see renderBadges, R8.8).
    const freeEntry = (b.applicantType === 'ANYONE' && !b.applicationLink) ? true : null;

    // tags: derived from skills[] or type field
    const tags = [];
    if (Array.isArray(b.skills)) tags.push(...b.skills.map(String));
    if (b.type && !tags.includes(b.type)) tags.push(String(b.type));

    return {
      id,
      title:        String(b.title || '').trim() || null,
      source:       'Superteam Earn',
      sponsor:      (b.sponsor && String(b.sponsor.name || '').trim()) || null,
      prizeUsd,
      prizeText,
      deadline,
      deadlineText: null,
      url,
      tags,
      freeEntry,
      noKyc:        null,  // Superteam has no such field
      agentAccess,
      submissions:  typeof b.totalSubmissions === 'number' ? b.totalSubmissions : null,
    };
  } catch (e) {
    console.warn('[Bounty Radar] Skipped malformed Superteam listing:', b, e);
    return null;
  }
}

/**
 * @param {Object} c - raw competition object from make.fun API
 * @returns {Listing|null}
 */
function normaliseMakeFun(c) {
  try {
    const id = 'makefun-' + c.id;

    // prizePool: 0 is ambiguous — could mean TBA, not literal $0
    const rawPool = Number(c.prizePool);
    const prizeUsd  = (rawPool > 0) ? rawPool : null;
    const prizeText = (rawPool > 0) ? '$' + rawPool.toLocaleString() : (c.prizeText || null);

    // endsAt: ISO 8601
    let deadline = null;
    if (c.endsAt) {
      const parsed = new Date(c.endsAt);
      if (!isNaN(parsed.getTime())) deadline = parsed;
    }

    // url: may be relative
    const url = safeUrl(c.url || ('https://make.fun/bounty/' + c.id));
    if (!url) return null;

    // entryFeeUsd: 0 or absent → freeEntry true; >0 → false; missing → null
    let freeEntry;
    if (c.entryFeeUsd === 0 || c.entryFeeUsd == null) {
      freeEntry = true;
    } else {
      freeEntry = false;
    }

    // agentAccess: stored verbatim — "AGENT", "AGENT_ALLOWED", "HUMAN_ONLY", null
    const agentAccess = c.agentAccess || null;

    // status prepended to tags so it's visible and filterable
    const tags = [];
    if (c.status) tags.push(String(c.status));
    if (Array.isArray(c.tags)) tags.push(...c.tags.map(String));

    return {
      id,
      title:        String(c.title || '').trim() || null,
      source:       'make.fun',
      sponsor:      (c.organizer && String(c.organizer.name || '').trim()) || null,
      prizeUsd,
      prizeText,
      deadline,
      deadlineText: null,
      url,
      tags,
      freeEntry,
      noKyc:        null,  // make.fun has no such field
      agentAccess,
      submissions:  typeof c.submissionCount === 'number' ? c.submissionCount : null,
    };
  } catch (e) {
    console.warn('[Bounty Radar] Skipped malformed make.fun listing:', c, e);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// NORMALISE SNAPSHOT ITEM
// The snapshot stores deadline as a string; convert back to Date on load.
// Also coerce agentAccess and other fields to match the live-fetch schema.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Convert a raw snapshot item (all fields serialised as JSON) to a Listing.
 * @param {Object} item
 * @returns {Listing}
 */
function normaliseSnapshotItem(item) {
  const deadline = item.deadline ? new Date(item.deadline) : null;
  return Object.assign({}, item, {
    deadline: (deadline && !isNaN(deadline.getTime())) ? deadline : null,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// UTILITY — fetchWithTimeout, safeUrl
// ─────────────────────────────────────────────────────────────────────────────

/**
 * fetch() wrapper that rejects after `ms` milliseconds.
 * @param {string} url
 * @param {number} ms
 * @returns {Promise<Response>}
 */
function fetchWithTimeout(url, ms) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { signal: controller.signal })
    .finally(() => clearTimeout(timer));
}

/**
 * Validate and return a safe absolute https:// URL.
 * Relative paths starting with / are prefixed with the appropriate base.
 * Returns null if the resulting URL is not https://.
 * @param {string|undefined} raw
 * @returns {string|null}
 */
function safeUrl(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  // Fix relative paths from make.fun
  if (s.startsWith('/')) s = 'https://make.fun' + s;
  // Must be https
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. DATA LOADER — loadAllSources()
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Application state — single object mutated in place.
 * @type {{
 *   listings: Listing[],
 *   query: string,
 *   sourceFilter: string,
 *   freeEntryOnly: boolean,
 *   agentOnly: boolean,
 *   sort: string,
 *   dataAsOf: Date|null,
 *   snapshotSources: Set<string>,
 *   isFullSnapshot: boolean,
 * }}
 */
const _state = {
  listings:       [],
  query:          '',
  sourceFilter:   'all',
  freeEntryOnly:  false,
  agentOnly:      false,
  noKycOnly:      false,          // R14 — noKyc === true filter
  minPrize:       0,              // R14 — minimum prizeUsd (0 = any)
  deadlineWindow: 'any',         // R14 — 'any'|'48h'|'7d'|'30d'
  idEligibleOnly: false,         // R14 — Indonesia toggle (idEligible field not set by any adapter)
  sort:           'deadline',
  dataAsOf:       null,
  snapshotSources: new Set(),
  isFullSnapshot: false,
};

/**
 * Returns the snapshot listings for a given source, or [] if unavailable.
 * Uses window.BOUNTY_SNAPSHOT (the actual global name in data/snapshot.js).
 * @param {string} source - e.g. "Devpost"
 * @returns {Listing[]}
 */
function snapshotSliceFor(source) {
  const snap = (typeof window !== 'undefined') ? window.BOUNTY_SNAPSHOT : null;
  if (!snap || !Array.isArray(snap.items)) return [];
  return snap.items
    .filter(item => item.source === source)
    .map(normaliseSnapshotItem);
}

/**
 * Returns the full snapshot listing array (all sources).
 * @returns {Listing[]}
 */
function snapshotAllItems() {
  const snap = (typeof window !== 'undefined') ? window.BOUNTY_SNAPSHOT : null;
  if (!snap || !Array.isArray(snap.items)) return [];
  return snap.items.map(normaliseSnapshotItem);
}

/**
 * Returns the snapshot generatedAt timestamp string, or null.
 * @returns {string|null}
 */
function snapshotGeneratedAt() {
  const snap = (typeof window !== 'undefined') ? window.BOUNTY_SNAPSHOT : null;
  return (snap && snap.generatedAt) ? snap.generatedAt : null;
}

/**
 * Fire all three live fetch adapters in parallel.
 * For each that rejects, fall back to that source's snapshot slice.
 * Populates _state.listings, _state.snapshotSources, _state.dataAsOf.
 */
async function loadAllSources() {
  const SOURCES = [
    { name: 'Devpost',       fetcher: fetchDevpost },
    { name: 'Superteam Earn', fetcher: fetchSuperteam },
    { name: 'make.fun',      fetcher: fetchMakeFun },
    { name: 'DoraHacks',     fetcher: fetchDoraHacks },
    { name: 'Gitcoin',       fetcher: fetchGitcoin },
  ];

  const results = await Promise.allSettled(SOURCES.map(s => s.fetcher()));

  const allListings = [];
  let anyLive = false;

  results.forEach((result, i) => {
    const { name } = SOURCES[i];
    if (result.status === 'fulfilled' && result.value.length > 0) {
      allListings.push(...result.value);
      anyLive = true;
    } else {
      // Live fetch failed or returned nothing — fall back to snapshot slice
      if (result.status === 'rejected') {
        console.info(
          `[Bounty Radar] ${name} live fetch failed (${result.reason?.message || result.reason}), using snapshot`
        );
      } else {
        console.info(`[Bounty Radar] ${name} returned 0 items, using snapshot`);
      }
      const slice = snapshotSliceFor(name);
      allListings.push(...slice);
      _state.snapshotSources.add(name);
    }
  });

  // If nothing came back from live OR snapshot slices, try full snapshot
  if (allListings.length === 0) {
    const all = snapshotAllItems();
    allListings.push(...all);
    _state.isFullSnapshot = true;
    SOURCES.forEach(s => _state.snapshotSources.add(s.name));
  }

  // Deduplicate on id (live data wins over snapshot if both somehow present)
  const seen = new Set();
  _state.listings = allListings.filter(l => {
    if (!l || !l.id || seen.has(l.id)) return false;
    seen.add(l.id);
    return true;
  });

  _state.dataAsOf = anyLive ? new Date() : null;
  updateTimestampDisplay();
}

/**
 * Update the #data-timestamp element text and style.
 */
function updateTimestampDisplay() {
  const el = document.getElementById('data-timestamp');
  if (!el) return;

  const allSnapshot = _state.snapshotSources.size === 3 || _state.isFullSnapshot;

  if (_state.dataAsOf && !allSnapshot) {
    // At least one live source succeeded
    const liveLabel = _state.snapshotSources.size > 0
      ? ` · snapshot for: ${[..._state.snapshotSources].join(', ')}`
      : '';
    el.textContent = `Live · fetched ${_state.dataAsOf.toLocaleString()}${liveLabel}`;
    el.classList.remove('is-snapshot');
  } else {
    // Full snapshot
    const generatedAt = snapshotGeneratedAt();
    const dateStr = generatedAt
      ? new Date(generatedAt).toLocaleString()
      : 'unknown date';
    el.textContent = `Snapshot · data as of ${dateStr} (cached snapshot)`;
    el.classList.add('is-snapshot');
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. VERDICT ENGINE
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns a single plain-language eligibility verdict for a listing.
 * Pure function — no network, no DOM reads.
 *
 * Priority order (first match wins):
 *   1. Ended          — deadline has passed
 *   2. Agent-friendly — agentAccess explicitly permits agents
 *   3. Free entry     — freeEntry === true (confirmed or inferred per R8.8)
 *   4. Closing soon   — < 72 hours remaining
 *   5. Check terms    — default; insufficient data for a stronger claim
 *
 * @param {Listing} listing
 * @param {Date}    now      — injectable for testing; use new Date() in production
 * @returns {"Ended"|"Agent-friendly"|"Free entry"|"Closing soon"|"Check terms"}
 */
function verdictFor(listing, now) {
  // Priority 1: already over
  if (listing.deadline !== null && listing.deadline <= now) {
    return 'Ended';
  }

  // Priority 2: source explicitly marks agent access
  // "AGENT" (make.fun) and "AGENT_ALLOWED" (Superteam) both count.
  // "HUMAN_ONLY" and null do not.
  if (listing.agentAccess === 'AGENT' || listing.agentAccess === 'AGENT_ALLOWED') {
    return 'Agent-friendly';
  }

  // Priority 3: source explicitly (or via documented heuristic) marks free entry
  if (listing.freeEntry === true) {
    return 'Free entry';
  }

  // Priority 4: closing within 72 hours
  if (
    listing.deadline !== null &&
    (listing.deadline.getTime() - now.getTime()) < 72 * 60 * 60 * 1000
  ) {
    return 'Closing soon';
  }

  // Default: insufficient data — never invent a positive claim
  return 'Check terms';
}

// ─────────────────────────────────────────────────────────────────────────────
// 5a. VERDICT EXPLANATION ENGINE (R12)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Returns a verdict string identical to verdictFor() PLUS a human-readable
 * reasons array built only from the listing's own fields.
 * Pure function — no network, no DOM reads.
 *
 * Null fields are always phrased as "not published by this source", never
 * as a negative claim. Decisive facts appear first.
 *
 * @param {Listing} listing
 * @param {Date}    now
 * @returns {{ verdict: string, reasons: string[] }}
 */
function verdictExplain(listing, now) {
  const verdict = verdictFor(listing, now);
  const reasons = [];

  // ── Agent access ──────────────────────────────────────────────
  if (listing.agentAccess === 'AGENT' || listing.agentAccess === 'AGENT_ALLOWED') {
    reasons.push(
      `Agent access: the source explicitly marks this listing ${listing.agentAccess}.`
    );
  } else if (listing.agentAccess === 'HUMAN_ONLY') {
    reasons.push('Agent access: source marks this listing as human-only.');
  } else {
    reasons.push('Agent access: not published by this source — check the listing terms.');
  }

  // ── Entry fee ─────────────────────────────────────────────────
  if (listing.freeEntry === true) {
    const isInferred = listing.source === 'Superteam Earn';
    reasons.push(
      isInferred
        ? 'Entry fee: inferred as free from applicant type (open to anyone, no external application link) — verify on the listing page.'
        : 'Entry fee: source data confirms entry is free.'
    );
  } else if (listing.freeEntry === false) {
    reasons.push('Entry fee: source data indicates entry is not free.');
  } else {
    reasons.push('Entry fee: not published by this source — check the listing terms.');
  }

  // ── KYC ───────────────────────────────────────────────────────
  if (listing.noKyc === true) {
    reasons.push('KYC: source confirms no KYC required.');
  } else if (listing.noKyc === false) {
    reasons.push('KYC: source indicates KYC is required.');
  } else {
    reasons.push('KYC: not published by this source — check the listing terms.');
  }

  // ── Deadline ──────────────────────────────────────────────────
  if (listing.deadline) {
    const ms   = listing.deadline.getTime() - now.getTime();
    const days = Math.floor(Math.abs(ms) / 86400000);
    const hrs  = Math.floor((Math.abs(ms) % 86400000) / 3600000);
    if (ms <= 0) {
      reasons.push(`Deadline: ${listing.deadline.toISOString()} — this listing has ended.`);
    } else {
      const timeStr = days > 0 ? `${days}d ${hrs}h from now` : `${hrs}h from now`;
      reasons.push(
        `Deadline: ${listing.deadline.toISOString()} — ${timeStr}.`
      );
    }
  } else if (listing.deadlineText) {
    reasons.push(`Deadline: "${listing.deadlineText}" (could not parse as a date).`);
  } else {
    reasons.push('Deadline: not published by this source.');
  }

  // ── Prize ─────────────────────────────────────────────────────
  if (listing.prizeUsd !== null) {
    reasons.push(
      `Prize: $${listing.prizeUsd.toLocaleString()} published by the source.`
    );
  } else if (listing.prizeText) {
    reasons.push(
      `Prize: "${listing.prizeText}" (published by the source; USD value could not be parsed).`
    );
  } else {
    reasons.push('Prize: not published by this source.');
  }

  return { verdict, reasons };
}



/**
 * Map urgency string to CSS class.
 * @param {Listing} listing
 * @param {Date} now
 * @returns {string}
 */
function urgencyClass(listing, now) {
  if (!listing.deadline) return 'urgency-unknown';
  const ms = listing.deadline.getTime() - now.getTime();
  if (ms <= 0)                           return 'urgency-ended';
  if (ms < 24 * 60 * 60 * 1000)         return 'urgency-critical';
  if (ms < 7  * 24 * 60 * 60 * 1000)    return 'urgency-soon';
  return 'urgency-open';
}

/**
 * Format a future deadline as a human-readable countdown string.
 * @param {Date} deadline
 * @param {Date} now
 * @returns {string}
 */
function formatCountdown(deadline, now) {
  const ms = deadline.getTime() - now.getTime();
  if (ms <= 0) return 'ENDED';
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s}s`;
}

/**
 * Map verdict string to its CSS slug.
 * @param {string} verdict
 * @returns {string}
 */
function verdictSlug(verdict) {
  return verdict.toLowerCase().replace(/\s+/g, '-');
}

/**
 * Map source string to its CSS class suffix.
 * @param {string} source
 * @returns {string}
 */
function sourceBadgeClass(source) {
  if (source === 'Devpost')        return 'badge--devpost';
  if (source === 'Superteam Earn') return 'badge--superteam';
  if (source === 'make.fun')       return 'badge--makefun';
  if (source === 'DoraHacks')      return 'badge--dorahacks';
  if (source === 'Gitcoin')        return 'badge--gitcoin';
  return '';
}

/**
 * Build and return a card <article> element for a listing.
 * Uses createElement/append exclusively — no innerHTML with listing data.
 *
 * @param {Listing} listing
 * @returns {HTMLElement}
 */
function renderCard(listing) {
  const now = new Date();
  const uc  = urgencyClass(listing, now);
  const verd = verdictFor(listing, now);

  const article = document.createElement('article');
  article.className = `card ${uc}`;
  article.dataset.id = listing.id;
  if (listing.deadline) {
    article.dataset.deadline = String(listing.deadline.getTime());
  }

  // ── Badge row ──────────────────────────────────────────────────
  const badges = document.createElement('div');
  badges.className = 'card-badges';

  // Source badge
  const srcBadge = document.createElement('span');
  srcBadge.className = `badge ${sourceBadgeClass(listing.source)}`;
  srcBadge.textContent = listing.source;
  // If this listing came from snapshot, append a subtle "(snapshot)" label
  if (_state.snapshotSources.has(listing.source)) {
    const snap = document.createElement('span');
    snap.className = 'badge-snapshot-label';
    snap.textContent = ' (snapshot)';
    srcBadge.appendChild(snap);
  }
  badges.appendChild(srcBadge);

  // Verdict badge
  const vBadge = document.createElement('span');
  vBadge.className = `badge verdict verdict--${verdictSlug(verd)}`;
  vBadge.dataset.verdictTarget = 'true'; // targeted by updateCountdowns
  vBadge.textContent = verd;
  badges.appendChild(vBadge);

  // ── Urgency pill (R15) ────────────────────────────────────────
  // Shown only when deadline is in the future and < 48h away.
  // "Closing <24h" gets critical styling; "Closing <48h" gets soon styling.
  // At/after deadline: no pill (the countdown already reads ENDED).
  if (listing.deadline) {
    const msLeft = listing.deadline.getTime() - now.getTime();
    if (msLeft > 0 && msLeft < 48 * 60 * 60 * 1000) {
      const pill = document.createElement('span');
      pill.className = msLeft < 24 * 60 * 60 * 1000
        ? 'urgency-pill urgency-pill--critical'
        : 'urgency-pill urgency-pill--soon';
      pill.dataset.urgencyPill = 'true'; // updated by updateCountdowns
      pill.textContent = msLeft < 24 * 60 * 60 * 1000 ? 'Closing <24h' : 'Closing <48h';
      badges.appendChild(pill);
    } else if (msLeft <= 0) {
      // No pill for ended listings
    }
  }

  article.appendChild(badges);

  // ── Title ──────────────────────────────────────────────────────
  const title = document.createElement('h2');
  title.className = 'card-title';
  title.textContent = listing.title || '(Untitled)';
  article.appendChild(title);

  // ── Sponsor ────────────────────────────────────────────────────
  if (listing.sponsor) {
    const sponsor = document.createElement('p');
    sponsor.className = 'card-sponsor';
    sponsor.textContent = listing.sponsor;
    article.appendChild(sponsor);
  }

  // ── Prize + Deadline row ───────────────────────────────────────
  const meta = document.createElement('div');
  meta.className = 'card-meta';

  const prize = document.createElement('span');
  if (listing.prizeUsd !== null) {
    prize.className = 'card-prize';
    prize.textContent = '$' + listing.prizeUsd.toLocaleString();
  } else if (listing.prizeText) {
    prize.className = 'card-prize';
    prize.textContent = listing.prizeText;
  } else {
    prize.className = 'card-prize card-prize--tba';
    prize.textContent = 'Prize TBA';
  }
  meta.appendChild(prize);

  const deadlineBlock = document.createElement('div');
  deadlineBlock.className = 'card-deadline';

  const deadlineDateEl = document.createElement('span');
  deadlineDateEl.className = 'card-deadline-date';
  if (listing.deadline) {
    deadlineDateEl.textContent = listing.deadline.toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', year: 'numeric',
    });
  } else if (listing.deadlineText) {
    deadlineDateEl.textContent = listing.deadlineText;
  } else {
    deadlineDateEl.textContent = 'No deadline';
  }
  deadlineBlock.appendChild(deadlineDateEl);

  const countdownEl = document.createElement('span');
  countdownEl.className = 'countdown';
  countdownEl.dataset.countdownTarget = 'true'; // targeted by ticker
  if (listing.deadline) {
    countdownEl.textContent = formatCountdown(listing.deadline, now);
  } else {
    countdownEl.textContent = 'Unknown';
  }
  deadlineBlock.appendChild(countdownEl);

  meta.appendChild(deadlineBlock);
  article.appendChild(meta);

  // ── Tags (max 3) ───────────────────────────────────────────────
  const uniqueTags = [...new Set(listing.tags || [])];
  if (uniqueTags.length > 0) {
    const tagsEl = document.createElement('div');
    tagsEl.className = 'card-tags';
    uniqueTags.slice(0, 3).forEach(tagText => {
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = tagText;
      tagsEl.appendChild(tag);
    });
    article.appendChild(tagsEl);
  }

  // ── CTA link ───────────────────────────────────────────────────
  const ctaRow = document.createElement('div');
  ctaRow.className = 'card-cta-row';

  const detailsBtn = document.createElement('button');
  detailsBtn.className = 'card-details-btn';
  detailsBtn.type = 'button';
  detailsBtn.textContent = 'Details';
  detailsBtn.setAttribute('aria-label', `Details for ${listing.title || 'this listing'}`);
  detailsBtn.addEventListener('click', () => openDetailPanel(listing, detailsBtn));
  ctaRow.appendChild(detailsBtn);

  const cta = document.createElement('a');
  cta.className = 'card-cta';
  cta.href = listing.url;
  cta.target = '_blank';
  cta.rel = 'noopener noreferrer';
  cta.textContent = 'View listing →';
  ctaRow.appendChild(cta);

  article.appendChild(ctaRow);

  return article;
}

/**
 * Render 6 skeleton placeholder cards (shown while data loads).
 * @returns {DocumentFragment}
 */
function renderSkeleton() {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 6; i++) {
    const card = document.createElement('article');
    card.className = 'card card--skeleton';

    const badgeLine = document.createElement('div');
    badgeLine.className = 'skeleton-line skeleton-line--badge';
    card.appendChild(badgeLine);

    const titleLine = document.createElement('div');
    titleLine.className = 'skeleton-line skeleton-line--title';
    card.appendChild(titleLine);

    const metaLine = document.createElement('div');
    metaLine.className = 'skeleton-line skeleton-line--meta';
    card.appendChild(metaLine);

    const prizeLine = document.createElement('div');
    prizeLine.className = 'skeleton-line skeleton-line--prize';
    card.appendChild(prizeLine);

    const ctaLine = document.createElement('div');
    ctaLine.className = 'skeleton-line skeleton-line--cta';
    card.appendChild(ctaLine);

    frag.appendChild(card);
  }
  return frag;
}

/**
 * Render an empty-state message in place of the grid.
 * @param {string} mainMessage
 * @param {string} [subMessage]
 * @returns {HTMLElement}
 */
function renderEmpty(mainMessage, subMessage) {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';

  const icon = document.createElement('span');
  icon.className = 'empty-state-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = '👻';
  wrap.appendChild(icon);

  const msg = document.createElement('p');
  msg.className = 'empty-state-message';
  msg.textContent = mainMessage;
  wrap.appendChild(msg);

  if (subMessage) {
    const sub = document.createElement('p');
    sub.className = 'empty-state-sub';
    sub.textContent = subMessage;
    wrap.appendChild(sub);
  }

  return wrap;
}

// ─────────────────────────────────────────────────────────────────────────────
// 6a. DETAIL PANEL — accessible modal (R13)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Open the detail panel modal for a listing.
 * - Lazy Devpost enrichment: if source is Devpost, attempt GET on the individual
 *   hackathon API endpoint. If invite_only === true, override verdict display and
 *   add a warning. Any fetch/parse failure is silently ignored.
 * - Esc key closes the panel. Focus returns to triggerEl on close.
 * - The countdown inside the panel ticks while it is open.
 *
 * @param {Listing} listing
 * @param {HTMLElement} triggerEl - the button that opened the panel
 */
function openDetailPanel(listing, triggerEl) {
  // Remove any existing panel
  const existing = document.getElementById('detail-panel-overlay');
  if (existing) existing.remove();

  const now = new Date();
  const { verdict: baseVerdict, reasons } = verdictExplain(listing, now);

  // ── Overlay backdrop ──────────────────────────────────────────
  const overlay = document.createElement('div');
  overlay.id = 'detail-panel-overlay';
  overlay.className = 'detail-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.addEventListener('click', e => {
    if (e.target === overlay) closePanel();
  });

  // ── Dialog ────────────────────────────────────────────────────
  const dialog = document.createElement('div');
  dialog.className = 'detail-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'detail-title');

  // ── Close button ──────────────────────────────────────────────
  const closeBtn = document.createElement('button');
  closeBtn.className = 'detail-close';
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', 'Close details panel');
  closeBtn.textContent = '✕';
  closeBtn.addEventListener('click', closePanel);
  dialog.appendChild(closeBtn);

  // ── Lab specimen header ───────────────────────────────────────
  const specimenHeader = document.createElement('div');
  specimenHeader.className = 'detail-specimen-header';

  const dtitle = document.createElement('h2');
  dtitle.id = 'detail-title';
  dtitle.className = 'detail-title';
  dtitle.textContent = listing.title || '(Untitled)';
  specimenHeader.appendChild(dtitle);

  if (listing.sponsor) {
    const dsponsor = document.createElement('p');
    dsponsor.className = 'detail-sponsor';
    dsponsor.textContent = listing.sponsor;
    specimenHeader.appendChild(dsponsor);
  }

  // Source + verdict badges
  const dbadges = document.createElement('div');
  dbadges.className = 'detail-badges';

  const srcB = document.createElement('span');
  srcB.className = `badge ${sourceBadgeClass(listing.source)}`;
  srcB.textContent = listing.source;
  dbadges.appendChild(srcB);

  // Verdict badge — may be overridden by Devpost enrichment below
  const vBadgeDetail = document.createElement('span');
  vBadgeDetail.className = `badge verdict verdict--${verdictSlug(baseVerdict)} detail-verdict-badge`;
  vBadgeDetail.textContent = baseVerdict;
  dbadges.appendChild(vBadgeDetail);

  specimenHeader.appendChild(dbadges);
  dialog.appendChild(specimenHeader);

  // ── Verdict reasons ───────────────────────────────────────────
  const reasonsSection = document.createElement('div');
  reasonsSection.className = 'detail-reasons';

  const reasonsHeading = document.createElement('h3');
  reasonsHeading.className = 'detail-section-heading';
  reasonsHeading.textContent = 'Verdict reasoning';
  reasonsSection.appendChild(reasonsHeading);

  const reasonsList = document.createElement('ul');
  reasonsList.className = 'detail-reasons-list';
  reasons.forEach(r => {
    const li = document.createElement('li');
    li.textContent = r;
    reasonsList.appendChild(li);
  });
  reasonsSection.appendChild(reasonsList);
  dialog.appendChild(reasonsSection);

  // ── Live countdown ────────────────────────────────────────────
  const countdownSection = document.createElement('div');
  countdownSection.className = 'detail-countdown-section';

  const cdLabel = document.createElement('span');
  cdLabel.className = 'detail-cd-label';
  cdLabel.textContent = 'Time remaining: ';
  countdownSection.appendChild(cdLabel);

  const cdValue = document.createElement('span');
  cdValue.className = 'detail-cd-value countdown';
  if (listing.deadline) {
    cdValue.textContent = formatCountdown(listing.deadline, now);
  } else {
    cdValue.textContent = listing.deadlineText || 'Unknown';
  }
  countdownSection.appendChild(cdValue);
  dialog.appendChild(countdownSection);

  // ── Facts table ───────────────────────────────────────────────
  const factsSection = document.createElement('div');
  factsSection.className = 'detail-facts-section';

  const factsHeading = document.createElement('h3');
  factsHeading.className = 'detail-section-heading';
  factsHeading.textContent = 'Published facts';
  factsSection.appendChild(factsHeading);

  const NOT_PUBLISHED = 'Not published by this source — check the listing terms.';

  const factsData = [
    {
      label: 'Free entry',
      value: listing.freeEntry === true  ? 'Yes'
           : listing.freeEntry === false ? 'No'
           : NOT_PUBLISHED,
    },
    {
      label: 'No KYC',
      value: listing.noKyc === true  ? 'Yes'
           : listing.noKyc === false ? 'No'
           : NOT_PUBLISHED,
    },
    {
      label: 'Agent access',
      value: listing.agentAccess === 'AGENT' || listing.agentAccess === 'AGENT_ALLOWED'
               ? 'Yes — ' + listing.agentAccess
           : listing.agentAccess === 'HUMAN_ONLY' ? 'No — Human only'
           : NOT_PUBLISHED,
    },
    {
      // No current source publishes per-listing region data.
      // idEligible is intentionally never set by any adapter.
      // We show the not-published wording unless a future listing carries the field.
      label: 'Indonesia eligible',
      value: listing.idEligible === true  ? 'Yes'
           : listing.idEligible === false ? 'No'
           : NOT_PUBLISHED,
    },
  ];

  const table = document.createElement('table');
  table.className = 'detail-facts-table';
  const tbody = document.createElement('tbody');
  factsData.forEach(({ label, value }) => {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.className = 'detail-fact-label';
    td1.textContent = label;
    const td2 = document.createElement('td');
    td2.className = value === NOT_PUBLISHED ? 'detail-fact-value detail-fact-unknown' : 'detail-fact-value';
    td2.textContent = value;
    tr.appendChild(td1);
    tr.appendChild(td2);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  factsSection.appendChild(table);
  dialog.appendChild(factsSection);

  // ── Prize detail ──────────────────────────────────────────────
  const prizeSection = document.createElement('div');
  prizeSection.className = 'detail-prize-section';

  const prizeHeading = document.createElement('h3');
  prizeHeading.className = 'detail-section-heading';
  prizeHeading.textContent = 'Prize';
  prizeSection.appendChild(prizeHeading);

  const prizeFormatted = document.createElement('p');
  prizeFormatted.className = 'detail-prize-formatted';
  if (listing.prizeUsd !== null) {
    prizeFormatted.textContent = '$' + listing.prizeUsd.toLocaleString();
    if (listing.prizeText && listing.prizeText !== '$' + listing.prizeUsd.toLocaleString()) {
      const rawEl = document.createElement('span');
      rawEl.className = 'detail-prize-raw';
      rawEl.textContent = ' (raw: ' + listing.prizeText + ')';
      prizeFormatted.appendChild(rawEl);
    }
  } else if (listing.prizeText) {
    prizeFormatted.textContent = listing.prizeText;
    const rawNote = document.createElement('span');
    rawNote.className = 'detail-prize-raw';
    rawNote.textContent = ' (USD value not parsed)';
    prizeFormatted.appendChild(rawNote);
  } else {
    prizeFormatted.textContent = 'Not published';
    prizeFormatted.className += ' detail-fact-unknown';
  }
  prizeSection.appendChild(prizeFormatted);
  dialog.appendChild(prizeSection);

  // ── Deadline detail ───────────────────────────────────────────
  const deadlineSection = document.createElement('div');
  deadlineSection.className = 'detail-deadline-section';

  const dlHeading = document.createElement('h3');
  dlHeading.className = 'detail-section-heading';
  dlHeading.textContent = 'Deadline';
  deadlineSection.appendChild(dlHeading);

  const dlText = document.createElement('p');
  if (listing.deadline) {
    dlText.textContent = listing.deadline.toLocaleString(undefined, {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZoneName: 'short',
    });
  } else if (listing.deadlineText) {
    dlText.textContent = listing.deadlineText;
  } else {
    dlText.textContent = 'Not published';
    dlText.className = 'detail-fact-unknown';
  }
  deadlineSection.appendChild(dlText);
  dialog.appendChild(deadlineSection);

  // ── Tags ──────────────────────────────────────────────────────
  if (listing.tags && listing.tags.length > 0) {
    const tagsSection = document.createElement('div');
    tagsSection.className = 'detail-tags-section';

    const tagsHeading = document.createElement('h3');
    tagsHeading.className = 'detail-section-heading';
    tagsHeading.textContent = 'Tags';
    tagsSection.appendChild(tagsHeading);

    const tagsRow = document.createElement('div');
    tagsRow.className = 'card-tags';
    listing.tags.forEach(t => {
      const chip = document.createElement('span');
      chip.className = 'tag';
      chip.textContent = t;
      tagsRow.appendChild(chip);
    });
    tagsSection.appendChild(tagsRow);
    dialog.appendChild(tagsSection);
  }

  // ── Submissions ───────────────────────────────────────────────
  if (listing.submissions !== null) {
    const subsSection = document.createElement('div');
    subsSection.className = 'detail-subs-section';
    const subsText = document.createElement('p');
    subsText.className = 'detail-subs';
    subsText.textContent = `${listing.submissions.toLocaleString()} participants`;
    subsSection.appendChild(subsText);
    dialog.appendChild(subsSection);
  }

  // ── CTA ───────────────────────────────────────────────────────
  const ctaSection = document.createElement('div');
  ctaSection.className = 'detail-cta-section';

  const ctaLink = document.createElement('a');
  ctaLink.className = 'detail-cta-link';
  ctaLink.href = listing.url;
  ctaLink.target = '_blank';
  ctaLink.rel = 'noopener noreferrer';
  ctaLink.textContent = 'Open listing →';
  ctaSection.appendChild(ctaLink);
  dialog.appendChild(ctaSection);

  // ── Invite-only warning placeholder (injected by Devpost enrichment) ──
  const inviteWarn = document.createElement('div');
  inviteWarn.id = 'detail-invite-warn';
  inviteWarn.className = 'detail-invite-warn';
  inviteWarn.setAttribute('aria-live', 'polite');
  inviteWarn.hidden = true;
  dialog.appendChild(inviteWarn);

  overlay.appendChild(dialog);
  document.body.appendChild(overlay);

  // ── Focus management ──────────────────────────────────────────
  // Move focus to the close button; Esc returns focus to triggerEl.
  closeBtn.focus();

  // Tick the in-panel countdown every second while open
  const panelTickInterval = setInterval(() => {
    if (!document.getElementById('detail-panel-overlay')) {
      clearInterval(panelTickInterval);
      return;
    }
    if (listing.deadline) {
      cdValue.textContent = formatCountdown(listing.deadline, new Date());
    }
  }, 1000);

  // Keyboard trap: Tab stays inside dialog; Esc closes
  dialog.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      closePanel();
      return;
    }
    if (e.key === 'Tab') {
      const focusable = Array.from(
        dialog.querySelectorAll('button, a, input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(el => !el.disabled && el.offsetParent !== null);
      if (!focusable.length) return;
      const first = focusable[0];
      const last  = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });

  function closePanel() {
    clearInterval(panelTickInterval);
    const panel = document.getElementById('detail-panel-overlay');
    if (panel) panel.remove();
    if (triggerEl) triggerEl.focus();
  }

  // Global Esc listener (outside dialog — catches clicks on overlay)
  function globalEscListener(e) {
    if (e.key === 'Escape') {
      closePanel();
      document.removeEventListener('keydown', globalEscListener);
    }
  }
  document.addEventListener('keydown', globalEscListener);

  // ── Lazy Devpost enrichment (R13) ─────────────────────────────
  // Only for Devpost listings. Silently ignored on any error.
  if (listing.source === 'Devpost') {
    // Extract the numeric Devpost ID from listing.id ("devpost-12345")
    const numericId = listing.id.replace(/^devpost-/, '');
    if (/^\d+$/.test(numericId)) {
      const enrichUrl = `https://devpost.com/api/hackathons/${numericId}`;
      fetchWithTimeout(enrichUrl, 5000)
        .then(res => res.ok ? res.json() : Promise.reject(new Error('non-200')))
        .then(data => {
          if (data && data.invite_only === true) {
            // Show invite-only warning and override verdict display
            inviteWarn.hidden = false;
            const warnMsg = document.createElement('p');
            warnMsg.textContent =
              '⚠ Invite-only: this Devpost hackathon requires an invitation. ' +
              'The verdict above has been overridden to "Check terms".';
            inviteWarn.appendChild(warnMsg);

            // Override verdict badge in dialog
            vBadgeDetail.textContent = 'Check terms';
            vBadgeDetail.className = `badge verdict verdict--check-terms detail-verdict-badge`;

            // Add override reason to reasons list
            const overrideLi = document.createElement('li');
            overrideLi.className = 'detail-reason-override';
            overrideLi.textContent =
              'Invite-only: Devpost API confirms invite_only === true — verdict overridden to "Check terms".';
            reasonsList.insertBefore(overrideLi, reasonsList.firstChild);
          }
        })
        .catch(() => { /* silently ignore — panel works from listing data alone */ });
    }
  }
}



/**
 * Apply all active filters from state to the full listing array.
 * Returns a new array; does not mutate input.
 *
 * @param {Listing[]} listings
 * @param {typeof _state} state
 * @returns {Listing[]}
 */
function applyFilters(listings, state) {
  const q = state.query.trim().toLowerCase();
  const now = Date.now();

  return listings.filter(l => {
    // Source filter
    if (state.sourceFilter !== 'all' && l.source !== state.sourceFilter) return false;

    // Free-entry filter — only when freeEntry is explicitly true
    if (state.freeEntryOnly && l.freeEntry !== true) return false;

    // Agent-friendly filter — agentAccess must indicate agents are permitted
    if (state.agentOnly) {
      const aa = l.agentAccess;
      if (aa !== 'AGENT' && aa !== 'AGENT_ALLOWED') return false;
    }

    // No-KYC filter — only when noKyc is exactly true (R14)
    if (state.noKycOnly && l.noKyc !== true) return false;

    // Minimum prize filter — listings with prizeUsd null or below threshold are hidden (R14)
    if (state.minPrize > 0) {
      if (l.prizeUsd === null || l.prizeUsd < state.minPrize) return false;
    }

    // Deadline window filter — only listings with a deadline inside the window, not ended (R14)
    if (state.deadlineWindow !== 'any') {
      if (!l.deadline) return false;
      const ms = l.deadline.getTime() - now;
      if (ms <= 0) return false; // ended listings never match a window
      const windowMs = {
        '48h': 48 * 60 * 60 * 1000,
        '7d':   7 * 24 * 60 * 60 * 1000,
        '30d': 30 * 24 * 60 * 60 * 1000,
      }[state.deadlineWindow];
      if (windowMs && ms > windowMs) return false;
    }

    // Indonesia eligibility filter (R14)
    // idEligible is intentionally null for all current listings — no adapter sets it.
    // The Indonesia toggle yields an empty grid with a specific message rather than
    // showing guessed data.
    if (state.idEligibleOnly && l.idEligible !== true) return false;

    // Search — title, sponsor, tags (case-insensitive OR across fields)
    if (q) {
      const inTitle   = (l.title   || '').toLowerCase().includes(q);
      const inSponsor = (l.sponsor || '').toLowerCase().includes(q);
      const inTags    = (l.tags    || []).some(t => t.toLowerCase().includes(q));
      if (!inTitle && !inSponsor && !inTags) return false;
    }

    return true;
  });
}

/**
 * Sort a filtered listing array according to state.sort.
 * Returns a new sorted array; does not mutate input.
 *
 * "deadline" sort:
 *   - Ended listings (deadline in past) go last
 *   - Within non-ended: ascending by deadline; nulls after non-nulls
 *   - Within ended: descending by deadline (most recently ended first)
 *
 * "prize" sort:
 *   - Descending by prizeUsd; nulls last
 *
 * @param {Listing[]} listings
 * @param {typeof _state} state
 * @returns {Listing[]}
 */
function applySort(listings, state) {
  const now = Date.now();
  const arr = listings.slice(); // avoid mutating input

  if (state.sort === 'prize') {
    return arr.sort((a, b) => {
      if (a.prizeUsd === null && b.prizeUsd === null) return 0;
      if (a.prizeUsd === null) return 1;
      if (b.prizeUsd === null) return -1;
      return b.prizeUsd - a.prizeUsd;
    });
  }

  // Default: deadline sort
  return arr.sort((a, b) => {
    const aEnded = a.deadline && a.deadline.getTime() <= now;
    const bEnded = b.deadline && b.deadline.getTime() <= now;
    const aNull  = !a.deadline;
    const bNull  = !b.deadline;

    // Ended to the bottom
    if (aEnded && !bEnded) return  1;
    if (!aEnded && bEnded) return -1;

    // Both ended — most recently ended first
    if (aEnded && bEnded) return b.deadline.getTime() - a.deadline.getTime();

    // Nulls after non-nulls (but before ended)
    if (aNull && !bNull) return  1;
    if (!aNull && bNull) return -1;
    if (aNull && bNull)  return  0;

    // Both have future deadlines — ascending
    return a.deadline.getTime() - b.deadline.getTime();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 8. RENDER ORCHESTRATOR
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Main render function.
 * Derives filtered + sorted view from _state.listings, then rebuilds #grid.
 * This is the ONLY function that may clear and repopulate #grid.
 */
function render() {
  const grid = document.getElementById('grid');
  if (!grid) return;

  const filtered = applyFilters(_state.listings, _state);
  const sorted   = applySort(filtered, _state);

  // Clear grid
  while (grid.firstChild) grid.removeChild(grid.firstChild);

  if (sorted.length === 0 && _state.listings.length === 0) {
    grid.appendChild(renderEmpty(
      'No listings available — check your connection.',
      'The snapshot may be missing. Try refreshing.'
    ));
  } else if (sorted.length === 0) {
    // Indonesia toggle: special empty state explaining no source publishes region data
    if (_state.idEligibleOnly) {
      grid.appendChild(renderEmpty(
        'No results for Indonesia eligibility.',
        'No source currently publishes per-listing region eligibility data, so the radar shows nothing rather than guess. Check the listing terms directly on each source.'
      ));
    } else {
      const q = _state.query.trim();
      grid.appendChild(renderEmpty(
        q ? `No results for "${q}"` : 'No listings match the active filters.',
        'Clear filters or search to see more.'
      ));
    }
  } else {
    const frag = document.createDocumentFragment();
    sorted.forEach((listing, idx) => {
      const card = renderCard(listing);
      // Stagger animation: CSS variable drives delay, respects prefers-reduced-motion via CSS
      card.style.setProperty('--card-index', String(idx));
      card.classList.add('card--entering');
      frag.appendChild(card);
    });
    grid.appendChild(frag);
  }

  // Result count
  const countEl = document.getElementById('result-count');
  if (countEl) {
    if (_state.listings.length > 0) {
      const total = _state.listings.length;
      const shown = sorted.length;
      countEl.textContent = shown === total
        ? `Showing all ${total} listings`
        : `Showing ${shown} of ${total} listings`;
    } else {
      countEl.textContent = '';
    }
  }

  // Update timestamp (may have changed if snapshotSources changed)
  updateTimestampDisplay();
}

// ─────────────────────────────────────────────────────────────────────────────
// 9. COUNTDOWN TICKER
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Update countdown text and urgency classes on all rendered cards.
 * Also recomputes verdict badges (a card may cross the 72h or 0h threshold).
 * Does NOT re-render the full grid.
 */
function updateCountdowns() {
  const now = new Date();
  const cards = document.querySelectorAll('.card[data-id]');

  cards.forEach(card => {
    // Look up the live listing object
    const listing = _state.listings.find(l => l.id === card.dataset.id);
    if (!listing) return;

    // Update urgency class
    const uc = urgencyClass(listing, now);
    // Remove all urgency classes, add correct one
    card.classList.remove('urgency-open', 'urgency-soon', 'urgency-critical', 'urgency-ended', 'urgency-unknown');
    card.classList.add(uc);

    // Update countdown text
    const countdownEl = card.querySelector('[data-countdown-target]');
    if (countdownEl && listing.deadline) {
      countdownEl.textContent = formatCountdown(listing.deadline, now);
    }

    // Recompute and update verdict badge
    const vBadge = card.querySelector('[data-verdict-target]');
    if (vBadge) {
      const verd = verdictFor(listing, now);
      vBadge.textContent = verd;
      // Rewrite verdict class
      const cls = vBadge.className
        .split(' ')
        .filter(c => !c.startsWith('verdict--'))
        .join(' ');
      vBadge.className = `${cls} verdict--${verdictSlug(verd)}`;
    }

    // Recompute urgency pill (R15)
    // Pill is in the badges div. We update or add/remove it as the deadline crosses.
    const badgesDiv = card.querySelector('.card-badges');
    let pill = card.querySelector('[data-urgency-pill]');
    if (listing.deadline) {
      const msLeft = listing.deadline.getTime() - now.getTime();
      if (msLeft > 0 && msLeft < 48 * 60 * 60 * 1000) {
        const isCritical = msLeft < 24 * 60 * 60 * 1000;
        if (!pill) {
          pill = document.createElement('span');
          pill.dataset.urgencyPill = 'true';
          if (badgesDiv) badgesDiv.appendChild(pill);
        }
        pill.className = isCritical
          ? 'urgency-pill urgency-pill--critical'
          : 'urgency-pill urgency-pill--soon';
        pill.textContent = isCritical ? 'Closing <24h' : 'Closing <48h';
      } else {
        // Outside the pill window — remove if present
        if (pill) pill.remove();
      }
    }
  });
}
// ─────────────────────────────────────────────────────────────────────────────
// 10. UI EVENT WIRING
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Simple debounce helper.
 * @param {Function} fn
 * @param {number} ms
 * @returns {Function}
 */
function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function wireControls() {
  // Search — debounced at 150ms
  const searchInput = document.getElementById('search-input');
  if (searchInput) {
    searchInput.addEventListener('input', debounce(() => {
      _state.query = searchInput.value;
      render();
    }, 150));
  }

  // Source filter
  const sourceFilter = document.getElementById('source-filter');
  if (sourceFilter) {
    sourceFilter.addEventListener('change', () => {
      _state.sourceFilter = sourceFilter.value;
      render();
    });
  }

  // Sort select
  const sortSelect = document.getElementById('sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      _state.sort = sortSelect.value;
      render();
    });
  }

  // Free entry toggle
  const toggleFree = document.getElementById('toggle-free-entry');
  if (toggleFree) {
    toggleFree.addEventListener('click', () => {
      _state.freeEntryOnly = !_state.freeEntryOnly;
      toggleFree.setAttribute('aria-checked', String(_state.freeEntryOnly));
      render();
    });
  }

  // Agent-friendly toggle
  const toggleAgent = document.getElementById('toggle-agent');
  if (toggleAgent) {
    toggleAgent.addEventListener('click', () => {
      _state.agentOnly = !_state.agentOnly;
      toggleAgent.setAttribute('aria-checked', String(_state.agentOnly));
      render();
    });
  }

  // No-KYC toggle (R14)
  const toggleNoKyc = document.getElementById('toggle-no-kyc');
  if (toggleNoKyc) {
    toggleNoKyc.addEventListener('click', () => {
      _state.noKycOnly = !_state.noKycOnly;
      toggleNoKyc.setAttribute('aria-checked', String(_state.noKycOnly));
      render();
    });
  }

  // Minimum prize select (R14)
  const minPrizeSelect = document.getElementById('min-prize-select');
  if (minPrizeSelect) {
    minPrizeSelect.addEventListener('change', () => {
      _state.minPrize = Number(minPrizeSelect.value) || 0;
      render();
    });
  }

  // Deadline window select (R14)
  const deadlineWindowSelect = document.getElementById('deadline-window-select');
  if (deadlineWindowSelect) {
    deadlineWindowSelect.addEventListener('change', () => {
      _state.deadlineWindow = deadlineWindowSelect.value;
      render();
    });
  }

  // Indonesia eligibility toggle (R14)
  const toggleIdEligible = document.getElementById('toggle-id-eligible');
  if (toggleIdEligible) {
    toggleIdEligible.addEventListener('click', () => {
      _state.idEligibleOnly = !_state.idEligibleOnly;
      toggleIdEligible.setAttribute('aria-checked', String(_state.idEligibleOnly));
      render();
    });
  }

  // Clear filters button (R14)
  const clearFiltersBtn = document.getElementById('clear-filters');
  if (clearFiltersBtn) {
    clearFiltersBtn.addEventListener('click', () => {
      _state.query          = '';
      _state.sourceFilter   = 'all';
      _state.freeEntryOnly  = false;
      _state.agentOnly      = false;
      _state.noKycOnly      = false;
      _state.minPrize       = 0;
      _state.deadlineWindow = 'any';
      _state.idEligibleOnly = false;
      _state.sort           = 'deadline';

      // Reset all DOM controls
      const si = document.getElementById('search-input');
      if (si) si.value = '';
      const sf = document.getElementById('source-filter');
      if (sf) sf.value = 'all';
      const ss = document.getElementById('sort-select');
      if (ss) ss.value = 'deadline';
      const mps = document.getElementById('min-prize-select');
      if (mps) mps.value = '0';
      const dws = document.getElementById('deadline-window-select');
      if (dws) dws.value = 'any';

      [toggleFree, toggleAgent, toggleNoKyc, toggleIdEligible].forEach(btn => {
        if (btn) btn.setAttribute('aria-checked', 'false');
      });

      render();
    });
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 11. INIT
// ─────────────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', async () => {
  // Wire UI controls first so they respond even before data arrives
  wireControls();

  // Show skeleton while loading
  const grid = document.getElementById('grid');
  if (grid) grid.appendChild(renderSkeleton());

  // Set timestamp to "Fetching…" (already in HTML, but keep in sync)
  const tsEl = document.getElementById('data-timestamp');
  if (tsEl) tsEl.textContent = 'Fetching live data…';

  // Load data (live fetch with per-source snapshot fallback)
  await loadAllSources();

  // Initial render
  render();

  // Run countdown ticker immediately, then every 60 seconds
  updateCountdowns();
  setInterval(updateCountdowns, 60000);
});
