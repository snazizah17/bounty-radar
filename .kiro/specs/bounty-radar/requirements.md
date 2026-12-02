# Bounty Radar — Requirements

## Introduction

Bounty Radar is a dependency-free static web application that aggregates active hackathon
and bounty listings from Devpost, Superteam Earn, and make.fun into a single unified feed.
Users are agent builders and hackathon hunters who need fast, honest, deadline-first
triage across all three platforms without switching tabs.

These requirements define the complete behaviour of the v1 application. Each requirement
has a user story and numbered acceptance criteria in WHEN/THEN form. Implementation must
trace every feature back to a requirement here.

---

## Why this wins

| Judging criterion | How Bounty Radar delivers |
|---|---|
| **Potential Impact** | Agent builders and hackathon hunters waste hours tab-switching across three sites weekly; a single honest feed with real deadlines is immediately useful to anyone in the builder ecosystem |
| **Technological Implementation** | Genuine spec-driven Kiro workflow: steering docs → multi-round requirements → design → tasks → code, with a custom maintenance agent (`radar-keeper`) and a `promptSubmit` hook that surfaces snapshot staleness every session; three structurally incompatible APIs unified by one schema and one render path |
| **Design** | The FRANKENSTEIN chimera identity is literal — three mismatched API shapes stitched into one body; Halloween UI reinforces the theme without sacrificing WCAG AA contrast; deadline-first card layout maps to the user's real mental model |
| **Innovation / Idea** | A radar built *by* an AI agent team *for* agent builders; the meta-story (agents building tools for agents) is demonstrable from the commit log and the in-app About section; `verdictFor()` replaces badge guesswork with a single honest verdict computed only from fields the source actually provides |
| **Presentation** | Demo narrative under 3 minutes: open three tabs → show the problem → one URL shows the radar → scroll to a verdict badge → trigger the `radar-keeper` hook live → close on the agent-builds-for-agents punchline |

---

## R1 — Unified Listing Feed

**As an** agent builder or hackathon hunter,  
**I want** to see listings from Devpost, Superteam Earn, and make.fun in a single feed,  
**so that** I never have to open three separate sites to know what is live.

### Acceptance Criteria

1. WHEN the page loads, THEN the app fires fetch requests to all three source APIs concurrently (not sequentially).
2. WHEN all three fetches complete (success or failure), THEN the grid displays a merged, deduplicated list of listings.
3. WHEN a listing appears in the grid, THEN it carries a source badge ("Devpost", "Superteam", or "make.fun") that is visually distinct per source.
4. WHEN two listings from different sources describe the same opportunity (matching title and sponsor), THEN only one card is shown and it carries both source labels.
5. WHEN a source returns an empty result set, THEN the app shows listings from the other sources and does not display an error for the empty source.

---

## R2 — Live Fetch with Snapshot Fallback and Data Timestamp

**As a** user,  
**I want** to see the freshest data available, with a clear indication of when it was fetched,  
**so that** I know whether the information I'm looking at is live or cached.

### Acceptance Criteria

1. WHEN at least one source fetch succeeds, THEN a "Data as of [datetime]" line is visible on the page and reflects the moment the last successful response arrived.
2. WHEN a source fetch fails (network error, CORS block, non-200 response), THEN the app silently falls back to that source's slice of `data/snapshot.js` for that source only.
3. WHEN all three source fetches fail, THEN the app displays all listings from the full bundled snapshot and shows "Data as of [snapshot.asOf] (cached snapshot)" with the snapshot timestamp in a muted colour distinct from the live-data timestamp style.
4. WHEN the snapshot fallback is active for one or more sources, THEN those sources' cards carry a "(snapshot)" label in their source badge.
5. WHEN `data/snapshot.js` is absent or unparseable, THEN the app shows an empty grid with an inline message "No listings available — check your connection" and does not throw an uncaught exception.
6. WHEN the page is refreshed, THEN fresh fetch attempts are made; the app does not serve the previous session's in-memory data.

