# 🕷 Bounty Radar

**One sweep. Every bounty. No tabs.**

[![Kiroween 2026](https://img.shields.io/badge/Kiroween_2026-FRANKENSTEIN-orange?style=flat-square)](https://kiroween.devpost.com/)
[![MIT License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

A single, always-current page that surfaces every active bounty and hackathon from
**Devpost**, **Superteam Earn**, and **make.fun** in one unified feed — sorted by deadline,
filterable by what actually matters, and honest about every badge it shows.

🔗 **Live demo:** _[URL will be added after GitHub Pages deploy — see Task P2.1]_  
📂 **Repo:** https://github.com/[your-handle]/bounty-radar _(update before submission)_

---

## How to run

```
# Option 1 — open directly (snapshot data loads automatically)
open index.html

# Option 2 — local server (enables live API fetch attempts)
python3 -m http.server 8080
# then visit http://localhost:8080
```

That's it. No `npm install`. No build step. No config.

---

## MCP server

`tools/mcp_server.py` is a minimal [Model Context Protocol](https://modelcontextprotocol.io/) server (stdio transport, Python 3 stdlib only). It lets any MCP-compatible agent — Claude Desktop, Kiro, or a custom agent — query Bounty Radar listings without scraping the UI.

**Run it:**

```bash
python3 tools/mcp_server.py
# Optional: override snapshot path
python3 tools/mcp_server.py path/to/snapshot.json
```

**Tools exposed:**

| Tool | Parameters | Description |
|---|---|---|
| `search_bounties` | `query` (string, opt), `source` (string, opt), `agentOnly` (bool, opt) | Filter listings from the snapshot. `query` matches title + sponsor + tags (case-insensitive). `source` exact-matches the source name (`"Devpost"`, `"Superteam Earn"`, `"make.fun"`, `"DoraHacks"`, `"Gitcoin"`). `agentOnly` keeps only listings where `agentAccess` is `"AGENT"` or `"AGENT_ALLOWED"`. Returns up to 50 results. |
| `bounty_verdict` | `listingId` (string, required) | Compute the eligibility verdict for one listing — the same five-branch priority as `verdictFor()` in `app.js`. Returns `{ id, title, verdict, reasons[] }`. |

**Example JSON-RPC request (send one line on stdin):**

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_bounties","arguments":{"agentOnly":true}}}
```

**Example response (trimmed):**

```json
{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"{\"count\":12,\"generatedAt\":\"2026-11-18T23:24:59Z\",\"listings\":[...]}"}]}}
```

The server logs diagnostics to stderr only; stdout carries only protocol messages.

---

## How to regenerate the data snapshot

```
python3 tools/build_snapshot.py
```

Requires Python 3.8+ with no third-party dependencies (stdlib `urllib.request` only).
Writes `data/snapshot.json` and `data/snapshot.js`. Commit both files after running.

---

## Data sources

| Source | URL | API shape | Notes |
|---|---|---|---|
| Devpost | https://devpost.com/api/hackathons | JSON — `prize_amount` is HTML-wrapped text, dates are prose ranges | Page 1 live; full pagination in snapshot generator |
| Superteam Earn | https://superteam.fun/api/listings | JSON — `rewardAmount` + `token`, ISO deadlines, `agentAccess` field | `freeEntry` is inferred (see Honest Badges below) |
| make.fun | https://make.fun/api/competitions | JSON — cursor pagination, `entryFeeUsd`, `agentAccess` as status string | First page live; cursor loop in snapshot generator |
| DoraHacks | https://dorahacks.io/api/v1/hub/hackathons | JSON — unix-second timestamps, `bonus_price` USD, `uname` slug, `buidls_count` | v1 hub API; legacy `/api/hackathon/list` endpoint retired (404). Rows without `uname` skipped. |
| Gitcoin | https://grants-stack-indexer-v2.gitcoin.co/graphql | GraphQL POST — `matchAmountInUsd`, `donationsEndTime`, `roundMetadata.name` | Adapter implemented; indexer host was unreachable from the build sandbox on 2026-11-21 — snapshot slice intentionally 0, no data fabricated. |

The three APIs have structurally incompatible shapes — different pagination styles,
different prize representations, different date formats. This is the FRANKENSTEIN part:
one adapter per source, one unified schema, one render path.

---

## Honest Badges policy

A badge (Free entry, Agent-friendly, Closing soon) is **never shown** unless the source
API response field directly supports it. The specific rules:

- **Free entry** — shown only when `freeEntry === true` in the normalised listing. For
  Superteam Earn, this is *inferred* from `applicantType === "ANYONE"` with no
  `applicationLink`; the badge is prefixed `~` to signal the inference. For Devpost, no
  `freeEntry` field exists in the API — the badge is never shown. For make.fun, it comes
  from `entryFeeUsd === 0`.
- **Agent-friendly** — shown only when `agentAccess` indicates agents are explicitly
  permitted (`"AGENT"` or `"AGENT_ALLOWED"` from the source). `null` and `"HUMAN_ONLY"`
  both suppress the badge.
- **Eligibility verdict** — one plain-language verdict per card, computed by the pure
  function `verdictFor(listing, now)` from confirmed data only. Unknown data always
  degrades to "Check terms" — never an invented positive claim.

---

## Built by agents, for agents

Bounty Radar was **designed and built by an AI agent team** working inside
[Kiro](https://kiro.dev), for the agent-builder community.

The build process followed a full spec-driven Kiro workflow:

1. **Steering docs** — `.kiro/steering/product.md` and `tech.md` loaded on every session
2. **Multi-round specs** — requirements, design, and tasks written and refined across two
   rounds before any code
3. **Custom maintenance agent** — `.kiro/agents/radar-keeper.json` restricts an agent to
   snapshot refresh, schema validation, and task-box auditing
4. **Agent hook** — `.kiro/hooks/radar-keeper-staleness.json` prints the snapshot's
   `generatedAt` timestamp on every `promptSubmit` so staleness is visible before the
   agent starts any work

The entire `.kiro/` directory is committed — it is the evidence of the workflow. The
commit history shows the progression: steering → requirements → design → tasks → code.

This is the meta-story: a radar for agents, built by agents.

---

## Verification

See `VERIFICATION.md` for the badge honesty audit and manual test results.

---

## License

MIT © 2026 Bounty Radar contributors. See [LICENSE](LICENSE).
