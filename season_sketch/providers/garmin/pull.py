#!/usr/bin/env python3
"""Pull your own Garmin Golf data raw into a local cache. UNOFFICIAL: this uses
python-garminconnect, which is not a Garmin API, and may stop working or go against Garmin's terms.

    python -m season_sketch.providers.garmin.pull

Tokens:  ~/.config/season-sketch/garmin (0600, refreshed by the library; GOLF_GARMIN_TOKENS)
Cache:   ~/.local/share/season-sketch/raw/garmin/ (GOLF_RAW_CACHE)
  summary.json            all scorecard summaries
  scorecard/<id>.json     scorecard detail (longest shot included)
  shots/<id>.json         per-hole shot data
  clubs.json, stats.json  club list and player stats (handicap index)
  clubtypes.json          Garmin club type id -> name

Incremental: a round's scorecard and shots are fetched only when the round is
new, its summary row changed, it is in progress or recent (RECENT_DAYS: Garmin
Golf edits putts and penalties without touching the summary row), or it is
due for revalidation (REVALIDATE_PER_RUN rounds a run, the ones fetched
longest ago; 0 by default, the cloud job uses 1). _fetched.json in the cache
records when each round was last fetched. Requests are spaced out
(REQUEST_GAP seconds) and counted. Nothing here prints tokens, credentials or
raw payloads.

A host that keeps its own archive sets the module hook open_archive (below);
every fetched object is then also recorded there.
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from garminconnect import Garmin

HOME = Path.home()
TOKENS = Path(os.environ.get("GOLF_GARMIN_TOKENS", HOME / ".config/season-sketch/garmin"))
# The raw Garmin cache dir itself. (Not GOLF_CACHE: that is the page build's cache root.)
CACHE = Path(os.environ.get("GOLF_RAW_CACHE") or HOME / ".local/share/season-sketch/raw/garmin")
REQUEST_GAP = float(os.environ.get("GOLF_REQUEST_GAP", "2.5"))
# Rounds this recent are fetched again each cycle, to pick up edits made in
# the Garmin Golf app after the round (penalties, putts, deleted shots).
RECENT_DAYS = float(os.environ.get("GOLF_RECENT_DAYS", "3"))
REVALIDATE_PER_RUN = int(os.environ.get("GOLF_REVALIDATE_PER_RUN", "0"))
CLUBTYPES_MAX_AGE_DAYS = 30

_last = 0.0
_requests = 0


def call(fn, *args, **kw):
    global _last, _requests
    wait = REQUEST_GAP - (time.time() - _last)
    if wait > 0:
        time.sleep(wait)
    _requests += 1
    try:
        return fn(*args, **kw)
    finally:
        _last = time.time()


def read_json(path: Path, default):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return default


def row_hash(row: dict) -> str:
    import hashlib
    return hashlib.sha256(json.dumps(row, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


# A host's archive (optional). Set to a function returning None or an object with
# record(kind, id, obj, modified=None), modified_of(kind, obj), record_summary(rows),
# index (dict), dirty, new_objects and flush(). The library has no archive of its own.
open_archive = lambda: None  # noqa: E731


def write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data))
    tmp.replace(path)


def _epoch(iso: str | None) -> float:
    if not iso:
        return 0.0
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


class RefreshFailed(Exception):
    """The access token had expired and refreshing it failed. network=True for
    a connection error, a timeout, a 5xx or a 429 (retry later); otherwise
    Garmin rejected the refresh token and a fresh sign-in is needed."""

    def __init__(self, msg: str, status: int | None, network: bool):
        super().__init__(msg)
        self.status, self.network = status, network


class WritebackFailed(Exception):
    """Refreshed tokens couldn't be saved back (cloud job). The refresh token
    may have rotated, so this run must fail loudly."""


# Called after the token file may have changed (the cloud job sets this to
# write the tokens back to its Worker at once). Raise WritebackFailed on failure.
on_tokens_changed = None


def tokens_changed() -> None:
    if on_tokens_changed:
        try:
            on_tokens_changed()
        except WritebackFailed:
            raise
        except Exception as e:  # noqa: BLE001
            raise WritebackFailed(f"{type(e).__name__}: {str(e)[:200]}") from None


def _token_file() -> Path:
    return TOKENS / "garmin_tokens.json" if TOKENS.suffix != ".json" else TOKENS


def check_owner() -> None:
    """Only one place may refresh a rotating refresh token: two holders break
    both. A host that moved the tokens elsewhere leaves CLOUD_OWNED (or
    garmin_tokens.json.cloud-owned) beside them, and a local pull then refuses."""
    d = _token_file().parent
    if not os.environ.get("GOLF_STORE") and (
            (d / "CLOUD_OWNED").exists() or (d / "garmin_tokens.json.cloud-owned").exists()):
        raise RuntimeError("the Garmin tokens are owned elsewhere (CLOUD_OWNED beside them); "
                           "this machine doesn't pull. Build from the cache instead.")


def login() -> Garmin:
    """Load the tokens; if the access token has expired (or is about to),
    refresh it here, explicitly, so a failure is classified (RefreshFailed)
    instead of being swallowed by the library and surfacing later as a 401.
    Refreshed tokens are saved and handed to on_tokens_changed at once."""
    check_owner()
    g = Garmin()
    c = g.client
    path = str(TOKENS)
    refreshable = all(hasattr(c, a) for a in ("load", "dump", "_token_expires_soon", "_refresh_di_token"))
    if refreshable:
        c.load(path)
        if c.di_refresh_token and c._token_expires_soon():
            try:
                c._refresh_di_token()
            except Exception as e:  # noqa: BLE001
                m = __import__("re").search(r"refresh failed: (\d{3})", str(e))
                status = int(m.group(1)) if m else getattr(getattr(e, "response", None), "status_code", None)
                network = status is None and "Authentication" not in type(e).__name__ or (
                    status is not None and (status >= 500 or status == 429))
                raise RefreshFailed(f"token refresh failed: {type(e).__name__}"
                                    f"{f' (HTTP {status})' if status else ''}", status, network) from None
            c.dump(path)
            tokens_changed()
    g.login(path)  # loads the (fresh) tokens and the profile; nothing left to refresh
    return g


def pull(full: bool = False) -> dict:
    try:
        return _pull(full)
    finally:
        # The library may also have refreshed mid-pull (and written the file).
        tokens_changed()


def _pull(full: bool) -> dict:
    arch = open_archive()
    g = login()
    now = time.time()
    summaries: list[dict] = []
    start = 0
    while True:
        page = call(g.get_golf_summary, start, 100)
        rows = page.get("scorecardSummaries") or []
        summaries += rows
        start += len(rows)
        if not rows or start >= int(page.get("totalRows") or 0):
            break
    before = {r.get("id"): row_hash(r) for r in
              read_json(CACHE / "summary.json", {}).get("scorecardSummaries") or []}
    write(CACHE / "summary.json", {"scorecardSummaries": summaries})
    fetched_at = read_json(CACHE / "_fetched.json", {})

    def due(s: dict) -> str | None:
        sid = s["id"]
        if full:
            return "full"
        if not all((CACHE / k / f"{sid}.json").exists() for k in ("scorecard", "shots")):
            return "new"
        if s.get("roundInProgress"):
            return "in progress"
        if (now - _epoch(s.get("startTime"))) / 86400 < RECENT_DAYS:
            return "recent"
        if before.get(sid) != row_hash(s):
            return "changed"
        return None

    plan = {s["id"]: why for s in summaries if (why := due(s))}
    rest = sorted((s for s in summaries if s["id"] not in plan),
                  key=lambda s: fetched_at.get(str(s["id"]), ""))
    for s in rest[:REVALIDATE_PER_RUN]:
        plan[s["id"]] = "revalidate"

    fetched = 0
    for sid, why in plan.items():
        for kind, fn in (("scorecard", g.get_golf_scorecard), ("shots", g.get_golf_shot_data)):
            obj = call(fn, sid)
            write(CACHE / kind / f"{sid}.json", obj)
            if arch:
                arch.record(kind, sid, obj, modified=arch.modified_of(kind, obj))
            fetched += 1
        fetched_at[str(sid)] = datetime.now(timezone.utc).isoformat(timespec="seconds")

    singles = {"clubs.json": g.get_golf_club_stats, "stats.json": g.get_golf_user_stats}
    ct_age = (now - _epoch(fetched_at.get("clubtypes"))) / 86400
    if full or not (CACHE / "clubtypes.json").exists() or ct_age > CLUBTYPES_MAX_AGE_DAYS:
        singles["clubtypes.json"] = lambda: g.connectapi("/gcs-golfcommunity/api/v2/club/types")
        fetched_at["clubtypes"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    for fname, fn in singles.items():
        obj = call(fn)
        write(CACHE / fname, obj)
        if arch:
            arch.record(fname[:-5], "me", obj)
    write(CACHE / "_fetched.json", fetched_at)

    out = {"rounds": len(summaries), "fetched": fetched, "requests": _requests,
           "why": {str(k): v for k, v in plan.items()}}
    if arch:
        arch.record_summary(summaries)
        arch.index["fetched"] = {**arch.index.get("fetched", {}), **fetched_at}
        arch.dirty = True
        out["archive_new_objects"] = arch.new_objects
        arch.flush()
    return out

if __name__ == "__main__":
    print(json.dumps(pull(full="--full" in sys.argv)))