---

## R3 — Search

**As a** user,  
**I want** to type keywords into a search box and instantly filter the visible listings,  
**so that** I can find relevant bounties without scrolling the entire grid.

### Acceptance Criteria

1. WHEN a user types in the search box, THEN the grid filters in real time (no submit button required, no network round-trip).
2. WHEN the search term matches a listing's title, sponsor, or any tag, THEN that listing remains visible.
3. WHEN the search term matches no listings, THEN the grid shows a "No results for '[term]'" message in place of the cards.
4. WHEN the search box is cleared, THEN all listings that satisfy the active filter state are shown again.
5. WHEN the search is active alongside other filters, THEN both constraints apply simultaneously (AND logic).

---

## R4 — Filters

**As a** user,  
**I want** to filter listings by source, free-entry status, and agent-friendliness,  
**so that** I can narrow the feed to opportunities that match my situation.

### Acceptance Criteria

1. WHEN the user selects a source filter ("Devpost", "Superteam", "make.fun", or "All"), THEN only listings from that source are shown.
2. WHEN the user enables the "Free entry" filter, THEN only listings where `freeEntry === true` are shown; listings where `freeEntry` is `false` or `null` are hidden.
3. WHEN the user enables the "Agent-friendly" filter, THEN only listings where `agentAccess === true` are shown.
4. WHEN a filter is enabled that would produce zero results, THEN the grid shows the "No results" message and the filter control remains in its enabled state (the app does not auto-reset).
5. WHEN multiple filters are active simultaneously, THEN all active constraints apply (AND logic).
6. WHEN a filter control is in an enabled state, THEN it has a visually distinct appearance (not merely a colour change — also a shape or border change) so it is distinguishable by users who cannot rely on colour alone.

---

## R5 — Sorting

**As a** user,  
**I want** to sort the listing feed by deadline (soonest first) or by prize value (highest first),  
**so that** I can prioritise the right opportunities for my situation.

### Acceptance Criteria

1. WHEN the page first loads, THEN the default sort order is "Deadline: soonest first".
2. WHEN the user selects "Prize: highest first", THEN listings are sorted by `prizeUsd` descending; listings with `prizeUsd === null` appear last.
3. WHEN sorted by deadline, THEN listings with `deadline === null` appear after all listings with a parsed deadline, in an indeterminate order among themselves.
4. WHEN sorted by deadline, THEN ended listings (deadline in the past) are sorted to the bottom, below open listings, regardless of their actual deadline timestamp.
5. WHEN the user changes the sort, THEN the grid re-renders immediately without a network request.

---

## R6 — Deadline Countdown with Urgency States

**As a** user,  
**I want** each card to show how much time remains until the deadline, with visual urgency cues,  
**so that** I can immediately spot listings I am about to miss.

### Acceptance Criteria

1. WHEN a listing has a parsed deadline in the future, THEN the card displays a human-readable countdown (e.g. "6 d 4 h", "23 h 11 m", "45 m 02 s").
2. WHEN a listing's deadline is more than 7 days away, THEN the countdown uses the `.urgency-open` style (neutral/low urgency).
3. WHEN a listing's deadline is between 1 and 7 days away (exclusive), THEN the countdown uses the `.urgency-soon` style (moderate urgency, visually amber).
4. WHEN a listing's deadline is less than 24 hours away and not yet passed, THEN the countdown uses the `.urgency-critical` style (high urgency, visually red/orange with pulsing animation).
5. WHEN a listing's deadline has passed, THEN the countdown is replaced by an "ENDED" label using the `.urgency-ended` style, and the card is visually muted (reduced opacity or greyscale badge).
6. WHEN a listing has `deadline === null`, THEN the card shows "Deadline unknown" in the `.urgency-open` style.
7. WHEN the page is open, THEN countdowns update in real time (at least every 30 seconds) without a page reload.

---

## R7 — Card Display

**As a** user,  
**I want** each listing card to show the information I need to decide whether to click through,  
**so that** I can triage opportunities without opening every link.

