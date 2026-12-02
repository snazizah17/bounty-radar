# Bounty Radar — Design

## Why this wins

| Judging criterion | Concrete evidence in this design |
|---|---|
| **Potential Impact** | Eliminates three-tab workflow for a weekly-active audience of agent builders and hackathon hunters; snapshot fallback means the page stays useful even when APIs are down |
| **Technological Implementation** | Three APIs with incompatible shapes (HTML-wrapped strings, token-denominated rewards, cursor-paginated status objects) unified by a single normalisation pipeline; spec-driven Kiro workflow with steering, multi-round specs, `radar-keeper` custom agent, and a `promptSubmit` hook — all committed and auditable |
| **Design** | FRANKENSTEIN chimera is literal and coherent: mismatched sources stitched into one schema, Halloween UI that is thematically on-point without sacrificing WCAG AA; `verdictFor()` replaces a confusing badge cluster with a single honest sentence |
| **Innovation / Idea** | A radar for agents, built by agents; `verdictFor()` replaces invented badge guesswork with a pure function over confirmed data; the `radar-keeper` hook surfaces snapshot staleness before the user ever asks |
| **Presentation** | Demo arc: three-tab problem (10 s) → radar sweep reveal (20 s) → verdict badge on a live card (20 s) → hook firing in the terminal (15 s) → agents-building-for-agents close (15 s) = under 90 s of substance, leaves room for questions |

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│  Browser (file:// or static host)                           │
│                                                             │
│  index.html ──loads──► styles.css                           │
│       │                                                     │
│       └──loads (defer)──► app.js                            │
│                               │                             │
│              ┌────────────────┼────────────────┐            │
│              ▼                ▼                ▼            │
│        fetchDevpost()  fetchSuperteam()  fetchMakeFun()     │
│              │                │                │            │
│       normalise()      normalise()      normalise()         │
│              └────────────────┼────────────────┘            │
│                               ▼                             │
│                        merge + dedup                        │
│                               │                             │
│                    per-source fallback if needed            │
│                    (window.BOUNTY_RADAR_SNAPSHOT)           │
│                               │                             │
│                               ▼                             │
│                     applyFilters(state)                     │
│                     applySort(state)                        │
│                               │                             │
│                               ▼                             │
│                        renderGrid()                         │
│                               │                             │
│                    ┌──────────┴──────────┐                  │
│                    ▼                     ▼                  │
│              renderCard()         renderEmpty()             │
│                                                             │
│  Countdown ticker: setInterval(updateCountdowns, 30 000)   │
└─────────────────────────────────────────────────────────────┘
```

The page has no server-side component. `app.js` is the entire runtime: data fetching,
normalisation, state management, and DOM rendering. There is no virtual DOM, no reactive
framework, no module system. State is a single plain object (`window._state`) mutated by
event handlers and re-rendered by a single `render()` call.

---

## State Model

```js
// Written once on init, never replaced — only mutated in place
window._state = {
  listings:   [],        // Listing[] — full merged set, post-normalisation
  filtered:   [],        // Listing[] — view after filters + sort; derived, not stored
  query:      "",        // current search string
  sourceFilter: "all",   // "all" | "devpost" | "superteam" | "makefun"
  freeEntry:  false,     // boolean filter toggle
  agentOnly:  false,     // boolean filter toggle
  sort:       "deadline",// "deadline" | "prize"
  dataAsOf:   null,      // Date | null — last successful fetch time
  snapshotSources: new Set(), // sources currently served from snapshot
};
```

`render()` derives `filtered` from `listings` on every call. No intermediate caching of
the filtered list between renders — the array is small enough (< 500 items) that re-
filtering on every keystroke is imperceptible.

---

## Source Adapters

Each adapter is a standalone `async function` that returns `Listing[]` or throws. The
caller (`loadAllSources()`) wraps each in a `Promise.allSettled` branch; a thrown error
causes that source to fall back to its snapshot slice.

### Adapter A — Devpost

**Endpoint:** `GET https://devpost.com/api/hackathons?page=1&per_page=24&order_by=deadline&sort_direction=asc`

**Response shape (relevant fields):**
```json
{
  "hackathons": [
    {
      "id": 12345,
      "title": "Example Hack",
      "url": "https://example.devpost.com",
      "prize_amount": "<p>$10,000 in prizes</p>",
      "submission_period_dates": "Oct 15, 2026 - Nov 15, 2026",
      "organization_name": "ACME Corp",
      "themes": [{ "name": "Open Innovation" }],
      "registrations_count": 420
    }
  ]
}
```

**Mapping to unified schema:**

| Source field | Schema field | Transform |
|---|---|---|
| `id` | `id` | `"devpost-" + id` |
| `title` | `title` | verbatim |
| `url` | `url` | verbatim |
| `prize_amount` | `prizeUsd` / `prizeText` | Strip HTML tags with regex `/(<[^>]+>)/g`. Then try to parse a leading dollar figure with `/\$([0-9,]+(\.[0-9]+)?)(k\b)?/i` — multiply by 1000 if "k" suffix. If parse succeeds → `prizeUsd` (Number). If it fails or the string is absent → `prizeUsd: null`, `prizeText: stripped_string`. |
| `submission_period_dates` | `deadline` / `deadlineText` | Match pattern `/([\w]+ \d{1,2},?\s*\d{4})\s*[-–]\s*([\w]+ \d{1,2},?\s*\d{4})/`. The second capture group is the end date. Parse with `new Date(endDateStr)`. If `isNaN(result)` → `deadline: null`, `deadlineText: original_string`. |
| `organization_name` | `sponsor` | verbatim or null if empty string |
| `themes[].name` | `tags` | array of name strings |
| `registrations_count` | `submissions` | number or null |
| — | `freeEntry` | always `null` (no source field) |
| — | `noKyc` | always `null` (no source field) |
| — | `agentAccess` | always `null` (no source field) |

**Pagination:** Fetch only page 1 (`per_page=24`) in v1. Fetching subsequent pages is a
post-launch concern; the snapshot generator does paginate fully.

**Known quirks:**
- `prize_amount` may be `""` (empty string) or `null` — treat both as absent.
- `submission_period_dates` uses an en-dash (`–`) not a hyphen; the regex must match both.
- Some hackathons have no `themes` array — default to `[]`.

---

### Adapter B — Superteam Earn

**Endpoint:** `GET https://superteam.fun/api/listings?type=hackathon&limit=20&skip=0`

**Response shape (relevant fields):**
```json
{
  "bounties": [
    {
      "id": "abc123",
      "title": "Agent Track Bounty",
      "slug": "agent-track-bounty",
      "rewardAmount": 5000,
      "token": "USDC",
      "deadline": "2026-11-30T23:59:00.000Z",
      "sponsor": { "name": "Solana Foundation" },
      "skills": ["AI", "Rust"],
      "applicantType": "ANYONE",
      "applicationLink": null
    }
  ]
}
```

**Mapping to unified schema:**

| Source field | Schema field | Transform |
|---|---|---|
| `id` | `id` | `"superteam-" + id` |
| `title` | `title` | verbatim |
| `slug` | `url` | `` `https://superteam.fun/listings/${slug}` `` |
| `rewardAmount` + `token` | `prizeUsd` / `prizeText` | If `token` is in `["USDC","USDT","DAI","BUSD"]` → `prizeUsd = rewardAmount`. Otherwise → `prizeUsd: null`, `prizeText: "${rewardAmount} ${token}"`. |
| `deadline` | `deadline` | `new Date(deadline)`. If `isNaN` → `null`. |
| `sponsor.name` | `sponsor` | verbatim or null |
| `skills[]` | `agentAccess` | `skills.some(s => ["AI","Agents","AI/ML"].includes(s))` → `true`; else `null` |
| `applicantType`, `applicationLink` | `freeEntry` | **Inferred heuristic** (see note below) |
| — | `noKyc` | always `null` |
| — | `tags` | derived from `skills` array |
| — | `submissions` | null (not in API) |

**freeEntry inference rule (R8.8):**
```js
// HEURISTIC — not an explicit API field. Treat as approximate.
// Superteam "ANYONE" applicant type with no external application link
// suggests open entry, but cannot confirm absence of wallet-verification KYC.
// Badge is prefixed "~Free entry" to signal inference.
freeEntry = (applicantType === "ANYONE" && !applicationLink) ? true : null;
```
This comment must appear verbatim in `app.js` adjacent to the assignment.

**Pagination:** `?skip=0&limit=20` only in v1. The API may return fewer items than the
limit; that is not an error.

**Known quirks:**
- Response root key may be `bounties` or `listings` — check both.
- `deadline` may be a future ISO string or already-past — both are valid; urgency logic
  handles the past case.
- `token` may be absent; default to `prizeText: "${rewardAmount}"` with no token suffix.

---

### Adapter C — make.fun

**Endpoint:** `GET https://make.fun/api/competitions?limit=20`

**Response shape (relevant fields):**
```json
{
  "competitions": [
    {
      "id": "mf-789",
      "title": "Halloween Build Challenge",
      "url": "https://make.fun/c/halloween-build",
      "prizePool": 25000,
      "endsAt": "2026-11-01T00:00:00Z",
      "organizer": { "name": "make.fun" },
      "entryFeeUsd": 0,
      "status": "active",
      "tags": ["AI", "Halloween"]
    }
  ],
  "pagination": {
    "nextCursor": "eyJpZCI6Im1mLTc4OSJ9"
  }
}
```

**Mapping to unified schema:**

| Source field | Schema field | Transform |
|---|---|---|
| `id` | `id` | `"makefun-" + id` |
| `title` | `title` | verbatim |
| `url` | `url` | verbatim |
| `prizePool` | `prizeUsd` | number or null if absent/0 (0 may mean TBA, not zero prize) |
| `endsAt` | `deadline` | `new Date(endsAt)`, or null if absent/invalid |
| `organizer.name` | `sponsor` | verbatim or null |
| `entryFeeUsd` | `freeEntry` | `entryFeeUsd === 0 || entryFeeUsd == null ? true : false` |
| `status` | `tags` | prepend `status` as a tag (e.g. `["active", "AI", "Halloween"]`) |
| `tags[]` | `tags` | merged with status tag above |
| — | `noKyc` | always `null` |
| — | `agentAccess` | always `null` |
| — | `submissions` | null |

**Pagination:** make.fun uses cursor pagination. In v1, fetch only the first page
(`limit=20`, no cursor). The snapshot generator fetches all pages via the cursor loop.

**Known quirks:**
- `prizePool: 0` is ambiguous — could mean "no prize" or "TBA". Treat 0 as `prizeUsd: null`
  with `prizeText: "TBA"` to avoid displaying "$0".
- `status: "ended"` items should be included; the urgency logic will render them as ENDED
  regardless of `endsAt` value.
- `url` may be a relative path (`/c/slug`) — prefix with `https://make.fun` if no protocol.

---

## Snapshot Generation (`tools/build_snapshot.py`)

The script uses only Python 3 stdlib (`urllib.request`, `json`, `datetime`).

**Execution flow:**
1. Call Devpost API (pages 1–5, `per_page=24`).
2. Call Superteam API (skip=0,20,40 until response length < limit).
3. Call make.fun API, follow `nextCursor` until null.
4. Normalise all results using the same field-mapping logic as the JS adapters (duplicated
   in Python for independence).
5. Serialise to `data/snapshot.json` (pretty-printed, 2-space indent).
6. Write `data/snapshot.js`:
   ```js
   window.BOUNTY_RADAR_SNAPSHOT = {asOf: "...", listings: [...]};
   ```
7. Print a summary: `Wrote N listings (devpost: X, superteam: Y, makefun: Z)`.

The Python normaliser intentionally duplicates the JS mapping rather than sharing code —
the two implementations can diverge slightly to validate each other during development.

---

## Component Breakdown

### `<header>` — Header / Hero

**Elements:** App title ("🕷 Bounty Radar"), tagline ("One sweep. Every bounty. No tabs."),
a pumpkin or spider-web SVG decorative element (`aria-hidden="true"`).

**Behaviour:** Static. No interactivity. The "Data as of" timestamp is rendered here as a
`<p id="data-timestamp">` element updated by `app.js`.

---

### `<section id="controls">` — Filter Bar

**Elements:**
- `<input type="search" id="search-input" aria-label="Search listings">` — live search
- `<select id="source-filter" aria-label="Filter by source">` — All / Devpost / Superteam / make.fun
- `<button id="toggle-free-entry" role="switch" aria-checked="false">Free entry</button>`
- `<button id="toggle-agent" role="switch" aria-checked="false">Agent-friendly</button>`
- `<select id="sort-select" aria-label="Sort by">` — Deadline soonest / Prize highest

**Behaviour:** Each control fires an `input` or `change` event that mutates `_state` and
calls `render()`. No debounce needed for the select/toggle controls; the search input is
debounced at 150 ms to avoid re-rendering on every keystroke during fast typing.

---

### `<main id="grid">` — Card Grid

**Elements:** CSS Grid container. Each listing becomes an `<article class="card">`.

**Skeleton state:** On first load, before data arrives, render 6 `<article class="card card--skeleton">` elements as placeholders. Remove them when real data renders.

**Empty state:** When `filtered.length === 0`, render a single `<div class="empty-state">`
with a ghost emoji (`👻`) and the appropriate message (no results vs. no data).

---

### Card anatomy (`<article class="card urgency-{state}">`)

```
┌─────────────────────────────────────┐
│  [SOURCE BADGE]  [FREE] [AGENT] [~] │  ← badge row
│                                     │
│  Card Title (h2)                    │
│  Sponsor name                       │
│                                     │
│  💰 $10,000              ⏱ 6 d 4 h │  ← prize + countdown row
│                                     │
│  tag1  tag2  tag3  tag4             │
│                                     │
│               [View listing →]      │  ← CTA
└─────────────────────────────────────┘
```

The card's root `<article>` carries the urgency class. The countdown element
(`<span class="countdown">`) is targeted by the interval ticker without full re-render.

---

### `<footer>` — Footer

Static content: "Built for Kiroween 2026 · FRANKENSTEIN category · spec-driven with Kiro".
GitHub repo link. No dynamic behaviour.

---

## Correctness Properties

These are invariants that must hold at runtime; they are verifiable by inspection:

| Property | Invariant |
|---|---|
| **No invented badges** | The only code paths that set `freeEntry: true`, `noKyc: true`, or `agentAccess: true` are the explicit field mappings in each adapter. No default value, fallback, or guessed state may set these to `true`. |
| **No silent expiry** | Ended listings are always present in the rendered output unless actively filtered out by a user action. They carry `.urgency-ended` and appear below open listings. |
| **Null prize never rendered as $0** | The prize display function branches on `prizeUsd !== null` before formatting; a null value always produces "Prize TBA" or the raw `prizeText`. |
| **XSS prevention** | No adapter or render function assigns to `.innerHTML` with data from API responses. All text from external sources is assigned via `.textContent`. URLs assigned to `href` attributes are validated to start with `https://`. |
| **Snapshot only as fallback** | The app only reads `window.BOUNTY_RADAR_SNAPSHOT` after a fetch failure. It never prefers the snapshot over a live response, even if the snapshot is newer. |
| **Data timestamp always visible** | The `#data-timestamp` element is never hidden via CSS or `display:none`. Even during the loading skeleton phase it shows "Fetching…". |

---

## Error Handling

| Scenario | Handling |
|---|---|
| Single source fetch throws | Catch in `loadAllSources()`; fall back to that source's snapshot slice; mark source in `_state.snapshotSources`; continue rendering |
| All three fetches throw | Full snapshot fallback; timestamp shows snapshot `asOf` with "(cached snapshot)" suffix |
| Snapshot global missing | `window.BOUNTY_RADAR_SNAPSHOT` check with `typeof`; if absent, treat that source as returning `[]` |
| Malformed listing in response | Per-item try/catch in the normaliser; skip the item, log `console.warn("Skipped malformed listing:", item)` |
| `new Date(str)` returns `NaN` | Checked via `isNaN(d.getTime())`; set `deadline: null`, `deadlineText: str` |
| Prize parsing fails | Falls through to `prizeUsd: null`, `prizeText: rawString` |
| URL missing protocol | Prepend `https://` if the string starts with `/`; reject (omit card) if the resulting URL does not start with `https://` |
| Countdown ticker fires on ended listing | Urgency function returns `"ended"` immediately; no arithmetic errors from negative deltas |

---

## Countdown Logic

```
function getUrgency(deadline) {
  if (!deadline) return "unknown";
  const msLeft = deadline.getTime() - Date.now();
  if (msLeft <= 0)                    return "ended";
  if (msLeft < 24 * 60 * 60 * 1000)  return "critical";   // < 24 h
  if (msLeft < 7  * 24 * 60 * 60 * 1000) return "soon";   // < 7 d
  return "open";
}

function formatCountdown(deadline) {
  const ms = deadline.getTime() - Date.now();
  if (ms <= 0) return "ENDED";
  const d = Math.floor(ms / 86400000);
  const h = Math.floor((ms % 86400000) / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} m`;
  return `${m} m ${s} s`;
}
```

The ticker calls `updateCountdowns()` every 30 000 ms. That function iterates
`document.querySelectorAll("[data-deadline]")`, reads the `data-deadline` epoch attribute,
recomputes urgency and text, and updates the element's `textContent` and the card's urgency
class. It does not re-render the entire grid.

---

## Verdict Engine (`verdictFor`)

### Purpose

`verdictFor(listing, now)` replaces the multi-badge cluster with a single plain-language
verdict that reflects the strongest honest claim the data supports. It is a pure function:
no network, no DOM, no side effects. It can be tested by passing any `Listing` object and
a fixed `Date`.

### Decision table

| Priority | Condition | Verdict |
|---|---|---|
| 1 (highest) | `listing.deadline !== null && listing.deadline <= now` | `"Ended"` |
| 2 | `listing.agentAccess === true` | `"Agent-friendly"` |
| 3 | `listing.freeEntry === true` | `"Free entry"` |
| 4 | `listing.deadline !== null && (listing.deadline - now) < 72 * 3600 * 1000` | `"Closing soon"` |
| 5 (default) | (none of the above) | `"Check terms"` |

### Implementation

```js
/**
 * Returns a single plain-language eligibility verdict for a listing.
 * Pure function — no network, no DOM reads.
 * @param {Listing} listing
 * @param {Date} now  — pass Date.now() in production; injectable for tests
 * @returns {"Ended"|"Agent-friendly"|"Free entry"|"Closing soon"|"Check terms"}
 */
