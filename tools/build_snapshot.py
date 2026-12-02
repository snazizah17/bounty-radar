#!/usr/bin/env python3
"""Build-time snapshot generator for Bounty Radar.

Fetches the real public APIs of Devpost, Superteam Earn, make.fun,
DoraHacks, and Gitcoin, normalizes them into one schema and writes
data/snapshot.json plus data/snapshot.js (window.BOUNTY_SNAPSHOT, for
file:// use).

Sources:
  - Devpost       — REST, HTML-wrapped prize strings
  - Superteam Earn — REST, token-denominated rewards
  - make.fun      — REST, cursor-paginated status objects
  - DoraHacks     — REST v1 hub API (legacy /api/hackathon/list retired)
  - Gitcoin       — GraphQL indexer (host unreachable from sandbox;
                    adapter implemented, snapshot slice intentionally 0,
                    no data fabricated)

Honesty rule: freeEntry / noKyc are only set when the source data itself
supports the claim (make.fun publishes entryFeeUsd). Otherwise null.
"""
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone

UA = {"User-Agent": "Mozilla/5.0 (BountyRadar snapshot builder)"}
OUT_DIR = sys.argv[1] if len(sys.argv) > 1 else "data"


def fetch(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8"))


def parse_devpost_end(dates):
    """'Oct 30 - Dec 04, 2026' -> '2026-12-04T23:59:59Z' (best effort)."""
    if not dates:
        return None
    parts = re.findall(r"([A-Z][a-z]{2}) (\d{1,2}), (\d{4})", dates)
    if parts:
        mon, day, year = parts[-1]
        try:
            dt = datetime.strptime(f"{mon} {day} {year}", "%b %d %Y")
            return dt.strftime("%Y-%m-%dT23:59:59Z")
        except ValueError:
            return None
    m = re.search(r"([A-Z][a-z]{2}) (\d{1,2}) - (\d{1,2}), (\d{4})", dates)
    if m:
        mon, _d1, d2, year = m.groups()
        try:
            dt = datetime.strptime(f"{mon} {d2} {year}", "%b %d %Y")
            return dt.strftime("%Y-%m-%dT23:59:59Z")
        except ValueError:
            return None
    return None


def from_devpost():
    items = []
    for page in (1, 2):
        d = fetch(
            "https://devpost.com/api/hackathons?status[]=upcoming&status[]=open"
            f"&per_page=50&page={page}"
        )
        for h in d.get("hackathons", []):
            if h.get("open_state") not in ("open", "upcoming"):
                continue
            prize_text = re.sub(r"<[^>]+>", "", h.get("prize_amount") or "").strip()
            m = re.search(r"([\d,]+)", prize_text)
            usd = None
            if m and not re.search(r"CAD|EUR|GBP|€|£", prize_text):
                usd = int(m.group(1).replace(",", ""))
            if not usd:  # bounty radar: skip zero/non-USD-prize listings
                continue
            items.append(
                {
                    "id": f"devpost-{h['id']}",
                    "title": h["title"],
                    "source": "Devpost",
                    "sponsor": h.get("organization_name") or "Devpost",
                    "prizeUsd": usd,
                    "prizeText": prize_text or None,
                    "deadline": parse_devpost_end(h.get("submission_period_dates")),
                    "deadlineText": h.get("submission_period_dates"),
                    "url": h["url"],
                    "tags": [t["name"] for t in h.get("themes", [])],
                    "freeEntry": None,
                    "noKyc": None,
                    "agentAccess": None,
                    "submissions": h.get("registrations_count"),
                }
            )
    return items


def from_superteam():
    items = []
    d = fetch("https://superteam.fun/api/listings?limit=100")
    rows = d if isinstance(d, list) else d.get("listings", [])
    for b in rows:
        if b.get("status") != "OPEN":
            continue
        token = b.get("token") or "USDC"
        amt = b.get("rewardAmount")
        items.append(
            {
                "id": f"superteam-{b['id']}",
                "title": b["title"],
                "source": "Superteam Earn",
                "sponsor": (b.get("sponsor") or {}).get("name"),
                "prizeUsd": amt if token in ("USDC", "USD") else None,
                "prizeText": f"{amt} {token}" if amt else None,
                "deadline": b.get("deadline"),
                "deadlineText": None,
                "url": f"https://superteam.fun/earn/listing/{b['slug']}/",
                "tags": [b.get("type")] if b.get("type") else [],
                "freeEntry": None,
                "noKyc": None,
                "agentAccess": b.get("agentAccess"),
                "submissions": (b.get("_count") or {}).get("Submission"),
            }
        )
    return items


def fetch_curl(url):
    import subprocess

    out = subprocess.run(
        ["curl", "-s", "--max-time", "40", "-H", "User-Agent: Mozilla/5.0", url],
        capture_output=True,
        check=True,
    )
    return json.loads(out.stdout.decode("utf-8"))


def from_makefun():
    items = []
    cursor = None
    for _ in range(6):
        url = "https://make.fun/api/competitions"
        if cursor:
            url += f"?cursor={cursor}"
        d = fetch_curl(url)
        for c in d.get("items", []):
            if c.get("status") != "open":
                continue
            fee = c.get("entryFeeUsd")
            items.append(
                {
                    "id": f"makefun-{c['slug']}",
                    "title": c["title"],
                    "source": "make.fun",
                    "sponsor": (c.get("sponsor") or {}).get("name") or "make.fun",
                    "prizeUsd": c.get("rewardAmount"),
                    "prizeText": f"${c['rewardAmount']}" if c.get("rewardAmount") else None,
                    "deadline": c.get("deadline"),
                    "deadlineText": None,
                    "url": "https://make.fun" + (c.get("url") or f"/bounty/{c['slug']}"),
                    "tags": [c.get("category")] + (c.get("skills") or []),
                    "freeEntry": (fee == 0) if fee is not None else None,
                    "noKyc": None,
                    "agentAccess": "AGENT" if c.get("harnessKind") else None,
                    "submissions": c.get("submissionCount"),
                }
            )
        cursor = d.get("next_cursor")
        if not cursor:
            break
    return items


def _dorahacks_rows():
    """Yield future DoraHacks hackathon rows via REST v1 hub API (pages 1-3)."""
    BASE = "https://dorahacks.io/api/v1/hub/hackathons"
    hdrs = {
        "Accept": "application/json",
        "Referer": "https://dorahacks.io/",
        "User-Agent": (
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        ),
    }
    now_ts = datetime.now(timezone.utc).timestamp()
    for page in range(1, 4):
        url = f"{BASE}?page={page}&page_size=50&sort_by=-timeline_end"
        try:
            req = urllib.request.Request(url, headers=hdrs)
            with urllib.request.urlopen(req, timeout=30) as r:
                data = json.loads(r.read().decode("utf-8"))
        except Exception as e:
            print(f"WARN DoraHacks page {page}: {e}", file=sys.stderr)
            return
        for row in data.get("results") or []:
            if not row.get("uname"):
                continue
            tl = row.get("timeline_end")
            if tl is None:
                continue
            try:
                if float(tl) <= now_ts:
                    continue
            except (TypeError, ValueError):
                continue
            yield row


def from_dorahacks():
    """Normalise up to 20 future DoraHacks hackathons into the unified schema.

    Legacy endpoint /api/hackathon/list is retired (404 since 2026-11-21).
    Rows without a uname slug are skipped — no verifiable public URL.
    Honesty: freeEntry / noKyc / agentAccess are always None.
    """
    items = []
    for row in _dorahacks_rows():
        tl = float(row["timeline_end"])
        deadline_iso = datetime.fromtimestamp(
            tl, tz=timezone.utc
        ).strftime("%Y-%m-%dT%H:%M:%SZ")
        raw_prize = row.get("bonus_price")
        try:
            prize_usd = float(raw_prize) if raw_prize not in (None, 0, "") else None
        except (TypeError, ValueError):
            prize_usd = None
        raw_tags = row.get("tags") or ""
        tags = [t.strip() for t in raw_tags.split(",") if t.strip()][:4]
        eco = str(row.get("ecosystem") or "").strip()
        if eco and eco not in tags:
            tags.append(eco)
        owner = row.get("owner") or {}
        sponsor = str(owner.get("name") or "").strip() or "DoraHacks"
        raw_id = row.get("id")
        item_id = (
            f"dorahacks-{raw_id}" if raw_id is not None
            else f"dorahacks-{row['uname']}"
        )
        buidls = row.get("buidls_count")
        items.append({
            "id": item_id,
            "title": str(row.get("title") or "").strip(),
            "source": "DoraHacks",
            "sponsor": sponsor,
            "prizeUsd": prize_usd,
            "prizeText": (f"${prize_usd:,.0f}" if prize_usd else None),
            "deadline": deadline_iso,
            "deadlineText": None,
            "url": f"https://dorahacks.io/hackathon/{row['uname']}/detail",
            "tags": tags,
            "freeEntry": None,
            "noKyc": None,
            "agentAccess": None,
            "submissions": (buidls if isinstance(buidls, (int, float)) else None),
        })
        if len(items) >= 20:
            break
    items.sort(key=lambda x: x["deadline"])
    return items


def from_gitcoin():
    """Attempt to fetch Gitcoin Grants rounds via GraphQL POST.

    Endpoint: https://grants-stack-indexer-v2.gitcoin.co/graphql
    Host is UNREACHABLE from the build sandbox (2026-11-21).
    All exceptions are caught; a WARN is printed to stderr and [] returned.
    No data is fabricated — the snapshot slice for Gitcoin is intentionally 0.
    Honesty: freeEntry / noKyc / agentAccess are always None.
    """
    import urllib.error
    ENDPOINT = "https://grants-stack-indexer-v2.gitcoin.co/graphql"
    now_sec = int(datetime.now(timezone.utc).timestamp())
    query = (
        '{ rounds(first:50,orderBy:donationsEndTime,orderDirection:asc,'
        f'where:{{donationsEndTime_gt:"{now_sec}"}}) {{'
        'id chainId roundMetadata applicationsEndTime donationsEndTime'
        ' matchAmountInUsd } }'
    )
    payload = json.dumps({"query": query}).encode("utf-8")
    try:
        req = urllib.request.Request(
            ENDPOINT,
            data=payload,
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "User-Agent": "Mozilla/5.0 (BountyRadar snapshot builder)",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20) as r:
            data = json.loads(r.read().decode("utf-8"))
    except Exception as e:
        print(f"WARN Gitcoin: {e}", file=sys.stderr)
        return []
    if data.get("errors"):
        print(f"WARN Gitcoin GraphQL error: {data['errors'][0]}", file=sys.stderr)
        return []
    rounds = (data.get("data") or {}).get("rounds") or []
    items = []
    for r in rounds:
        chain_id = str(r.get("chainId") or "unknown")
        round_id = str(r.get("id") or "")
        if not round_id:
            continue
        meta = r.get("roundMetadata") or {}
        title = str(meta.get("name") or "").strip() or f"Gitcoin round {round_id}"
        d_str = r.get("donationsEndTime") or r.get("applicationsEndTime")
        deadline = None
        if d_str:
            try:
                deadline = datetime.fromtimestamp(
                    float(d_str), tz=timezone.utc
                ).strftime("%Y-%m-%dT%H:%M:%SZ")
            except (TypeError, ValueError):
                deadline = None
        raw_match = r.get("matchAmountInUsd")
        try:
            prize_usd = float(raw_match) if raw_match not in (None, 0, "") else None
        except (TypeError, ValueError):
            prize_usd = None
        items.append({
            "id": f"gitcoin-{chain_id}-{round_id}",
            "title": title,
            "source": "Gitcoin",
            "sponsor": "Gitcoin",
            "prizeUsd": prize_usd,
            "prizeText": (f"${prize_usd:,.0f}" if prize_usd else None),
            "deadline": deadline,
            "deadlineText": None,
            "url": f"https://explorer.gitcoin.co/#/round/{chain_id}/{round_id}",
            "tags": [],
            "freeEntry": None,
            "noKyc": None,
            "agentAccess": None,
            "submissions": None,
        })
    return items


def main():
    now = datetime.now(timezone.utc)
    all_items, counts = [], {}
    for name, fn in (
        ("Devpost", from_devpost),
        ("Superteam Earn", from_superteam),
        ("make.fun", from_makefun),
        ("DoraHacks", from_dorahacks),
        ("Gitcoin", from_gitcoin),
    ):
        try:
            got = fn()
        except Exception as e:  # keep building with the other sources
            print(f"WARN {name}: {e}", file=sys.stderr)
            got = []
        counts[name] = len(got)
        all_items.extend(got)

    def key(it):
        return it["deadline"] or "9999"

    all_items.sort(key=key)
    snap = {
        "generatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sourceCounts": counts,
        "items": all_items,
    }
    import os

    os.makedirs(OUT_DIR, exist_ok=True)
    with open(f"{OUT_DIR}/snapshot.json", "w") as f:
        json.dump(snap, f, indent=1)
    with open(f"{OUT_DIR}/snapshot.js", "w") as f:
        f.write("window.BOUNTY_SNAPSHOT = ")
        json.dump(snap, f)
        f.write(";\n")
    print("counts:", counts, "total:", len(all_items))


if __name__ == "__main__":
    main()