### Acceptance Criteria

1. WHEN a card is rendered, THEN it shows: title, source badge, prize display, deadline/countdown, sponsor (if available), and a "View listing" link that opens the source URL in a new tab.
2. WHEN `prizeUsd` is not null, THEN the prize is displayed as a formatted dollar amount (e.g. "$10,000").
3. WHEN `prizeUsd` is null and `prizeText` is not null, THEN the raw prize text is displayed verbatim.
4. WHEN both `prizeUsd` and `prizeText` are null, THEN the prize area shows "Prize TBA".
5. WHEN a card has tags, THEN up to 4 tags are shown; additional tags are hidden (not displayed as an overflow indicator that reveals on click — simply truncated).
6. WHEN a card's "View listing" link is activated, THEN the user's current page is not navigated away; the listing opens in a new tab (`target="_blank"` with `rel="noopener noreferrer"`).

---

## R8 — Honest Badges

**As a** user,  
**I want** badge claims (free entry, no KYC, agent-friendly) to be backed by source data,  
**so that** I am never misled into entering a competition under false assumptions.

### Acceptance Criteria

1. WHEN `freeEntry === true`, THEN a "Free entry" badge is shown on the card.
2. WHEN `freeEntry === false` or `freeEntry === null`, THEN no "Free entry" badge is shown.
3. WHEN `noKyc === true`, THEN a "No KYC" badge is shown on the card.
4. WHEN `noKyc === false` or `noKyc === null`, THEN no "No KYC" badge is shown.
5. WHEN `agentAccess === true`, THEN an "Agent-friendly" badge is shown on the card.
6. WHEN `agentAccess === false` or `agentAccess === null`, THEN no "Agent-friendly" badge is shown.
7. WHEN a source API does not return any field that maps to a badge, THEN the corresponding schema field is set to `null` (not `false`, not `true`) and no badge is shown.
8. WHEN the Superteam adapter infers `freeEntry` from `applicantType`, THEN the inference rule is documented in a code comment directly adjacent to the assignment, and the badge is styled with a "~" prefix ("~Free entry") to indicate it is inferred rather than explicit.

---

## R9 — Polished Dark Halloween UI

**As a** user,  
**I want** the interface to have a cohesive dark, Halloween-tinged visual design,  
**so that** the app feels crafted and thematically appropriate for the Kiroween hackathon.

### Acceptance Criteria

1. WHEN the page loads, THEN the background is dark (luminance < 15% of white) and body text meets WCAG AA contrast ratio (≥ 4.5:1 against the background).
2. WHEN accent colours are used (buttons, badges, source labels, urgency states), THEN they are drawn from an amber/orange/deep-purple palette consistent with a Halloween theme.
3. WHEN thematic decorative elements are present (e.g. subtle spider-web pattern, pumpkin icon in the header, ghost emoji in empty states), THEN they are purely decorative, have `aria-hidden="true"`, and do not interfere with content readability.
4. WHEN the page is viewed on a screen narrower than 640 px, THEN the layout is single-column, all text is legible without horizontal scrolling, and touch targets are at least 44 × 44 px.
5. WHEN the page is viewed at 1024 px or wider, THEN the card grid uses at least three columns.
6. WHEN a user prefers reduced motion (`prefers-reduced-motion: reduce`), THEN all CSS animations (including the `.urgency-critical` pulse) are disabled.

---

## R10 — Static Hosting, No Build Step

**As a** developer or judge,  
**I want** to run the app by opening `index.html` directly or pushing to a static host,  
**so that** there is no setup friction and the "no build step" claim is verifiable.

### Acceptance Criteria