function verdictFor(listing, now) {
  // Priority 1: already over
  if (listing.deadline !== null && listing.deadline <= now) return "Ended";

  // Priority 2: source explicitly marks agent access
  if (listing.agentAccess === true) return "Agent-friendly";

  // Priority 3: source explicitly (or via documented heuristic) marks free entry
  if (listing.freeEntry === true) return "Free entry";

  // Priority 4: closing within 72 hours
  if (listing.deadline !== null &&
      (listing.deadline.getTime() - now.getTime()) < 72 * 60 * 60 * 1000) {
    return "Closing soon";
  }

  // Default: insufficient data for a stronger claim — never invent one
  return "Check terms";
}
```

### Correctness constraints

- `agentAccess === null` and `agentAccess === false` both fall through — no "Agent-friendly" verdict.
- `freeEntry === null` and `freeEntry === false` both fall through — no "Free entry" verdict.
- A listing title containing the word "agent" does not affect the verdict.
- The verdict is recomputed on every `render()` call and on every `updateCountdowns()` tick
  (a listing may cross the 72 h or 0 h threshold while the page is open).

### Unit test cases (manual, no runner needed)

| Input | Expected |
|---|---|
| `deadline = yesterday, agentAccess = true` | `"Ended"` (priority 1 wins) |
| `deadline = tomorrow, agentAccess = true` | `"Agent-friendly"` |
| `deadline = tomorrow, agentAccess = null, freeEntry = true` | `"Free entry"` |
| `deadline = 48 h from now, agentAccess = null, freeEntry = null` | `"Closing soon"` |
| `deadline = null, agentAccess = null, freeEntry = null` | `"Check terms"` |
| `deadline = next month, agentAccess = false, freeEntry = false` | `"Check terms"` |

---

## Kiro Workflow and Agent Config

### radar-keeper custom agent

`.kiro/agents/radar-keeper.json` defines a Kiro custom agent whose sole job is repo
maintenance:

- Refresh the data snapshot: `python3 tools/build_snapshot.py`
- Validate the output schema (check required fields are present, no null `id` values)
- Re-audit `tasks.md` checkboxes against actual file state (do not mark done what is not)

The agent is restricted to `fs_read`, `fs_write`, and `shell` tools — no web browsing,
no code execution beyond the snapshot script.

### promptSubmit hook

The `hooks` entry in `radar-keeper.json` runs on every `promptSubmit` event:

```sh
grep -m1 '"generatedAt"' data/snapshot.json || echo "snapshot not found"
```

This prints the snapshot's `generatedAt` timestamp before the agent processes any
instruction, making snapshot staleness visible at the start of every maintenance session
without the user having to ask.

### Demo evidence

Task 8.3 covers capturing hook output during the submission demo. The hook firing in the
terminal is a 15-second beat in the demo script (Phase 2, Task P2.2).

---

## Testing Notes

No automated test runner is included (no build step). Verification is manual and checklist-
driven (see `tasks.md`). The following test scenarios should be run before submission:

1. **Live data happy path:** Open page with network. Confirm cards from all three sources
   appear, timestamps are today, no console errors.

2. **Full snapshot fallback:** Block all three API domains in browser DevTools Network tab
   (request blocking). Reload. Confirm snapshot data appears, timestamp shows "(cached
   snapshot)", no uncaught exceptions.

3. **Partial fallback:** Block only Devpost. Confirm Superteam and make.fun show live data;
   Devpost cards show "(snapshot)" label in source badge.

4. **Badge honesty audit:** Inspect the DOM of 10 random cards. For each badge present,
   open the source listing and confirm the claim is true.

5. **Countdown accuracy:** Note countdown values for 3 cards. After 60 seconds, verify the
   values have decremented by approximately 60 seconds.

6. **Filter & search:** Test each filter independently and in combination. Confirm AND
   logic, empty-state message, and filter reset.

7. **Mobile layout:** Resize to 375 px width. Confirm single-column, no horizontal scroll,
   touch targets ≥ 44 px.

8. **Reduced motion:** Add `@media (prefers-reduced-motion: reduce)` override in DevTools.
   Confirm `.urgency-critical` pulse stops.

9. **file:// protocol:** Open `index.html` directly (no server). Confirm skeleton appears,
   snapshot loads (live fetches will likely fail due to CORS), no console errors.

10. **No external requests:** Open DevTools Network, reload page, filter to requests not
    matching the page origin or the three API domains. Confirm zero external requests.

---

## Phase 2 Adapters (addendum — 2026-11-21)

### Adapter D — DoraHacks REST v1 Hub

**Endpoint:** `GET https://dorahacks.io/api/v1/hub/hackathons?page=N&page_size=50&sort_by=-timeline_end`

