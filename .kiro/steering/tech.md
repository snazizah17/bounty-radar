# Bounty Radar — Tech Steering

## Stack

**Dependency-free static web app.** The deliverable is exactly three files:

```
index.html   — semantic HTML shell, no inline scripts or styles
styles.css   — all visual rules, CSS custom properties, responsive layout
app.js       — all runtime logic: fetch, normalise, render, filter, sort
```

No build step. No `package.json`. No bundler. No framework. No external fonts. No CDN links.
Running `open index.html` in any modern browser must produce a fully functional page.

## Source APIs

### Devpost
- **Base URL:** `https://devpost.com/api/hackathons`
- **Pagination:** `?page=1&per_page=24&order_by=deadline&sort_direction=asc`
- **Key response fields:**
  - `id`, `title`, `url` — identity
  - `prize_amount` — often an HTML-wrapped string like `"<p>$10,000</p>"` or `"$10K in prizes"`;
    strip tags and parse conservatively
  - `submission_period_dates` — prose like `"Oct 15 – Nov 15, 2026"`; parse with a date
    range regex; if parsing fails, store as `deadlineText` and leave `deadline` null
  - `themes[].name` — map to `tags`
  - `organization_name` → `sponsor`
  - No `freeEntry`, `noKyc`, or `agentAccess` fields exist → always `false`/`null` for
    these badges

### Superteam Earn
- **Base URL:** `https://superteam.fun/api/listings`
- **Pagination:** `?type=hackathon&limit=20&skip=0`
- **Key response fields:**
  - `id`, `title`, `slug` → `url` as `https://superteam.fun/listings/${slug}`
  - `rewardAmount` (number) + `token` (string, e.g. `"USDC"`) → `prizeUsd` if token is a
    stablecoin (USDC, USDT, DAI), else store in `prizeText` as `"${rewardAmount} ${token}"`
  - `deadline` — ISO 8601 string; parse directly
  - `sponsor.name` → `sponsor`
  - `skills[]` — if any value is `"AI"` or `"Agents"`, set `agentAccess: true`
  - `applicantType` — if `"ANYONE"` and no `applicationLink`, consider `freeEntry: true`;
    document the heuristic prominently in a code comment so it can be audited
  - No `noKyc` field → always `null`

### make.fun
- **Base URL:** `https://make.fun/api/competitions`
- **Pagination:** cursor-based; `?limit=20&cursor=<token>`; next cursor in
  `response.pagination.nextCursor`; stop when `nextCursor` is null or absent
- **Key response fields:**
  - `id`, `title`, `url`
  - `prizePool` (number, USD) → `prizeUsd`
  - `endsAt` — ISO 8601 → `deadline`
  - `organizer.name` → `sponsor`
  - `entryFeeUsd` — if `0` or absent, `freeEntry: true`; if > 0, `freeEntry: false`
  - `status` — `"active"` | `"ended"` | `"upcoming"`; expose as a tag; ended listings are
    included but rendered with the ENDED state
  - `tags[]` → `tags`
  - No `noKyc` or `agentAccess` fields → always `null`/`false`

## Unified Listing Schema

Every listing, regardless of source, is normalised to this object before rendering:

```js
{
  id:           String,   // "<source>-<original-id>"
  title:        String,
  source:       "devpost" | "superteam" | "makefun",
  sponsor:      String | null,
  prizeUsd:     Number | null,   // null if we could not parse a USD amount
  prizeText:    String | null,   // raw prize string when prizeUsd is null
  deadline:     Date   | null,   // null if we could not parse
  deadlineText: String | null,   // raw string when deadline is null
  url:          String,
  tags:         String[],
  freeEntry:    Boolean | null,  // null = unknown (never invent true)
  noKyc:        Boolean | null,  // null = unknown (never invent true)
  agentAccess:  Boolean | null,  // null = unknown (never invent true)
  submissions:  Number  | null,
}
```

**Null semantics:** `null` means "we don't know". A badge renders only when the value is
exactly `true`. `false` and `null` both suppress the badge — they are visually identical to
the user but semantically distinct in the data.