1. WHEN `index.html` is opened via `file://` protocol in a modern browser (Chrome, Firefox, Safari, Edge — latest stable), THEN the page renders its shell without JavaScript errors in the console.
2. WHEN the three source APIs are blocked by the browser (e.g. CORS on `file://`), THEN the snapshot fallback activates automatically per R2.
3. WHEN the app is deployed to GitHub Pages by pushing the repo root with no additional configuration, THEN the live URL renders the full application.
4. WHEN a judge examines the repo, THEN there is no `node_modules`, no `package.json`, no `webpack.config`, no `.babelrc`, and no compiled output file — only source files and the data snapshot.
5. WHEN the app is running, THEN it loads zero bytes from any external domain (no CDN fonts, no analytics, no third-party scripts).

---

## R11 — Eligibility Verdict Engine

**As an** agent builder or hackathon hunter,  
**I want** each listing card to display one plain-language verdict about my eligibility,  
**so that** I can triage at a glance without reading fine print across three different sites.

### Acceptance Criteria

1. WHEN a listing is rendered, THEN exactly one verdict badge is shown — the highest-confidence verdict the available data supports, chosen by the priority order in R11.2–R11.6.
2. WHEN `deadline` is not null and the deadline has passed, THEN the verdict is **"Ended"** regardless of any other field values.
3. WHEN `agentAccess === true` (explicitly set by the source adapter), THEN the verdict is **"Agent-friendly"**.
4. WHEN `freeEntry === true` (explicitly set or inferred per R8.8), THEN the verdict is **"Free entry"**.
5. WHEN `deadline` is not null and fewer than 72 hours remain, THEN the verdict is **"Closing soon"**.
6. WHEN none of criteria R11.2–R11.5 apply, THEN the verdict is **"Check terms"** — indicating the data available is insufficient to make a stronger claim.
7. WHEN the verdict is **"Check terms"**, THEN it must never be substituted with a more positive verdict based on assumption, default value, or absent field.
8. WHEN the verdict is computed, THEN it is derived solely from the normalised `Listing` object fields (`deadline`, `agentAccess`, `freeEntry`) and the current time `now` — it makes no network request and reads no DOM state.
9. WHEN `agentAccess` is `null` or `false`, THEN the "Agent-friendly" verdict is not shown, even if the listing title contains the word "agent".
10. WHEN `freeEntry` is `null` or `false`, THEN the "Free entry" verdict is not shown, even if `prizeText` or tags suggest free participation.

---

## R12 — Verdict Explanations

**As an** agent builder or hackathon hunter,  
**I want** to read a plain-language explanation of why a listing received its verdict,  
**so that** I can trust or dispute the verdict without having to read the original source page.

### Acceptance Criteria

1. WHEN a verdict explanation is computed for a listing, THEN it is derived solely from the listing's own normalised fields and the current time — no network requests, no DOM reads.
2. WHEN a listing has `deadline` not null, THEN the explanation includes the ISO 8601 deadline string and the number of days remaining (or that the listing has ended).
3. WHEN `agentAccess` is a truthy string value (`"AGENT"` or `"AGENT_ALLOWED"`), THEN the explanation says "Agent access: the source explicitly marks this listing AGENT / AGENT_ALLOWED."
4. WHEN `agentAccess` is `null` or `false`, THEN the explanation says "Agent access: not published by this source." — never a negative claim.
5. WHEN `freeEntry === true`, THEN the explanation says "Entry fee: source data says entry is free." (or, if inferred from Superteam heuristic, "Entry fee: inferred free entry (applicantType=ANYONE, no applicationLink) — approximate.")
6. WHEN `freeEntry` is `null` or `false`, THEN the explanation says "Entry fee: not published by this source."
7. WHEN `noKyc` is `null` or `false`, THEN the explanation says "KYC: not published by this source."
8. WHEN `prizeUsd` is not null, THEN the explanation says "Prize: $X,XXX published by the source."
9. WHEN `prizeUsd` is null and `prizeText` is not null, THEN the explanation says "Prize: '[raw text]' (could not parse as USD)."
10. WHEN both `prizeUsd` and `prizeText` are null, THEN the explanation says "Prize: not published by this source."
11. WHEN a null field is included in the reasons list, THEN it is ALWAYS phrased as "not published by this source" — never as a negative claim about the listing.
12. WHEN `verdictExplain` is called, THEN `explain.verdict` equals exactly what `verdictFor(listing, now)` returns for the same inputs.