**Required headers:** `Accept: application/json`, `Referer: https://dorahacks.io/`, browser `User-Agent`.

**Note:** The legacy endpoint `/api/hackathon/list` is retired (returns 404). All callers must use the v1 hub path.

**Response shape (relevant fields):**
```json
{
  "count": 120,
  "next": "...",
  "results": [
    {
      "id": 42,
      "title": "Example Hackathon",
      "uname": "example-hack-2026",
      "timeline_start": 1760000000,
      "timeline_end": 1762000000,
      "bonus_price": 10000,
      "tags": "AI,Web3,DeFi",
      "ecosystem": "Ethereum",
      "hackers_count": 180,
      "buidls_count": 34,
      "owner": { "id": 7, "name": "ACME DAO" }
    }
  ]
}
```

**Mapping to unified schema:**

| Source field | Schema field | Transform |
|---|---|---|
| `id` | `id` | `"dorahacks-" + id` |
| `title` | `title` | verbatim |
| `uname` | `url` | `"https://dorahacks.io/hackathon/" + uname + "/detail"` |
| `timeline_end` | `deadline` | unix seconds → ISO-8601 UTC; skip row if `timeline_end <= now` |
| `bonus_price` | `prizeUsd` | number if `> 0`, else `null` |
| `tags` | `tags` | comma-split string, max 4 items; append `ecosystem` if not already present |
| `owner.name` | `sponsor` | verbatim or `"DoraHacks"` |
| `buidls_count` | `submissions` | number or `null` |
| — | `freeEntry` | always `null` (no source field) |
| — | `noKyc` | always `null` (no source field) |
| — | `agentAccess` | always `null` (no source field) |

