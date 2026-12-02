#!/usr/bin/env python3
"""
Bounty Radar — MCP server (stdio transport, Python 3 stdlib only)
=================================================================
Exposes two tools to any MCP-compatible client (e.g. Claude Desktop, Kiro,
any agent that speaks JSON-RPC 2.0 over stdio):

  search_bounties(query?, source?, agentOnly?)
      Filter and return listings from data/snapshot.json.

  bounty_verdict(listingId)
      Return the computed eligibility verdict for one listing, mirroring
      the five-branch priority of app.js verdictFor() exactly.

Protocol: newline-delimited JSON-RPC 2.0 on stdin/stdout.
Diagnostics go to stderr; stdout carries only protocol messages.

Usage:
    python3 tools/mcp_server.py [path/to/snapshot.json]

The optional argv[1] overrides the default snapshot path.
"""

import json
import sys
import os
from datetime import datetime, timezone

# ---------------------------------------------------------------------------
# Snapshot loading
# ---------------------------------------------------------------------------

def _snapshot_path():
    """Return the snapshot path: argv[1] override or default data/snapshot.json."""
    if len(sys.argv) > 1:
        return sys.argv[1]
    # Resolve relative to repo root (parent of this file's directory).
    here = os.path.dirname(os.path.abspath(__file__))
    repo_root = os.path.dirname(here)
    return os.path.join(repo_root, "data", "snapshot.json")


def _load_snapshot():
    """
    Load data/snapshot.json.
    Returns (listings: list, generated_at: str, error: str|None).
    """
    path = _snapshot_path()
    try:
        with open(path, "r", encoding="utf-8") as fh:
            data = json.load(fh)
        listings = data.get("items") or data.get("listings") or []
        generated_at = data.get("generatedAt", "")
        return listings, generated_at, None
    except FileNotFoundError:
        return [], "", f"Snapshot file not found: {path}"
    except json.JSONDecodeError as exc:
        return [], "", f"Snapshot JSON parse error: {exc}"
    except Exception as exc:  # noqa: BLE001
        return [], "", f"Snapshot load error: {exc}"


# ---------------------------------------------------------------------------
# Verdict engine — mirrors app.js verdictFor() exactly (five-branch priority)
# ---------------------------------------------------------------------------

_72H_MS = 72 * 60 * 60  # seconds


def _parse_deadline(deadline_str):
    """
    Parse an ISO-8601 deadline string to a timezone-aware datetime.
    Handles trailing 'Z' (UTC) and '+00:00'-style offsets.
    Returns datetime or None on failure.
    """
    if not deadline_str:
        return None
    s = deadline_str.strip()
    # Replace 'Z' suffix with '+00:00' for fromisoformat compatibility
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(s)
    except ValueError:
        return None


