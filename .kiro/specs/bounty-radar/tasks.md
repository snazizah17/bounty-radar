# Bounty Radar — Implementation Tasks

Tasks are grouped by layer. Each task references the requirements it satisfies. Complete
tasks in order within each group; groups 1–3 are strictly sequential (later groups depend
on the data layer). Groups 4–7 can proceed in parallel once group 3 is done.

---

## Group 1 — Project Hygiene

- [x] **Task 1.1 — README**
  Create `README.md` at the repo root. Include: project name and one-line description,
  Kiroween 2026 / FRANKENSTEIN category badge, live demo URL placeholder, "How to run"
  (open `index.html` in a browser — that's it), "How to regenerate snapshot"
  (`python3 tools/build_snapshot.py`), data sources table (name, URL, notes on API shape),
  honest-badges policy statement, **"Built by agents, for agents" section** (Bounty Radar
  was designed and built by an AI agent team working inside Kiro — steering docs, multi-round
  spec refinement, a custom `radar-keeper` maintenance agent, and a `promptSubmit` hook;
  the `.kiro/` directory in this repo is the evidence), licence line.
  *References: product vision, R10, product.md "Built by agents" section*

- [x] **Task 1.2 — LICENSE**
  Create `LICENSE` at the repo root with MIT licence text, year 2026, copyright holder
  "Bounty Radar contributors".
  *References: project hygiene*

- [x] **Task 1.3 — .gitignore**
  Create `.gitignore`. Include: `__pycache__/`, `*.pyc`, `.DS_Store`, `Thumbs.db`.
  Explicitly do **not** include `.kiro` — the spec files and hooks are part of the
  submission and must be committed.
  *References: R10.4*

---

## Group 2 — Data Layer

- [x] **Task 2.1 — Unified schema constants**
  In `app.js`, define the schema as a JSDoc `@typedef` comment block at the top of the
  file. This serves as the single source of truth for field names and types referenced
  throughout the adapters and render functions.
  *References: tech.md unified schema*

- [x] **Task 2.2 — Devpost adapter**
  Implement `async function fetchDevpost()` in `app.js`.
  - Fetch `https://devpost.com/api/hackathons?page=1&per_page=24&order_by=deadline&sort_direction=asc`
  - Iterate `response.hackathons[]`
  - Apply prize-amount HTML-stripping and dollar-amount parsing
  - Apply submission-period-dates end-date regex parsing
  - Return `Listing[]`; throw on network error or non-200
  *References: R1, R2, design.md Adapter A*

- [x] **Task 2.3 — Superteam adapter**
  Implement `async function fetchSuperteam()` in `app.js`.
  - Fetch `https://superteam.fun/api/listings?type=hackathon&limit=20&skip=0`
  - Handle both `response.bounties` and `response.listings` root keys
  - Apply stablecoin detection for `prizeUsd`
  - Apply `agentAccess` inference from `skills[]`
  - Apply `freeEntry` heuristic with mandatory verbatim code comment (R8.8)
  - Return `Listing[]`; throw on network error or non-200
  *References: R1, R2, R8.8, design.md Adapter B*

- [x] **Task 2.4 — make.fun adapter**
  Implement `async function fetchMakeFun()` in `app.js`.
  - Fetch `https://make.fun/api/competitions?limit=20` (first page only in v1)
  - Apply `entryFeeUsd` → `freeEntry` mapping
  - Apply `prizePool === 0` → `prizeUsd: null, prizeText: "TBA"` rule
  - Prepend `status` to `tags[]`
  - Validate and fix relative URLs
  - Return `Listing[]`; throw on network error or non-200
  *References: R1, R2, design.md Adapter C*

- [x] **Task 2.5 — Snapshot fallback integration**
  Implement `loadAllSources()` in `app.js`.
  - Use `Promise.allSettled` to run all three adapters concurrently
  - For each rejected adapter, fall back to the matching source slice of
    `window.BOUNTY_RADAR_SNAPSHOT.listings` (filter by `source` field)
  - Track which sources are on snapshot in `_state.snapshotSources`
  - If `window.BOUNTY_RADAR_SNAPSHOT` is absent, treat fallback slice as `[]`
  - Merge results, deduplicate on `id`, assign to `_state.listings`
  - Update `_state.dataAsOf`
  *References: R2.1–R2.6*

- [x] **Task 2.6 — `data/snapshot.py` generator**
  Implement `tools/build_snapshot.py` using only Python 3 stdlib.
  - Paginate all three APIs fully (Devpost pages 1–5; Superteam skip loop; make.fun cursor loop)
  - Apply the same field mappings as the JS adapters (duplicated Python logic)
  - Write `data/snapshot.json` (pretty JSON, 2-space indent)
  - Write `data/snapshot.js` (`window.BOUNTY_RADAR_SNAPSHOT = {...};`)
  - Print summary line to stdout
  *References: R2.2, R2.3, R10, design.md snapshot section*

- [ ] **Task 2.7 — Commit initial snapshot**
  Run `python3 tools/build_snapshot.py`. Commit the resulting `data/snapshot.json` and
  `data/snapshot.js`. Verify the files are non-empty and parseable.
  *References: R2.2, R2.3*

---

## Group 3 — HTML Shell and CSS Foundation

- [x] **Task 3.1 — `index.html` skeleton**
  Create `index.html` with:
  - `<!DOCTYPE html>`, `lang="en"`, `charset`, viewport meta
  - `<link rel="stylesheet" href="styles.css">`
  - `<script src="app.js" defer></script>`
  - Semantic structure: `<header>`, `<section id="controls">`, `<main id="grid">`, `<footer>`
  - Hardcoded text content for header (title, tagline, decorative element with `aria-hidden`)
  - Filter bar elements with correct `id`, `role`, and `aria-label` attributes (see design.md)
  - `<p id="data-timestamp">Fetching…</p>` in header
  - Footer static text
  - No inline scripts or styles
  *References: R9, R10, design.md component breakdown*

- [x] **Task 3.2 — CSS custom properties and reset**
  In `styles.css`, define on `:root`:
  - Colour tokens: `--bg`, `--surface`, `--surface-raised`, `--text`, `--text-muted`,
    `--accent` (amber), `--accent-alt` (deep purple), `--danger` (red-orange),
    `--source-devpost`, `--source-superteam`, `--source-makefun`
  - Urgency tokens: `--urgency-open`, `--urgency-soon`, `--urgency-critical`, `--urgency-ended`
  - Spacing scale: `--space-xs` through `--space-xl`
  - Border radius, font stack (system-ui only)
  - Minimal box-model reset (`*, *::before, *::after { box-sizing: border-box }`)
  *References: R9, tech.md CSS conventions*

- [x] **Task 3.3 — Layout CSS (mobile-first)**
  In `styles.css`, implement:
  - `body`: dark background, body text colour, font
  - `header`: title size, tagline, timestamp style
  - `#controls`: flex-wrap row, gap, filter control base styles, switch button active state
    (must differ from inactive by both colour and border/outline, not colour alone — R4.6)
  - `#grid`: CSS Grid, single column base, 2-col at 640 px, 3-col at 1024 px
  - `footer`: muted text, centred
  - `@media (prefers-reduced-motion: reduce)` block at the end — disable all animations
  *References: R9.1–R9.6, R4.6, tech.md CSS conventions*

---

## Group 4 — Card Rendering

- [x] **Task 4.1 — `renderCard(listing)` function**
  Implement in `app.js`. Build the card DOM using `createElement`/`append` only (no
  `innerHTML`). Include all elements from the card anatomy in design.md: badge row, title,
  sponsor, prize+countdown row, tags (max 4), CTA link. Assign urgency class and
  `data-deadline` epoch attribute. Assign source-specific class to source badge.
  *References: R7, R8, design.md card anatomy*

- [x] **Task 4.2 — Prize display logic**
  Implement `formatPrize(listing)` returning a display string. Branch on `prizeUsd !== null`
  → `"$" + prizeUsd.toLocaleString()`; then `prizeText !== null` → raw text; else `"Prize TBA"`.
  *References: R7.2–R7.4*

- [x] **Task 4.3 — Badge rendering**
  Implement `renderBadges(listing)` returning a `<span>` container. For each of
  `freeEntry`, `noKyc`, `agentAccess`: render badge only when value is exactly `true`.
  For `freeEntry` from Superteam (detected by source + the inferred flag), prefix with "~".
  Never render a badge for `false` or `null`.
  *References: R8.1–R8.8*

- [x] **Task 4.4 — Skeleton and empty states**
  Implement `renderSkeleton()` (6 placeholder cards) and `renderEmpty(message)` (ghost
  emoji + message string). Call `renderSkeleton()` before first data arrives.
  *References: R3.3, R4.4, design.md empty state*

- [x] **Task 4.5 — Card CSS**
  In `styles.css`, implement `.card` base styles, `.card--skeleton` shimmer animation,
  source badge colour variants (`.badge--devpost`, `.badge--superteam`, `.badge--makefun`),
  badge pill styles for free/agent/nokyc, CTA button/link style, tag chip style.
  Add `.urgency-critical` pulse keyframe animation (suppressed by reduced-motion media query).
  *References: R6.4, R9, design.md*

- [x] **Task 4.6 — `verdictFor(listing, now)` pure function**
  Implement `verdictFor` in `app.js` exactly as specified in design.md verdict engine
  section. Five-branch priority order: Ended → Agent-friendly → Free entry → Closing soon
  → Check terms. Function must be self-contained with no DOM or network dependencies so it
  is manually unit-testable by passing a fixed `now` Date.
  *References: R11, design.md verdict engine*

- [x] **Task 4.7 — Verdict badge in card render**
  In `renderCard()`, call `verdictFor(listing, new Date())` and render the result as a
  `<span class="verdict verdict--{slug}">` element in the badge row (slug = kebab-case of
  the verdict string, e.g. `verdict--agent-friendly`). Style each verdict variant in
  `styles.css` with a distinct but palette-consistent colour. The verdict badge replaces the
  existing multi-badge cluster — it appears alongside the source badge, not instead of the
  honesty badges (freeEntry/noKyc/agentAccess) which remain in the DOM for transparency.
  *References: R11.1, R11.6, R11.7, design.md card anatomy*

- [x] **Task 4.8 — Verdict recompute on countdown tick**
  In `updateCountdowns()`, after updating the countdown text, call `verdictFor` again for
  each card and update the verdict badge text and class. A listing may cross the 72 h or
  0 h threshold while the page is open.
  *References: R11.2, R11.5, design.md verdict engine correctness*

---

## Group 5 — Countdown Ticker

- [x] **Task 5.1 — `getUrgency()` and `formatCountdown()` functions**
  Implement both functions exactly as specified in design.md countdown section.
  `getUrgency` returns one of: `"ended"`, `"critical"`, `"soon"`, `"open"`, `"unknown"`.
  `formatCountdown` returns `"ENDED"`, `"N d N h"`, `"N h N m"`, or `"N m N s"`.
  *References: R6.1–R6.6*

- [x] **Task 5.2 — `updateCountdowns()` ticker**
  Implement `updateCountdowns()` that queries all `[data-deadline]` elements, recomputes
  urgency and formatted text, updates `textContent` and the card's urgency class without
  re-rendering the full grid. Register with `setInterval(updateCountdowns, 30000)`.
  Also call `updateCountdowns()` immediately after first render.
  *References: R6.7, design.md countdown logic*

---

## Group 6 — Filters, Search, and Sort

- [x] **Task 6.1 — Filter and sort state management**
  Wire all five controls in `#controls` to mutate `_state` and call `render()`.
  Search input: debounce 150 ms. Source select, sort select: immediate on `change`.
  Toggle buttons: toggle `_state.freeEntry` / `_state.agentOnly`, update `aria-checked`.
  *References: R3, R4, R5*

- [x] **Task 6.2 — `applyFilters(listings, state)` function**
  Pure function. Apply in order: source filter, freeEntry toggle, agentOnly toggle, search
  query (title + sponsor + tags, case-insensitive). Return filtered array.
  *References: R3.2, R3.5, R4.1–R4.5*

- [x] **Task 6.3 — `applySort(listings, state)` function**
  Pure function. Sort by `state.sort`:
  - `"deadline"`: ended listings last, then by `deadline` ascending, nulls after non-nulls
  - `"prize"`: by `prizeUsd` descending, nulls last
  Return sorted array (do not mutate input).
  *References: R5.1–R5.4*

- [x] **Task 6.4 — `render()` orchestrator**
  Implement the top-level `render()` function that calls `applyFilters`, then `applySort`,
  then clears `#grid` and calls `renderCard()` for each result (or `renderEmpty()` if
  `filtered.length === 0`). Update `#data-timestamp` text. This is the only function
  allowed to mutate the DOM of `#grid`.
  *References: R3, R4, R5, R2.1*

---

## Group 7 — Polish and Verification

- [x] **Task 7.1 — Halloween theme details**
  Add to `styles.css`: subtle spider-web SVG as a CSS `background-image` on `header` or
  `body` (data URI, `aria-hidden` not applicable to background images — no ARIA needed).
  Add to `index.html`: 🎃 pumpkin emoji or inline SVG in `<header>` with `aria-hidden="true"`.
  Verify all body text meets WCAG AA contrast (≥ 4.5:1) using browser DevTools accessibility
  panel or manual calculation.
  *References: R9.2–R9.3*

- [x] **Task 7.2 — Data timestamp and snapshot indicator CSS**
  Style `#data-timestamp`: normal state uses `--text-muted`; snapshot state adds a
  `.timestamp--snapshot` class with a visually distinct muted colour (e.g. warm grey vs
  cool grey). The "(cached snapshot)" suffix text is wrapped in `<span class="snapshot-label">`.
  *References: R2.1, R2.3, R2.4*

- [ ] **Task 7.3 — Manual test run: live data**
  With network available, open `index.html` via a local HTTP server (`python3 -m http.server`).
  Confirm: cards from all three sources render, data timestamp shows today's date, no
  console errors, all three source badges visible in the grid.
  *References: R1, R2.1, design.md test scenario 1*

- [ ] **Task 7.4 — Manual test run: full snapshot fallback**
  Block all three API domains in DevTools → Network → Request Blocking. Reload. Confirm:
  snapshot data renders, timestamp shows "(cached snapshot)", no uncaught exceptions.
  *References: R2.3, design.md test scenario 2*

- [ ] **Task 7.5 — Badge honesty audit**
  Inspect DOM of 10 random cards. For every badge rendered, open the linked source listing
  page and manually verify the claim. Document pass/fail in a checklist comment committed
  to `README.md` or a `VERIFICATION.md` file.
  *References: R8, product success criteria*

- [ ] **Task 7.6 — Mobile layout check**
  Open DevTools device emulation at 375 px width. Confirm: single-column layout, no
  horizontal scroll, all text legible, CTA buttons have touch targets ≥ 44 px.
  *References: R9.4*

- [ ] **Task 7.7 — Reduced motion check**
  In DevTools Rendering panel, enable "Emulate CSS media feature prefers-reduced-motion".
  Confirm the `.urgency-critical` pulse animation is absent.
  *References: R9.6*

- [ ] **Task 7.8 — No external requests audit**
  DevTools Network tab, reload page, filter to requests not matching `localhost`,
  `devpost.com`, `superteam.fun`, `make.fun`. Confirm zero external requests.
  *References: R10.5*

- [ ] **Task 7.9 — Static deploy to GitHub Pages**
  Push repo to GitHub. Enable GitHub Pages with source set to `/ (root)` on `main`.
  Confirm the live URL renders the application. Update README demo URL placeholder.
  *References: R10.3, product success criteria*

- [ ] **Task 7.10 — Final commit and submission**
  Ensure all spec files, source files, snapshot data, README, LICENSE, and
  `.gitignore` are committed. Write a final commit message referencing the Kiroween
  2026 submission. Paste the live URL and GitHub repo URL into the Devpost submission form.
  *References: product success criteria, R10.4*

- [x] **Task 7.11 — In-app About section**
  Add a small `<section id="about">` between `#grid` and `<footer>` in `index.html`.
  Content: "Built by agents, for agents — Bounty Radar was designed and built by an AI
  agent team (Kiro) for the agent-builder community. Steering docs, multi-round specs, a
  custom maintenance agent, and live hooks are in `.kiro/` in the repo." Include the GitHub
  repo link. Style with `--text-muted` to keep it subordinate to the feed.
  *References: product.md "Built by agents" section, Presentation judging criterion*

---

## Group 8 — Kiro Workflow Evidence

- [ ] **Task 8.1 — Commit `.kiro/agents/radar-keeper.json`**
  Verify the file exists, is valid JSON, and the `hooks` entry references a real shell
  command. Commit it. Confirm `.gitignore` does not exclude `.kiro/`.
  *References: tech.md Kiro workflow depth, Technological Implementation criterion*

- [ ] **Task 8.2 — Verify hook fires**
  Open a new Kiro session with the `radar-keeper` agent. Confirm the `promptSubmit` hook
  runs the grep command and prints the `generatedAt` timestamp before the first response.
  Screenshot or copy the terminal output.
  *References: design.md Kiro workflow section, Presentation criterion*

- [ ] **Task 8.3 — Capture hook evidence for demo**
  Record or screenshot the hook output from Task 8.2. Include it in the demo video at the
  "hook firing" beat (see Phase 2, Task P2.2 demo script). Save the screenshot to
  `docs/hook-evidence.png` and reference it in `README.md`.
  *References: Presentation criterion, design.md demo evidence note*

- [ ] **Task 8.4 — Confirm spec-driven commit order**
  Run `git log --oneline` and verify the commit history shows the progression: steering →
  requirements → design → tasks → implementation. If any commits are out of order due to
  amends, document the actual order in `VERIFICATION.md`.
  *References: product success criteria "Genuine spec-driven evidence", Technological
  Implementation criterion*

---

## Phase 2 (post-v1)

These tasks are out of scope for the initial submission build but are planned for
completion before or during the judging window. Each feeds a specific judging criterion.

---

## Group 9 — Phase 2 Polish (R12–R16)

- [x] **Task 9.1 — Verdict explanations (R12)**
  Implemented `verdictExplain(listing, now)` pure function in `app.js`. Returns
  `{ verdict, reasons: string[] }` where `verdict` equals `verdictFor(listing, now)`.
  Reasons built only from listing fields; null fields phrased as "not published by this
  source", never as a negative claim.

- [x] **Task 9.2 — Detail panel modal (R13)**
  `openDetailPanel(listing, triggerEl)` builds an accessible `role="dialog"` modal.
  Esc closes; focus returns to trigger button. Contents: title, sponsor, source badge,
  verdict + full reasons list, live countdown (ticks per second while open), deadline text,
  facts table (Free entry / KYC / Agent access / Region eligibility — each Yes/No/not-
  published), prize formatted + raw, tags, submissions count, CTA link. Keyboard trap
  keeps Tab inside the dialog. Lazy Devpost enrichment: on open, fires
  `GET /api/hackathons/{id}`; if `invite_only === true`, shows warning and overrides
  verdict badge to "Check terms"; any error silently ignored.

- [x] **Task 9.3 — Urgency pills (R15)**
  Rendered in `renderCard()` badge row: "Closing <48h" pill when deadline 24–48h away;
  "Closing <24h" pill with critical styling when < 24h. No pill at/after deadline.
  `updateCountdowns()` adds, updates, and removes pills as thresholds are crossed.

- [x] **Task 9.4 — Extended filters (R14)**
  Added to `#controls` and wired through `_state` + `applyFilters`:
  - "No KYC" toggle (`noKycOnly`, `noKyc === true` only)
  - Min-prize select (Any / $100+ / $1,000+ / $10,000+; hides listings with null or
    sub-threshold prizeUsd)
  - Deadline-window select (Any / Next 48h / Next 7d / Next 30d; ended listings never match)
  - Indonesia toggle (`idEligibleOnly`; `idEligible` field left null in all adapters)
  - "Clear filters" button resets every control and state field
  - "Showing X of Y listings" count in render()
  - Indonesia empty state explains data policy rather than showing guessed data.

- [x] **Task 9.5 — Visual polish (R16)**
  Frankenstein/lab theme extended:
  - Urgency pills with flash animation (critical) and stitch-border style
  - Card fade+slide stagger on render via `card--entering` class + `--card-index` CSS var
  - Detail dialog styled as lab specimen plate with dashed-border corner stitches
  - `.card-details-btn` matching the dashed-border stitch motif
  - All new animations disabled under `prefers-reduced-motion`
  - New controls meet 44px minimum tap target
  - No external assets, no webfonts, no new colour tokens outside existing palette

- [ ] **Task P2.1 — GitHub push and Pages deployment**
  Push the repo to GitHub. Enable GitHub Pages with source `/ (root)` on `main`. Confirm
  the live URL renders the full application. Update the README demo URL placeholder with
  the real URL.
  *Criterion: Potential Impact — a real live URL judges can click*

- [ ] **Task P2.2 — Demo video (≤ 3 minutes)**
  Record a demo video following this script:
  1. **(0:00–0:10) The problem:** Show three browser tabs open — Devpost, Superteam, make.fun.
     "Every week, builders check these three separately. Deadlines slip."
  2. **(0:10–0:30) Radar sweep reveal:** Open the Bounty Radar URL. Show the grid populating
     from all three sources in one sweep. Point out the "Data as of" timestamp.
  3. **(0:30–0:50) Verdict badges:** Hover over or point to two or three cards showing
     different verdicts ("Agent-friendly", "Closing soon", "Check terms"). Explain the
     honest-data rule — "Check terms" is what you get when the data doesn't support a bolder claim.
  4. **(0:50–1:05) Hook firing:** Open a Kiro terminal, start the `radar-keeper` agent.
     Show the `promptSubmit` hook printing the snapshot `generatedAt` timestamp before the
     first response. "The agent tells itself how fresh the data is before it starts."
  5. **(1:05–1:20) Closing line:** "This radar was designed and built by AI agents, for AI
     agents — using Kiro's spec-driven workflow. The `.kiro/` folder in the repo is the
     receipts."
  Upload to YouTube (unlisted) or attach to the Devpost submission.
  *Criterion: Presentation — clear narrative arc, under 3 minutes*

- [x] **Task P2.3 — DoraHacks adapter**
  Add `async function fetchDoraHacks()` following the same adapter pattern. DoraHacks
  public API: `https://dorahacks.io/api/hackathon/list?limit=20`. Map fields to unified
  schema; `source: "dorahacks"`. Add source badge colour token to CSS. Add to
  `loadAllSources()` and snapshot generator.
  *Criterion: Potential Impact — broader coverage; Technological Implementation — fourth incompatible API shape*

- [x] **Task P2.4 — Gitcoin adapter**
  Add `async function fetchGitcoin()` for Gitcoin Grants rounds. API:
  `https://grants-stack-indexer-v2.gitcoin.co/graphql` (GraphQL). Requires a POST with
  a query body — meaningfully different from the three REST adapters. `source: "gitcoin"`.
  *Note (2026-11-21): indexer host was unreachable from the build sandbox. Adapter
  implemented and failure-tested; snapshot slice is intentionally 0 — no data fabricated.
  Re-run `python3 tools/build_snapshot.py` when the host is reachable.*
  *Criterion: Technological Implementation — GraphQL as a fifth incompatible shape*

- [x] **Task P2.5 — MCP server exposing bounty search**
  Create `tools/mcp_server.py`: a minimal MCP-compatible server (stdio transport, Python
  stdlib) that exposes one tool `search_bounties(query, source, agentOnly)` backed by
  `data/snapshot.json`. Other agents can call this to get structured bounty data without
  scraping the UI.
  *Criterion: Innovation — the radar becomes a tool other agents can use; demonstrates the
  agent-for-agents story at a protocol level*

- [x] **Task P2.6 — Per-listing detail enrichment**
  For Devpost listings, fetch the individual hackathon page (`/api/hackathons/{id}`) on
  card expand (lazy, not on page load) to retrieve `invite_only` and additional prize
  breakdown. Use the data to refine the verdict if `invite_only === true` (override to
  "Check terms" even if `agentAccess` was true).
  *Criterion: Technological Implementation — deeper API integration; Potential Impact —
  more accurate verdicts*

- [ ] **Task P2.7 — Social Blitz post**
  Draft and publish a post on X/Farcaster: "Built a bounty radar for agent builders in one
  Kiro session — three incompatible APIs, one honest feed. Live: [URL] | Repo: [URL]
  #Kiroween #FRANKENSTEIN". Attach a screenshot of the grid showing all three source badges.
  *Criterion: Presentation — public discoverability*

- [ ] **Task P2.8 — Submission blog post draft**
  Draft a 400–600 word blog post covering: the three-tab problem, the FRANKENSTEIN chimera
  architecture, the honest-verdict design decision, and the Kiro agent-driven build process.
  Publish to Dev.to or Mirror and link from the Devpost submission.
  *Criterion: Presentation — written narrative for judges who prefer reading over video*