**Pagination strategy:** pages 1–3 in snapshot generator (page_size 50 each = up to 150 candidates); first page only in live JS fetch. Cap at 20 soonest future listings after filtering.

**Rows skipped:** any row where `uname` is null/empty or `timeline_end` is in the past.

---

### Adapter E — Gitcoin Grants Stack Indexer (GraphQL)

**Endpoint:** `POST https://grants-stack-indexer-v2.gitcoin.co/graphql`

**Method:** POST with `Content-Type: application/json` body `{ "query": "..." }`.

**Example query:**
```graphql
{
  rounds(
    first: 50,
    orderBy: donationsEndTime,
    orderDirection: asc,
    where: { donationsEndTime_gt: "<unix_seconds_now>" }
  ) {
    id
    chainId
    roundMetadata
    applicationsEndTime
    donationsEndTime
    matchAmountInUsd
  }
}
```

**Mapping to unified schema:**

| Source field | Schema field | Transform |
|---|---|---|
| `id` + `chainId` | `id` | `"gitcoin-" + chainId + "-" + id` |
| `roundMetadata.name` | `title` | verbatim; fallback `"Gitcoin round " + id` |
| `donationsEndTime` or `applicationsEndTime` | `deadline` | unix seconds or ISO-8601 → `Date`; first non-null wins |
| `matchAmountInUsd` | `prizeUsd` | number if `> 0`, else `null` |
| — | `sponsor` | always `"Gitcoin"` |
| — | `url` | `"https://explorer.gitcoin.co/#/round/" + chainId + "/" + id` |
| — | `freeEntry` | always `null` |
| — | `noKyc` | always `null` |
| — | `agentAccess` | always `null` |
| — | `submissions` | always `null` |

**Honesty constraint:** the indexer host (`grants-stack-indexer-v2.gitcoin.co`) was unreachable from the build sandbox at 2026-11-21. The JS adapter throws on failure; `loadAllSources()` falls back to the snapshot slice (which is empty, since the generator also caught the error). The snapshot slice for Gitcoin is intentionally 0 — no data is fabricated to fill it. If the host becomes reachable, re-running `python3 tools/build_snapshot.py` will populate the slice automatically.