---

## R13 — Listing Detail Panel

**As a** user,  
**I want** to click a "Details" button on any card and see a comprehensive panel with all available facts about that listing,  
**so that** I can make an informed decision without leaving the page.

### Acceptance Criteria

1. WHEN the user activates a card's "Details" button, THEN an accessible modal dialog opens with `role="dialog"`, `aria-modal="true"`, and a descriptive `aria-labelledby`.
2. WHEN the modal is open, THEN pressing Escape closes it and returns focus to the "Details" button that opened it.
3. WHEN the modal is open, THEN clicking outside the modal panel (on the backdrop) closes it.
4. WHEN the modal opens, THEN focus moves to the first focusable element inside the modal.
5. WHEN the modal is open, THEN it shows: title, sponsor, source badge, verdict badge with the full `verdictExplain` reasons list, prize (formatted amount if available, plus raw `prizeText` if different), a live countdown that continues ticking while the modal is open, the deadline date (or text), all tags, submissions count (or "Not published"), and the listing URL as a prominent call-to-action button.
6. WHEN the modal is open, THEN a facts table shows four rows: "Free entry", "KYC policy", "Agent access", and "Region eligibility". Each row shows "Yes", "No", or "Not published by this source — check the listing terms" based on the field value.
7. WHEN `freeEntry === true`, THEN the "Free entry" row shows "Yes". WHEN `freeEntry === false`, THEN it shows "No". WHEN `freeEntry === null`, THEN it shows the not-published wording.
8. WHEN `noKyc === true`, THEN the "KYC policy" row shows "No KYC". WHEN `noKyc === false`, THEN it shows "KYC required". WHEN `noKyc === null`, THEN it shows the not-published wording.
9. WHEN `agentAccess` is `"AGENT"` or `"AGENT_ALLOWED"`, THEN the "Agent access" row shows "Permitted". WHEN `agentAccess` is `"HUMAN_ONLY"`, THEN it shows "Humans only". WHEN `agentAccess` is `null`, THEN it shows the not-published wording.
10. WHEN the "Region eligibility" row is rendered, THEN it ALWAYS shows the not-published wording, because no current source publishes per-listing region data. The cell must never be inferred or invented.
11. WHEN the detail panel opens for a Devpost listing, THEN the app lazily attempts `GET https://devpost.com/api/hackathons/{numeric-id}`. If and only if the JSON response contains `invite_only === true`, an "Invite-only" warning is shown and the displayed verdict overrides to "Check terms" with an explanatory reason. ANY fetch or parse failure is silently ignored — the panel remains fully functional from local listing data alone.
12. WHEN the modal is open, THEN the countdown inside it updates at least every second (1 000 ms interval) so the user sees seconds tick.
13. WHEN the modal is closed, THEN the per-second interval is cleared.

---

## R14 — Extended Filters and Results Count

**As a** user,  
**I want** additional filter controls and a clear count of visible results,  
**so that** I can narrow the feed more precisely and immediately see the effect of my choices.

### Acceptance Criteria

