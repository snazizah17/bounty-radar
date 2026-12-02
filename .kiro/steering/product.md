# Bounty Radar — Product Steering

## Vision

Agent builders and bounty hunters currently check Devpost, Superteam Earn, and make.fun
separately, often missing deadlines because one tab slips. Bounty Radar is a single,
always-current page that surfaces every active bounty and hackathon from all three sources in
one unified feed — sorted by deadline, filterable by what actually matters, and honest about
every badge it shows.

The name is literal: a radar sweep of the bounty landscape, updated on demand, with nothing
hidden and nothing invented.

## Target Users

**Primary — Agent builders:** developers building autonomous AI agents who want grant money,
prize purses, or ecosystem grants from Superteam, Devpost sponsors, and make.fun. They care
especially about whether a listing is agent-friendly and what the real prize pool is.

**Secondary — Hackathon hunters:** generalist builders who participate in multiple hackathons
simultaneously and need a quick triage view: what is live right now, what ends in 24 hours,
what pays the most.

Both users are technical, comfortable in a browser, and deeply allergic to dark patterns
(fake "free entry" badges, inflated prize totals, missing deadlines).

## The Problem

| Pain | Detail |
|---|---|
| Tab fragmentation | Three separate sites with incompatible UI, different timezone handling, and no cross-source search |
| Deadline ambiguity | Devpost shows "Submission period" prose; Superteam shows ISO dates; make.fun shows countdown timers — none are comparable at a glance |
| Badge inflation | Aggregators often invent "free entry" or "no KYC" markers; the original source page may say the opposite |
| Stale data | Bookmarked lists go dead; there is no single URL to share that stays fresh |

## Key Principles

### 1. Honesty over completeness
A badge (free entry, no KYC, agent-friendly) is **never shown** unless the source API
response field directly supports it. If the data is absent, ambiguous, or missing, the badge
is omitted — not assumed. This applies to prize amounts too: if Devpost returns an HTML-
wrapped string we cannot parse, we display the raw text, never an invented number.

### 2. Deadline-first UX
Every card leads with its deadline, colour-coded by urgency. Sorting defaults to "deadline
soonest". An ended listing is marked **ENDED** and pushed to the bottom — it is never
silently hidden, because hunters may still want to track it or submit retroactively if the
window reopened.

### 3. Works as a plain static site
No server, no build step, no CDN dependency. The app is a single directory of three files
(`index.html`, `styles.css`, `app.js`) that opens correctly from `file://` and deploys to
any static host (GitHub Pages, Netlify, S3) by dropping the folder. Data comes from live
API calls or a pre-built snapshot; the page itself never requires a backend.

### 4. Respect the user's time
The filter bar and search box apply instantly with no round-trip. The page loads a usable
skeleton within one paint cycle; data fetches happen in the background and update the grid
without a full reload.

### 5. Hackathon authenticity
This entry is built spec-first inside Kiro: requirements before design, design before code,
tasks tracked to completion. The commit history and spec files are part of the submission.
No feature is shipped that does not trace back to a numbered requirement.

## Built by agents, for agents

Bounty Radar is not just a tool for agent builders — it is designed and built by an AI
agent team, working inside Kiro, using steering docs, multi-round spec refinement, a
custom maintenance agent (`radar-keeper`), and agent hooks. Every spec file, every task
checkbox, and every commit in this repo is the output of that agent-driven workflow.

This story belongs in the README ("Built with Kiro AI agents") and in an in-app About
section so judges and users can see the meta-layer: a radar for agents, built by agents.
Tasks 1.1 and 7.11 cover these two surfaces respectively.

## Success Criteria (Kiroween 2026 Hackathon)

| Criterion | Definition of done |
|---|---|
| **Working app URL** | A publicly accessible static URL returns the page and renders at least one real listing from one live source |
| **All three sources integrated** | Cards from Devpost, Superteam Earn, and make.fun appear in the same feed simultaneously |
| **Polished dark Halloween UI** | Dark background, amber/orange accent palette, subtle thematic details — recognisably Halloween without sacrificing readability (WCAG AA contrast on all body text) |
| **Genuine spec-driven evidence** | `.kiro/specs/bounty-radar/` contains requirements, design, and tasks; commit log shows requirements → design → tasks → implementation order |
| **Honest badges** | Manual review of rendered cards shows no badge that lacks a source-data backing field |
| **Deadline countdown accuracy** | Spot-check three cards against their source pages; countdown values match within ±60 seconds |
| **FRANKENSTEIN category fit** | The chimera is demonstrable: three structurally incompatible API shapes (HTML-wrapped text, token-denominated rewards, cursor-paginated status objects) unified by one schema and one render path |