## Data Strategy

### Live fetch (primary path)
On page load, `app.js` fires three `fetch()` calls in parallel. Each adapter normalises the
response into the unified schema. Results are merged, deduplicated on `id`, and rendered.

A visible **"Data as of [timestamp]"** line is updated to `new Date().toLocaleString()` when
the last adapter resolves (or rejects). This timestamp is never hidden.

### Snapshot fallback
`data/snapshot.js` is a hand-committed (or CI-generated) file that assigns the snapshot
array to a global:

```js
window.BOUNTY_RADAR_SNAPSHOT = { asOf: "2026-11-18T00:00:00Z", listings: [ /* ... */ ] };
```

`data/snapshot.json` holds the same data as pure JSON (used by the Python generator and for
inspection).

If **all three** live fetches fail (network error, CORS block, non-200), the app falls back
to `window.BOUNTY_RADAR_SNAPSHOT`. The "data as of" display then shows the snapshot's `asOf`
timestamp with a **"(cached snapshot)"** suffix in a distinct muted colour.

If some fetches succeed and some fail, only the failed sources fall back to their slice of
the snapshot. Each source is independent.

### Snapshot generator
`tools/build_snapshot.py` is a Python 3 script with no third-party dependencies (stdlib
`urllib.request` only). It calls the same three APIs, normalises to the same schema, and
writes `data/snapshot.json` and `data/snapshot.js`. Run it manually or in CI before deploy:

```
python3 tools/build_snapshot.py
```

## Conventions

### JavaScript
- ES2020 vanilla, no transpilation, no imports (single script tag, `defer`)
- No `eval`, no `innerHTML` with unsanitised strings — use `textContent` and
  `createElement`/`append` for all dynamic content
- Functions are named and grouped: adapters, schema normalisation, render, filter/sort, UI
  events — in that order in the file
- Each adapter is a pure `async function fetchDevpost()` returning `Listing[]`; failures
  `throw` so the caller can catch per-source

### HTML
- Semantic elements: `<header>`, `<main>`, `<section>`, `<article>` (each card), `<footer>`
- ARIA roles and labels on the filter controls
- `<meta name="viewport" content="width=device-width, initial-scale=1">`
- No `<table>` for layout

### CSS
- CSS custom properties for the entire colour system defined on `:root`
- Mobile-first: base styles for small screens, `@media (min-width: 640px)` and
  `@media (min-width: 1024px)` for wider layouts
- CSS Grid for the card grid; Flexbox for card internals
- No `!important` except inside a `.theme-override` comment block
- Urgency classes: `.urgency-ended`, `.urgency-critical` (< 24 h), `.urgency-soon` (< 7 d),
  `.urgency-open` (≥ 7 d)

### Hosting
Any static host works. GitHub Pages deployment: push the repo root; set Pages source to
`/ (root)` on `main`. No `_config.yml` needed. No `.nojekyll` needed for this file set.

## Kiro Workflow Depth

This project demonstrates a full spec-driven Kiro workflow across multiple rounds:

| Layer | Artifact | Notes |
|---|---|---|
| **Steering** | `.kiro/steering/product.md`, `.kiro/steering/tech.md` | Loaded automatically by Kiro on every session; govern all agent decisions |
| **Multi-round specs** | `.kiro/specs/bounty-radar/requirements.md`, `design.md`, `tasks.md` | Round 1 established the base; round 2 (this file set) adds verdict engine, agent config, and phase-2 plan |
| **Custom agent** | `.kiro/agents/radar-keeper.json` | Named maintenance agent restricted to fs + shell; runs snapshot refresh, schema validation, task-box audit |
| **Agent hook** | `hooks` entry in `radar-keeper.json` | On every `promptSubmit`, prints the snapshot's `generatedAt` timestamp so staleness is visible at the start of every maintenance session |

The commit history is evidence: steering → requirements → design → tasks → implementation.
The `.kiro/` directory is committed (never gitignored) so judges can inspect the full
agent workflow. Hooks and the custom agent config ship in v1; the demo script shows the
hook firing live.