1. WHEN the controls bar is rendered, THEN it includes: a "No KYC" toggle, a minimum-prize dropdown, a deadline-window dropdown, and an "Indonesia eligible (where stated)" toggle.
2. WHEN the "No KYC" toggle is active, THEN only listings with `noKyc === true` are shown; `null` and `false` are hidden.
3. WHEN the minimum-prize dropdown is set to "$100+", "$1,000+", or "$10,000+", THEN only listings with `prizeUsd` ≥ the threshold are shown; listings with `prizeUsd === null` are hidden when any threshold is active.
4. WHEN the deadline-window dropdown is set to "Next 48 hours", "Next 7 days", or "Next 30 days", THEN only listings with a parsed `deadline` within the specified window (not ended, deadline > now) are shown.
5. WHEN the "Indonesia eligible (where stated)" toggle is active AND the resulting filtered grid is empty, THEN the empty-state message reads: "No source currently publishes per-listing region eligibility. The radar shows nothing here rather than guess — check the listing terms directly." This message must not be shown for any other empty-state trigger.
6. WHEN any filter toggle or dropdown is changed, THEN a "Showing X of Y listings" line above the grid updates immediately to reflect the current filtered count.
7. WHEN a "Clear filters" button is activated, THEN all filter controls reset to their default state (All sources, no toggles active, Any prize, Any time, search box cleared) and `render()` is called.
8. WHEN the Indonesia toggle is active but `idEligible` is `null` on every listing (because no adapter sets it), THEN the grid is empty and shows the R14.5 message.
9. WHEN any threshold or window filter would produce zero results for reasons other than the Indonesia toggle, THEN the standard "No listings match the active filters" empty-state message is shown.

---

## R15 — Urgency Closing Pill

**As a** user,  
**I want** cards that are about to close to show a prominent "Closing <48h" or "Closing <24h" pill,  
**so that** I can spot time-sensitive opportunities at a glance without reading the countdown.

### Acceptance Criteria

1. WHEN a listing's deadline is in the future and fewer than 48 hours remain, THEN the card shows a "Closing <48h" pill using the `urgency-soon` colour.
2. WHEN a listing's deadline is in the future and fewer than 24 hours remain, THEN the card shows a "Closing <24h" pill using the `urgency-critical` colour (overriding the 48h pill).
3. WHEN a listing's deadline has passed or is null, THEN no closing pill is shown.
4. WHEN `updateCountdowns()` runs, THEN closing pills are recomputed for all cards on the page; a card that was ≥48h may gain a pill, and a card that was <48h may update from "Closing <48h" to "Closing <24h".
5. WHEN the closing pill transitions from "Closing <48h" to "Closing <24h", THEN it does so without a full grid re-render.

---

## R16 — Visual Polish: Frankenstein Stitching Motif, Motion, and Responsive

**As a** user,  
**I want** the interface to feel crafted, thematically coherent, and visually polished,  
**so that** the app is a pleasure to use and the FRANKENSTEIN identity reads clearly.

### Acceptance Criteria

1. WHEN cards render into the grid, THEN each card fades in and slides up with a subtle entrance animation, staggered by index (0 ms, 60 ms, 120 ms… up to a cap of ~600 ms) so the grid appears to populate progressively rather than all at once.
2. WHEN the user hovers over a card, THEN the card lifts with a `translateY(-4px)` transform and a soft outer glow, giving a tactile "pick-up" feel.
3. WHEN the detail modal opens, THEN it enters with a fade-in and slight scale-up animation.
4. WHEN badge chips (source, verdict, honesty) render on a card or in the detail panel, THEN they use a "stitched patch" visual treatment: a dashed or double border and a slight inner shadow that suggests a fabric patch sewn onto the card surface.
5. WHEN section and card dividers are rendered, THEN they use the existing dashed-border "stitch" motif consistently — no plain solid separators inside card or modal content.
6. WHEN the grid is viewed on a screen narrower than 480 px, THEN the layout is single-column, all text is legible without horizontal scrolling, and every interactive element (buttons, toggles, links) has a minimum tap target of 44 × 44 px.
7. WHEN the grid is viewed between 480 px and 1023 px, THEN the grid uses a 2-column layout.
8. WHEN ALL animation rules apply, THEN they are gated by `@media (prefers-reduced-motion: reduce)` — the stagger, hover lift, and modal entrance all disable, leaving layout and colour unchanged.
9. WHEN the skeleton loading state is shown, THEN it uses the same entrance-animation slot so skeleton→real-card transition is smooth rather than a jarring replacement.
10. WHEN the detail modal is styled, THEN it uses the "lab specimen plate" aesthetic: a narrow, slightly inset card within the overlay, labelled sections separated by dashed rules, field labels in monospace and values in body font.