def _verdict_for(listing, now_utc):
    """
    Compute eligibility verdict for one listing.

    Priority order (must match app.js verdictFor exactly):
      1. deadline in the past              → "Ended"
      2. agentAccess "AGENT" or "AGENT_ALLOWED" → "Agent-friendly"
      3. freeEntry === True                → "Free entry"
      4. deadline within 72 hours         → "Closing soon"
      5. otherwise                         → "Check terms"

    Parameters
    ----------
    listing : dict   — raw listing object from snapshot
    now_utc : datetime (timezone-aware, UTC)

    Returns
    -------
    (verdict: str, reasons: list[str])
    """
    deadline = _parse_deadline(listing.get("deadline"))
    agent_access = listing.get("agentAccess")
    free_entry = listing.get("freeEntry")

    reasons = []

    # --- Branch 1: Ended ---
    if deadline is not None and deadline <= now_utc:
        delta = now_utc - deadline
        total_hours = int(delta.total_seconds() / 3600)
        reasons.append(
            f"deadline {listing['deadline']} is in the past "
            f"(ended ~{total_hours} hour(s) ago)"
        )
        return "Ended", reasons

    # --- Branch 2: Agent-friendly ---
    if agent_access in ("AGENT", "AGENT_ALLOWED"):
        reasons.append(
            f"agentAccess is {agent_access!r} "
            f"(source explicitly permits agents)"
        )
        # Also note freeEntry and deadline for context
        if free_entry is None:
            reasons.append(
                "freeEntry is null — the source does not publish entry-fee data"
            )
        elif free_entry is True:
            reasons.append("freeEntry is true (source says entry is free)")
        else:
            reasons.append("freeEntry is false (source says entry is NOT free)")
        if deadline is not None:
            delta = deadline - now_utc
            days = int(delta.total_seconds() // 86400)
            reasons.append(
                f"deadline {listing['deadline']} is {days} day(s) away"
            )
        else:
            reasons.append("deadline is null — the source did not publish a deadline")
        return "Agent-friendly", reasons

    # Note agentAccess when it is not agent-permitting
    if agent_access is None:
        reasons.append(
            "agentAccess is null — the source does not publish agent-access data"
        )
    else:
        reasons.append(
            f"agentAccess is {agent_access!r} — does not qualify as agent-permitted"
        )

    # --- Branch 3: Free entry ---
    if free_entry is True:
        reasons.append("freeEntry is true (source says entry is free)")
        if deadline is not None:
            delta = deadline - now_utc
            days = int(delta.total_seconds() // 86400)
            reasons.append(
                f"deadline {listing['deadline']} is {days} day(s) away"
            )
        else:
            reasons.append("deadline is null — the source did not publish a deadline")
        return "Free entry", reasons

    if free_entry is None:
        reasons.append(
            "freeEntry is null — the source does not publish entry-fee data"
        )
    else:
        reasons.append(
            "freeEntry is false (source says entry is NOT free)"
        )

    # --- Branch 4: Closing soon (within 72 hours) ---
    if deadline is not None:
        delta = deadline - now_utc
        secs_left = delta.total_seconds()
        if secs_left < _72H_MS:
            hours_left = int(secs_left / 3600)
            reasons.append(
                f"deadline {listing['deadline']} is {hours_left} hour(s) away "
                f"(within the 72-hour closing window)"
            )
            return "Closing soon", reasons
        else:
            days_left = int(secs_left // 86400)
            reasons.append(
                f"deadline {listing['deadline']} is {days_left} day(s) away "
                f"(outside the 72-hour closing window)"
            )
    else:
        reasons.append("deadline is null — the source did not publish a deadline")

    # --- Branch 5: Default ---
    return "Check terms", reasons


# ---------------------------------------------------------------------------
# Tool: search_bounties
# ---------------------------------------------------------------------------

def _tool_search_bounties(params):
    """
    search_bounties(query?, source?, agentOnly?) → { count, generatedAt, listings[] }

    - query      : string, case-insensitive match against title + sponsor + tags
    - source     : string, exact match against listing.source
                   (e.g. "Devpost", "Superteam Earn", "make.fun", "DoraHacks", "Gitcoin")
    - agentOnly  : boolean, keep only listings where agentAccess is truthy
                   (i.e. "AGENT" or "AGENT_ALLOWED")

    Returns up to 50 listings.
    """
    listings, generated_at, err = _load_snapshot()
    if err:
        return None, err

    query     = (params.get("query") or "").strip().lower()
    source    = (params.get("source") or "").strip()
    agent_only = bool(params.get("agentOnly", False))

    results = listings

    # Filter by source (exact match, case-sensitive per spec)
    if source:
        results = [l for l in results if l.get("source") == source]

    # Filter by agentOnly
    if agent_only:
        results = [
            l for l in results
            if l.get("agentAccess") in ("AGENT", "AGENT_ALLOWED", True)
        ]

    # Filter by query (title + sponsor + tags, case-insensitive)
    if query:
        def _matches(listing):
            haystack = " ".join(filter(None, [
                listing.get("title") or "",
                listing.get("sponsor") or "",
                " ".join(listing.get("tags") or []),
            ])).lower()
            return query in haystack
        results = [l for l in results if _matches(l)]

    # Cap at 50
    results = results[:50]

    payload = {
        "count": len(results),
        "generatedAt": generated_at,
        "listings": results,
    }
    return payload, None


# ---------------------------------------------------------------------------
# Tool: bounty_verdict
# ---------------------------------------------------------------------------

def _tool_bounty_verdict(params):
    """
    bounty_verdict(listingId) → { id, title, verdict, reasons[] }

    Looks up the listing in the snapshot and returns its computed verdict,
    mirroring app.js verdictFor() with detailed reasoning.
    """
    listing_id = (params.get("listingId") or "").strip()
    if not listing_id:
        return None, "listingId parameter is required and must be a non-empty string"

    listings, _generated_at, err = _load_snapshot()
    if err:
        return None, err

    # Find the listing
    listing = None
    for l in listings:
        if l.get("id") == listing_id:
            listing = l
            break

    if listing is None:
        return None, (
            f"Listing with id {listing_id!r} was not found in the snapshot. "
            f"The snapshot contains {len(listings)} listing(s). "
            f"Re-run python3 tools/build_snapshot.py to refresh it."
        )

    now_utc = datetime.now(tz=timezone.utc)
    verdict, reasons = _verdict_for(listing, now_utc)

    payload = {
        "id": listing.get("id"),
        "title": listing.get("title"),
        "verdict": verdict,
        "reasons": reasons,
    }
    return payload, None


# ---------------------------------------------------------------------------
# JSON-RPC 2.0 dispatch
# ---------------------------------------------------------------------------

# Tool registry: name → (handler_fn, input_schema)
_TOOLS = {
    "search_bounties": {
        "name": "search_bounties",
        "description": (
            "Search bounties and hackathons from the Bounty Radar snapshot. "
            "Returns up to 50 matching listings. All parameters are optional."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {
                    "type": "string",
                    "description": (
                        "Case-insensitive substring matched against title, "
                        "sponsor, and tags. Omit to return all listings."
                    ),
                },
                "source": {
                    "type": "string",
                    "description": (
                        "Exact source display name to filter by. "
                        "Valid values: \"Devpost\", \"Superteam Earn\", "
                        "\"make.fun\", \"DoraHacks\", \"Gitcoin\"."
                    ),
                },
                "agentOnly": {
                    "type": "boolean",
                    "description": (
                        "When true, return only listings whose agentAccess "
                        "field is truthy (\"AGENT\" or \"AGENT_ALLOWED\"). "
                        "Defaults to false."
                    ),
                },
            },
            "required": [],
        },
        "_handler": _tool_search_bounties,
    },
    "bounty_verdict": {
        "name": "bounty_verdict",
        "description": (
            "Return the eligibility verdict for a single listing, computed "
            "from its snapshot data using the same five-branch priority as "
            "app.js verdictFor(): Ended → Agent-friendly → Free entry → "
            "Closing soon → Check terms. Includes human-readable reasons "
            "citing only facts present in the listing object."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "listingId": {
                    "type": "string",
                    "description": (
                        "The listing id as stored in the snapshot "
                        "(e.g. \"makefun-best-game-01\", \"devpost-31746\")."
                    ),
                },
            },
            "required": ["listingId"],
        },
        "_handler": _tool_bounty_verdict,
    },
}


def _make_response(request_id, result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def _make_error(request_id, code, message):
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": code, "message": message},
    }


def _handle_initialize(request_id, _params):
    return _make_response(request_id, {
        "protocolVersion": "2024-11-05",
        "capabilities": {"tools": {}},
        "serverInfo": {"name": "bounty-radar", "version": "1.0.0"},
    })


def _handle_tools_list(request_id, _params):
    # Strip internal _handler key before sending over wire
    tools_wire = []
    for t in _TOOLS.values():
        entry = {k: v for k, v in t.items() if not k.startswith("_")}
        tools_wire.append(entry)
    return _make_response(request_id, {"tools": tools_wire})


def _handle_tools_call(request_id, params):
    name = (params or {}).get("name", "")
    tool_params = (params or {}).get("arguments") or {}

    tool = _TOOLS.get(name)
    if tool is None:
        return _make_error(request_id, -32601, f"Unknown tool: {name!r}")

    handler = tool["_handler"]
    payload, error = handler(tool_params)

    if error:
        return _make_response(request_id, {
            "isError": True,
            "content": [{"type": "text", "text": error}],
        })

    return _make_response(request_id, {
        "content": [{"type": "text", "text": json.dumps(payload)}],
    })


def _dispatch(message):
    """
    Dispatch one parsed JSON-RPC message.
    Returns a response dict or None (for notifications that require no reply).
    """
    request_id = message.get("id")          # None for notifications
    method     = message.get("method", "")
    params     = message.get("params") or {}

    if method == "initialize":
        return _handle_initialize(request_id, params)

    if method == "notifications/initialized":
        # Notification — no reply
        return None

    if method == "ping":
        return _make_response(request_id, {})

    if method == "tools/list":
        return _handle_tools_list(request_id, params)

    if method == "tools/call":
        return _handle_tools_call(request_id, params)

    # Unknown method
    return _make_error(request_id, -32601, f"Method not found: {method!r}")


# ---------------------------------------------------------------------------
# stdio transport loop
# ---------------------------------------------------------------------------

def main():
    print(
        f"[bounty-radar MCP] starting; snapshot={_snapshot_path()}",
        file=sys.stderr,
    )
    for raw_line in sys.stdin:
        raw_line = raw_line.rstrip("\n")
        if not raw_line:
            continue
        try:
            message = json.loads(raw_line)
        except json.JSONDecodeError as exc:
            # Malformed line — log to stderr, do not crash, do not write to stdout
            print(f"[bounty-radar MCP] malformed JSON: {exc}", file=sys.stderr)
            continue

        try:
            response = _dispatch(message)
        except Exception as exc:  # noqa: BLE001
            # Unexpected handler error — return an internal error response
            print(f"[bounty-radar MCP] dispatch error: {exc}", file=sys.stderr)
            response = _make_error(
                message.get("id"), -32603,
                f"Internal error: {exc}",
            )

        if response is not None:
            # Write exactly one line per response; flush immediately
            sys.stdout.write(json.dumps(response) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
