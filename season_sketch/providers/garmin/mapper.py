#!/usr/bin/env python3
"""Map the raw Garmin cache (see pull.py) to golf.json, schema 2.

    python -m season_sketch.providers.garmin.mapper OUT.json

Reads ~/.local/share/season-sketch/raw/garmin (or GOLF_RAW_CACHE) and merges
the hand-edited rounds in GOLF_MANUAL_ROUNDS, if set. Standard library only.
Settings (environment, or the module globals): GOLF_COURSE_ALIASES (a JSON file),
GOLF_COURSE_DIR (committed course seeds, default engine/course), GOLF_PLAYER_NAME
and GOLF_PLAYER_HAND.
An Arccos export in <raw cache>/arccos/ is converted and merged with the Garmin
rounds (providers/arccos/mapper.py), with its settings from build(arccos=…), else ARCCOS.

Rules (see docs/tasks/2026-12-13-1218-golf-garmin-data.md):
- Simulator rounds are dropped. A round keeps all its holes when all are
  scored, else the front nine if those are complete and less than half the
  back nine is scored (a 9-hole round). Else,
  with at least half its holes scored, it's a partial round (schema 2,
  2026-12-14): partial: true, every hole played kept in order and null for
  each unscored one. Fewer scored holes: dropped.
- A round Garmin re-saved later (endTime more than RESAVED_HOURS after its
  start; it records the save time) ends at its start plus the median length
  of the golfer's other rounds of that many holes, for its end and lastRound.
- Strokes, putts and penalties come from the scorecard as the golfer logged them.
- Rounds in progress (Garmin's roundInProgress on the summary, or inProgress
  on the scorecard) are skipped: live shot GPS is never published mid-round.
  A finished round is published on the next run, with no wait
  (2026-12-21); a later edit or re-save is picked up because the pull fetches
  recent and changed rounds again.
- Every round keeps its shots (the past-rounds picker renders their best and
  worst holes; the published golf.json carries only the featured round's,
  build-page.mjs). Positions must be on the course: within
  OSM_HOLE_M of an OSM hole line when the course's geometry is cached and
  the hole is mapped (a hole line within HOLE_LINE_NEAR_M of its tee shot),
  else within ON_COURSE_M of the round's median shot position. Course slugs
  can be mapped to the page task's folders in course-aliases.json.
- Malformed rounds or shots are skipped and counted in _dropped; they never
  fail the whole map.
  Every other recorded shot passes through as Garmin logged it; no drops are
  invented (the page build infers them).
- handicap.index is Garmin's current index. history is derived per 18-hole
  round from the course handicap Garmin used: (CH - (rating - par)) * 113 / slope.
"""
from __future__ import annotations

import json
import math
import os
import re
import statistics
import sys
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
CACHE = Path(os.environ.get("GOLF_RAW_CACHE") or Path.home() / ".local/share/season-sketch/raw/garmin")
MANUAL = Path(os.environ.get("GOLF_MANUAL_ROUNDS") or REPO / "manual-rounds.json")
# Garmin course -> the page's course slug (its folder under the course dir),
# keyed by Garmin courseGlobalId or by the slug this script derives. Without an
# entry (or without the file) the derived slug is used as is.
ALIASES = Path(os.environ.get("GOLF_COURSE_ALIASES") or REPO / "course-aliases.json")
COURSE_DIR = Path(os.environ.get("GOLF_COURSE_DIR") or REPO / "engine/course")

PLAYER = {"name": os.environ.get("GOLF_PLAYER_NAME") or "Golfer", "hand": os.environ.get("GOLF_PLAYER_HAND", "right")}
ARCCOS: dict | None = None   # the Arccos converter's settings (arccos.mapper.settings_of) when build() gets none
SEMI = 180 / 2**31
# Off-course filter. Garmin's course point can sit at one end of the course
# (shots reached 1.7 km from it on one course), so measure from the round's
# median shot position instead; 1.2 km still dropped real shots on long
# courses, 1.5 km drops none.
ON_COURSE_M = 1500
HOLE_LINE_NEAR_M = 600  # a hole counts as mapped if an OSM hole line is this close to its tee shot
OSM_HOLE_M = 250    # with cached OSM: max distance from the nearest hole line
LATE_GAP_M = 30     # a shot starting this far from where the last one ended on the green was logged late
LATE_TEE_M = 400    # ... and is the next hole's tee shot if that hole's first shot starts within this
RESAVED_HOURS = 8   # an endTime this long after the start is a later re-save, not the round's end
TYPICAL_HOURS = {18: 4.5, 9: 2.25}   # round length when the golfer's own rounds can't tell (see typical_hours)

# layup and punch are reserved for manual edits (schema), so Garmin's LAYUP,
# RECOVERY and UNKNOWN all map to approach.
SHOT_TYPE = {"TEE": "tee", "APPROACH": "approach", "LAYUP": "approach", "RECOVERY": "approach",
             "CHIP": "chip", "PUTT": "putt", "UNKNOWN": "approach"}
LIE = {"Rough": "rough", "Green": "green", "Fairway": "fairway", "Bunker": "bunker",
       "TeeBox": "tee", "Unknown": "unknown", "Water": "water", "Hazard": "water",
       "Fringe": "fringe", "Trees": "trees"}
AUTO_NOTE = {"LOST_BALL": "lost ball", "OUT_OF_BOUNDS": "out of bounds"}
SUFFIXES = re.compile(r"\b(golf|country|club|course|links|resort|municipal|and)\b", re.I)


def load(p: Path):
    return json.loads(p.read_text())


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def short_name(name: str) -> str:
    base, _, variant = name.partition(" ~ ")
    base = base.split("+")[0]
    short = re.sub(r"\s+", " ", SUFFIXES.sub("", base).replace("&", " ")).strip(" -/")
    variant = re.sub(r"\b(course|18)\b", "", variant, flags=re.I).strip()
    if variant and variant.lower() not in ("regulation",):
        # "North/South ~ North" -> "North"
        short = variant if "/" in short else f"{short} {variant}"
    return short or base


def deg(loc: dict) -> list[float]:
    return [round(loc["lat"] * SEMI, 6), round(loc["lon"] * SEMI, 6)]


def metres(a: list[float], b: list[float]) -> float:
    la = math.radians((a[0] + b[0]) / 2)
    return 6371000 * math.hypot(math.radians(b[0] - a[0]), math.radians(b[1] - a[1]) * math.cos(la))


def iso_local(formatted: str | None, utc: str | None) -> str | None:
    """Local time with offset, exact."""
    t = None
    if formatted:
        t = datetime.fromisoformat(formatted)
    elif utc:
        t = datetime.fromisoformat(utc.replace("Z", "+00:00"))
    return t.isoformat() if t else None


def utc_epoch(iso: str | None) -> float | None:
    if not iso:
        return None
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def seg_dist(p: list[float], a: list[float], b: list[float]) -> float:
    """Metres from p to segment a-b (local equirectangular)."""
    k = math.cos(math.radians(p[0]))
    ax, ay = (a[1] - p[1]) * k, a[0] - p[0]
    bx, by = (b[1] - p[1]) * k, b[0] - p[0]
    dx, dy = bx - ax, by - ay
    t = 0.0 if dx == dy == 0 else max(0.0, min(1.0, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
    return 6371000 * math.radians(math.hypot(ax + t * dx, ay + t * dy))


def osm_hole_lines(slug: str) -> list[list[list[float]]]:
    """golf=hole lines from the page task's cache, course/<slug>/*-osm.json."""
    lines = []
    for f in sorted((COURSE_DIR / slug).glob("*-osm.json")):
        try:
            for e in load(f).get("elements") or []:
                if (e.get("tags") or {}).get("golf") == "hole" and len(e.get("geometry") or []) >= 2:
                    lines.append([[float(x[0]), float(x[1])] for x in e["geometry"]])
        except Exception:
            continue
    return lines


def line_dist(p: list[float], lines: list) -> float:
    return min((seg_dist(p, a, b) for L in lines for a, b in zip(L, L[1:])), default=math.inf)


def on_course(p: list[float], centre: list[float], lines: list) -> bool:
    """lines = the OSM hole lines for this hole's area, or [] to use the median test."""
    if lines:
        return line_dist(p, lines) <= OSM_HOLE_M
    return metres(p, centre) <= ON_COURSE_M


def load_aliases() -> dict[str, str]:
    try:
        return {str(k): v for k, v in load(ALIASES).items() if not str(k).startswith("_")}
    except FileNotFoundError:
        return {}


# Data invariants (2026-12-14): what the map checks about its own output. Each one warns and
# degrades (falls back, or leaves a value out); none fails the run. build() collects them here
# and prints each to stderr as "to_golf_json: warning: ..." (the job's log and status.json pick
# up warning lines).
WARNINGS: list[str] = []
# Each round build() leaves out, as (round id, reason), for a caller's report.
# Never written to golf.json.
SKIPPED: list[tuple[str, str]] = []


def warn(where: str, msg: str) -> None:
    WARNINGS.append(f"{where}: {msg}")
    print(f"to_golf_json: warning: {where}: {msg}", file=sys.stderr)


class Skip(Exception):
    """A round that is left out on purpose; the message is the _dropped key."""


def si_values(raw: str, n: int) -> list[int] | None:
    """A stroke index string (2 digits per hole) as a permutation of 1..n, else None."""
    if len(raw or "") != 2 * n or not raw.isdigit():
        return None
    vals = [int(raw[i:i + 2]) for i in range(0, len(raw), 2)]
    return vals if n in (9, 18) and sorted(vals) == list(range(1, n + 1)) else None


def hole_handicaps(cs: dict, sc: dict, n: int, warn=None) -> list[int] | None:
    """Stroke index per hole for the tee played (Garmin: 2 digits per hole).

    Invariant (2026-12-14): the indexes are a permutation of 1..n (n = 9 or 18) and are the
    scorecard's own courseHandicapStr. A course can list two tees with one name and different
    indexes (a course can list a men's and a women's "White"), and only the scorecard
    knows which was played. Without a valid scorecard string: the tee of that name, if every tee
    of that name agrees; else none (the page then breaks ties without it). Either way a warning
    (warn(msg)); never a failure."""
    warn = warn or (lambda msg: None)
    own = si_values(sc.get("courseHandicapStr") or "", n)
    if own:
        return own
    why = "missing" if not sc.get("courseHandicapStr") else "not a permutation of 1..%d" % n
    tee = sc.get("teeBox")
    named = {tuple(v) for t in cs.get("tees") or [] if t.get("name") == tee
             for v in [si_values(t.get("holeHandicaps") or "", n)] if v}
    if len(named) == 1:
        warn(f"stroke index: the scorecard's is {why}; using the {tee!r} tee's from the course list")
        return list(next(iter(named)))
    warn(f"stroke index: the scorecard's is {why} and " + (
        f"{len(named)} tees named {tee!r} disagree" if named else f"no tee {tee!r} has a valid one") + "; left out")
    return None


def other_tees(cs: dict, sc: dict) -> list[tuple[str, float, int]]:
    """The course list's other rated tees for the scorecard's handicapType (Garmin's MEN/WOMEN;
    the played tee's own type when the scorecard has none; every tee when neither is known):
    (name, rating, slope), without the tee the scorecard names."""
    tee, rating, slope = sc.get("teeBox"), sc.get("teeBoxRating"), sc.get("teeBoxSlope")
    tees = [t for t in cs.get("tees") or [] if t.get("rating") and t.get("slope")]
    played = lambda t: t.get("name") == tee and float(t["rating"]) == float(rating) and int(t["slope"]) == int(slope)
    kind = sc.get("handicapType") or next((t.get("handicapType") for t in tees if played(t)), None)
    return [(t.get("name") or "?", float(t["rating"]), int(t["slope"])) for t in tees
            if not played(t) and (kind is None or t.get("handicapType") == kind)]


# How far apart two derived indexes may be and still agree: a course handicap is a whole number,
# so a derived index carries up to ~0.5 x 113/slope of rounding each, plus one round's real change.
INDEX_AGREE = 1.5


def index_from_ch(ch: float, par: int, rating: float, slope: int) -> float:
    """The index behind a course handicap (WHS: CH = index x slope/113 + rating - par)."""
    return round((ch - (rating - par)) * 113 / slope, 1)


def derived_history(rounds: list[dict], current=None) -> list[dict]:
    """The handicap history from the course handicap Garmin used on each 18-hole round (rounds in
    date order; pops their "_ch"): the index going into the round, dated the round.

    Garmin can record the course handicap for one tee and the round on another (a tee changed on
    the watch after the handicap was set), which back-solves to a wrong index (CH 18, set for a
    70.7/124 tee, recorded on a 73.2/129 one: 14.7 against an index of ~18). A round's index is an
    outlier when it disagrees (INDEX_AGREE) with both its neighbours, which agree with each other:
    the previous point and the next round's (for the latest round, Garmin's current index
    `current`, when known; else the previous point alone). The first point is never one. A real
    change of level agrees with the round after it, so it stays. An outlier takes the index from the course's other tee
    of the same handicapType that agrees with the neighbours (the closest), with a warning; with
    none, the round has no point, with a warning."""
    pts = [(r, r.pop("_ch")) for r in rounds if "_ch" in r]
    raw = [index_from_ch(h["ch"], h["par"], h["rating"], h["slope"]) for _, h in pts]
    history: list[dict] = []
    prev = None
    for i, (r, h) in enumerate(pts):
        nxt = raw[i + 1] if i + 1 < len(pts) else (None if current is None else round(float(current), 1))
        sides = [v for v in (prev, nxt) if v is not None] if prev is not None else []   # the first point stands
        off = lambda v: max((abs(v - s) for s in sides), default=0.0)
        index = raw[i]
        if sides and min(abs(index - s) for s in sides) > INDEX_AGREE and (len(sides) < 2 or abs(prev - nxt) <= INDEX_AGREE):
            fits = sorted((off(y), name, y) for name, rating, slope in h["others"]
                          for y in [index_from_ch(h["ch"], h["par"], rating, slope)] if off(y) <= INDEX_AGREE)
            near = " and ".join(f"{s:.1f}" for s in sides)
            if fits:
                _, name, y = fits[0]
                warn(h["where"], f"handicap: course handicap {h['ch']} on the {h['tee']!r} tee gives index {index:.1f} "
                     f"against {near}; it fits the {name!r} tee, so index {y:.1f} from that tee")
                index = y
            else:
                warn(h["where"], f"handicap: course handicap {h['ch']} on the {h['tee']!r} tee gives index {index:.1f} "
                     f"against {near}, and no other tee fits; no history point")
                continue
        history.append({"date": r["start"][:10], "index": index})
        prev = index
    return history


def typical_hours(summaries: dict) -> dict[int, float]:
    """Median length of the golfer's own real rounds, by holes played (TYPICAL_HOURS without any)."""
    out = dict(TYPICAL_HOURS)
    by: dict[int, list[float]] = {}
    for s in summaries.values():
        a, b = utc_epoch(s.get("startTime")), utc_epoch(s.get("endTime"))
        n = sum(1 for h in s.get("holes") or [] if h.get("strokes"))
        if s.get("roundType") == "SIMULATION" or not a or not b or n not in (9, 18):
            continue
        if 0.5 < (b - a) / 3600 <= RESAVED_HOURS:
            by.setdefault(n, []).append((b - a) / 3600)
    for n, v in by.items():
        if len(v) >= 3:
            out[n] = statistics.median(v)
    return out


def fix_late_logged(raw_shots: list, holes_by_n: dict, dropped: dict) -> list:
    """The watch can log the next hole's tee shot under the hole just finished, before it
    advances the hole (seen once on a No. 3: a "RECOVERY" starting 5 m from No. 4's tee,
    4 min after the chip onto the green, ended by Garmin at No. 3's pin). Garmin otherwise starts
    every shot where the one before ended, so: a hole's last non-putt shot (not its first) that
    starts over LATE_GAP_M from the previous shot's end, which was on the green. It moves to the
    next hole as its tee shot, ending where that hole's first recorded shot starts, when the next
    hole is scored, has no tee shot, and its first shot came later and within LATE_TEE_M; else it
    is dropped. Scorecard counts are untouched. raw_shots: sorted (hole, order, shot, from, to)."""
    by_hole: dict[int, list] = {}
    for x in raw_shots:
        by_hole.setdefault(x[0], []).append(x)
    out = list(raw_shots)
    for n, xs in by_hole.items():
        if len(xs) < 2:
            continue
        late, prev = xs[-1], xs[-2]
        if (late[2].get("shotType") == "PUTT" or (prev[2].get("endLoc") or {}).get("lie") != "Green"
                or metres(prev[4], late[3]) <= LATE_GAP_M):
            continue
        out.remove(late)
        nxt = by_hole.get(n + 1) or []
        first = nxt[0] if nxt else None
        if (first and n + 1 in holes_by_n and first[2].get("shotType") != "TEE"
                and (first[2].get("shotTime") or 0) > (late[2].get("shotTime") or 0)
                and metres(late[3], first[3]) <= LATE_TEE_M):
            s = {**late[2], "holeNumber": n + 1, "shotOrder": 0, "shotType": "TEE",
                 "endLoc": first[2]["startLoc"], "meters": None}   # inferred length: no longest drive
            out.insert(out.index(first), (n + 1, 0, s, late[3], first[3]))
            dropped["late_logged_moved"] = dropped.get("late_logged_moved", 0) + 1
        else:
            dropped["late_logged_dropped"] = dropped.get("late_logged_dropped", 0) + 1
    return out


def map_round(sid, summ: dict, d: dict, clubs: dict, now_ts: float, dropped: dict,
              typical: dict | None = None) -> tuple[dict, dict, str]:
    """One Garmin scorecard -> (round, course entry, course slug). Raises Skip."""
    if summ.get("roundType") == "SIMULATION":
        raise Skip("simulator")
    det = (d.get("scorecardDetails") or [None])[0]
    cs = (d.get("courseSnapshots") or [None])[0]
    if not det or not cs or not det.get("scorecard"):
        raise Skip("malformed")
    sc = det["scorecard"]
    if summ.get("roundInProgress") or sc.get("inProgress"):
        raise Skip("in_progress")
    pars = [int(c) for c in cs["holePars"]]
    holes_by_n = {h["number"]: h for h in sc.get("holes") or [] if h.get("strokes")}
    partial = False
    if pars and all(n in holes_by_n for n in range(1, len(pars) + 1)):
        n_holes = len(pars)
    elif len(pars) >= 9 and all(n in holes_by_n for n in range(1, 10)) and (
            len(pars) == 9 or 2 * sum(1 for n in range(10, len(pars) + 1) if n in holes_by_n) < len(pars) - 9):
        # The front nine, with less than half the back scored: a 9-hole round. With half the back
        # or more (a watch that died on 16), a partial 18 below, so holes 10-15 aren't dropped.
        n_holes = 9
    elif pars and 2 * sum(1 for n in range(1, len(pars) + 1) if n in holes_by_n) >= len(pars):
        n_holes, partial = len(pars), True
    else:
        raise Skip("incomplete")

    end_ts = utc_epoch(sc.get("endTime")) or utc_epoch(summ.get("endTime"))
    start_ts = utc_epoch(sc.get("startTime")) or utc_epoch(summ.get("startTime"))
    resaved = bool(end_ts and start_ts and end_ts - start_ts > RESAVED_HOURS * 3600)
    if resaved:   # Garmin recorded the re-save, not the round's end
        end_ts = start_ts + round((typical or TYPICAL_HOURS).get(n_holes, TYPICAL_HOURS[18] * n_holes / 18) * 3600)

    short = short_name(cs["name"])
    aliases = load_aliases()
    slug = aliases.get(str(cs.get("courseGlobalId"))) or aliases.get(slugify(short)) or slugify(short)
    loc = [round(cs["lat"] / 1e6, 6), round(cs["lon"] / 1e6, 6)]
    course = {
        "name": cs["name"].replace(" ~ ", " – ").split("+")[0],
        "short": short,
        "location": loc,
        "tees": sc.get("teeBox"),
        "osm": (COURSE_DIR / slug).is_dir(),
        "holes": [{"par": p_} for p_ in pars],
    }
    where = f"{(sc.get('formattedStartTime') or sc.get('startTime') or '?')[:10]} {short} (Garmin {sid})"
    hcp = hole_handicaps(cs, sc, len(pars), lambda m: warn(where, m))
    if hcp:
        for h, v in zip(course["holes"], hcp):
            h["handicap"] = v

    holes = []
    for n in range(1, n_holes + 1):
        h = holes_by_n.get(n)
        if h is None:   # unscored (partial rounds only)
            holes.append(None)
            continue
        e = {"strokes": int(h["strokes"])}
        if h.get("putts") is not None:
            e["putts"] = int(h["putts"])
        if h.get("penalties") is not None:
            e["penalties"] = int(h["penalties"])
        holes.append(e)

    start = iso_local(sc.get("formattedStartTime"), sc.get("startTime"))
    if not start:
        raise Skip("malformed")
    rnd = {
        "id": f"{start[:10]}-{slug}",
        "course": slug,
        "tees": sc.get("teeBox"),
        "source": "garmin",
        "start": start,
        "end": iso_local(sc.get("formattedEndTime"), sc.get("endTime")),
        "holes": holes,
    }
    if resaved:   # start's own offset, moved on by the derived length
        rnd["end"] = datetime.fromtimestamp(end_ts, datetime.fromisoformat(start).tzinfo).isoformat()
    if partial:
        rnd["partial"] = True
    if hcp:   # this round's own (build() keeps it where the course entry's differs)
        rnd["_hcp"] = hcp
    if not rnd["end"]:
        rnd.pop("end")
    else:   # invariant: a round ends after it starts, within RESAVED_HOURS (else the clock lies)
        span = (datetime.fromisoformat(rnd["end"]) - datetime.fromisoformat(start)).total_seconds() / 3600
        if not 0 < span <= RESAVED_HOURS:
            warn(where, f"ends {span:.1f} h after its start; end left out (the clock counts from the start)")
            rnd.pop("end")
    if sc.get("distanceWalked"):
        rnd["distanceKm"] = round(sc["distanceWalked"] / 1000, 2)

    # Shots: skip malformed ones, keep the rest as Garmin recorded them.
    raw_shots = []
    sp = CACHE / "shots" / f"{sid}.json"
    if sp.exists():
        try:
            hole_shots = load(sp).get("holeShots") or []
        except Exception:
            hole_shots = []
            dropped["malformed_shot_files"] = dropped.get("malformed_shot_files", 0) + 1
        for hs in hole_shots:
            for s in hs.get("shots") or []:
                try:
                    hn = int(s["holeNumber"])
                    if hn > n_holes:
                        continue
                    a, b = deg(s["startLoc"]), deg(s["endLoc"])
                    raw_shots.append((hn, int(s.get("shotOrder") or 0), s, a, b))
                except Exception:
                    dropped["malformed_shots"] = dropped.get("malformed_shots", 0) + 1
    raw_shots.sort(key=lambda x: (x[0], x[1]))
    raw_shots = fix_late_logged(raw_shots, holes_by_n, dropped)

    tee = [x for x in raw_shots if x[2].get("shotType") == "TEE" and pars[x[0] - 1] >= 4
           and isinstance(x[2].get("meters"), (int, float))]
    if tee:
        best = max(tee, key=lambda x: x[2]["meters"])
        rnd["longestDrive"] = {"yards": round(best[2]["meters"] / 0.9144), "hole": best[0]}
    counts: dict[str, int] = {}
    for _, _, s, _, _ in raw_shots:
        if s.get("shotType") != "PUTT" and s.get("clubId") in clubs:
            counts[clubs[s["clubId"]]] = counts.get(clubs[s["clubId"]], 0) + 1
    if counts:
        rnd["clubs"] = dict(sorted(counts.items(), key=lambda kv: -kv[1]))

    if raw_shots:
        pts = [p for x in raw_shots for p in (x[3], x[4])]
        centre = [statistics.median(p[0] for p in pts), statistics.median(p[1] for p in pts)]
        rnd["_centre"] = centre   # the Arccos dedupe (providers/arccos/mapper.py merge); popped in build()
        lines = osm_hole_lines(slug)
        # Partial OSM coverage: a hole with no hole line near its tee shot
        # falls back to the median test, so unmapped holes keep their shots.
        hole_lines: dict[int, list] = {}
        for hn, _, s, a, b in raw_shots:
            if hn not in hole_lines:
                hole_lines[hn] = lines if lines and line_dist(a, lines) <= HOLE_LINE_NEAR_M else []
        shots = []
        for hn, _, s, a, b in raw_shots:
            hl = hole_lines[hn]
            if not (on_course(a, centre, hl) and on_course(b, centre, hl)):
                dropped["off_course_shots"] = dropped.get("off_course_shots", 0) + 1
                continue
            kind = SHOT_TYPE.get(s.get("shotType"), "approach")
            if (s.get("startLoc") or {}).get("lie") == "Bunker" and kind != "tee":
                kind = "bunker"
            shot = {"hole": hn, "type": kind, "from": a, "to": b,
                    "lie": LIE.get((s.get("endLoc") or {}).get("lie"), "unknown")}
            if s.get("clubId") in clubs:
                shot["club"] = clubs[s["clubId"]]
            note = AUTO_NOTE.get(s.get("autoShotType"))
            if note:
                shot["note"] = note
            shots.append(shot)
        if shots:
            rnd["shots"] = shots

    # The course handicap Garmin used and the tee it names (18-hole rounds only): the index going
    # into the round is derived from them in build() (derived_history), which checks the two agree.
    ch, rating, slope = sc.get("playerHandicap"), sc.get("teeBoxRating"), sc.get("teeBoxSlope")
    if n_holes == 18 and not partial and ch is not None and rating and slope:
        rnd["_ch"] = {"ch": ch, "par": sum(pars), "tee": sc.get("teeBox"), "rating": float(rating),
                      "slope": int(slope), "others": other_tees(cs, sc), "where": where}
    if rating and slope:   # the estimated index before the golfer's Garmin years (providers/arccos/mapper.py estimated_history)
        rnd["_whs"] = {"rating": float(rating), "slope": int(slope)}
    return rnd, course, slug


def shown_holes_have_shots(rnd: dict, course: dict | None) -> bool:
    """Whether the page's best or worst hole of this round has shots: golfdata.bestWorst's order
    (against par, stroke index, a hole with shots, number), over the scored holes. Its last
    tie-break, the longest holed putt, can only swap holes that agree on having shots."""
    if not course or not rnd.get("shots"):
        return False
    pars = [h["par"] for h in course["holes"]]
    si = rnd.get("handicaps") or [h.get("handicap") or 0 for h in course["holes"]]
    shot = {s["hole"] for s in rnd["shots"]}
    holes = [(i + 1, h["strokes"] - pars[i], si[i] if i < len(si) else 0, 1 if i + 1 in shot else 0)
             for i, h in enumerate(rnd["holes"]) if h and i < len(pars)]
    if not holes:
        return False
    use_si = all(x[2] for x in holes)
    best = min(holes, key=lambda x: (x[1], x[2] if use_si else 0, -x[3], x[0]))
    worst = min(holes, key=lambda x: (-x[1], -(x[2] if use_si else 0), -x[3], -x[0]))
    return bool(best[3] or (worst[1] != best[1] and worst[3]))


# Dispersion: how the misses go, from every mapped round's shots, published
# only as coordinate-free aggregates (counts, means, spreads in yards, coarse bins). No GPS
# from any round but the featured one ever leaves this function.
YD = 1.0936
GROUPS = [  # key, label, how it's measured, the club names in it
    ("driver", "Driver & woods", "fairway", lambda c: c == "Driver" or "Wood" in c),
    ("long", "Long irons", "pin", lambda c: "Hybrid" in c or c in ("3 Iron", "4 Iron", "5 Iron", "6 Iron")),
    ("mid", "Mid irons", "pin", lambda c: c in ("7 Iron", "8 Iron", "9 Iron")),
    ("wedge", "Wedges", "pin", lambda c: "Wedge" in c),
]


def _xy(a: list[float], b: list[float]) -> tuple[float, float]:
    """b relative to a in metres (east, north)."""
    return ((b[1] - a[1]) * 111320 * math.cos(math.radians(a[0])), (b[0] - a[0]) * 110540)


def _offsets(start, end, target):
    """(lateral, along) of `end` against the line start->target, metres: + right, + past target."""
    tx, ty = _xy(start, target)
    L = math.hypot(tx, ty)
    if L < 1:
        return None
    ux, uy = tx / L, ty / L
    ex, ey = _xy(start, end)
    return ex * uy - ey * ux, ex * ux + ey * uy - L, L


def _stats(vals: list[float]) -> dict:
    m = sum(vals) / len(vals)
    return {"mean": round(m * YD, 1), "sd": round(math.sqrt(sum((v - m) ** 2 for v in vals) / len(vals)) * YD, 1)}


def _garmin_holes(sids: list[str], clubs: dict, years: dict[str, str]):
    """Per hole of each Garmin round: (sid, year, course key, hole, par, fairway outcome, pin,
    [(shot type, club, from, to)] in shot order), the shape dispersion() reads (the Arccos converter's too)."""
    for sid in sids:
        yr = years.get(sid, "")
        try:
            d = load(CACHE / "scorecard" / f"{sid}.json")
            sc = d["scorecardDetails"][0]["scorecard"]
            pars = [int(c) for c in d["courseSnapshots"][0]["holePars"]]
            cid = d["courseSnapshots"][0].get("courseGlobalId") or sc.get("courseGlobalId")
        except Exception:
            continue
        holes = {h["number"]: h for h in sc.get("holes") or []}
        sp = CACHE / "shots" / f"{sid}.json"
        shots = {}
        if sp.exists():
            try:
                for hs in load(sp).get("holeShots") or []:
                    for x in hs.get("shots") or []:
                        shots.setdefault(x.get("holeNumber"), []).append(x)
            except Exception:
                shots = {}
        for n, h in holes.items():
            pin = [h["pinPositionLat"] * 180 / 2 ** 31, h["pinPositionLon"] * 180 / 2 ** 31] if h.get("pinPositionLat") else None
            xs = []
            for x in sorted(shots.get(n) or [], key=lambda x: x.get("shotOrder") or 0):
                try:
                    xs.append((x.get("shotType"), clubs.get(x.get("clubId"), ""), deg(x["startLoc"]), deg(x["endLoc"])))
                except Exception:
                    continue
            yield sid, yr, cid, n, pars[n - 1] if n <= len(pars) else 4, h.get("fairwayShotOutcome"), pin, xs


def dispersion(sids: list[str], clubs: dict, years: dict[str, str] | None = None, extra: list | None = None) -> dict | None:
    """Miss patterns over every round, and (with `years`, sid -> "YYYY") the same per year under
    "years" (the page can show past years). Each hole's fairway centre is
    learned from the tee shots of every year, then the misses are split by year. Coordinate-free.
    `extra`: more holes in _garmin_holes' shape (Arccos rounds, providers/arccos/mapper.py dispersion_records)."""
    years = years or {}
    fw: list[tuple[str, str]] = []   # (year, outcome)
    miss: list[tuple[str, str, float]] = []   # (year, side, yards off the centre)
    pts: list[tuple[str, str, tuple]] = []   # (year, group key, (lateral, along or carry))
    tee: dict[tuple, list] = {}   # (course, hole) -> tee shots: (lateral off the tee-pin line, carry, outcome, driver?, year)
    for _, yr, cid, n, par, o, pin, xs in [*_garmin_holes(sids, clubs, years), *(extra or [])]:
        if o in ("HIT", "LEFT", "RIGHT"):
            fw.append((yr, o.lower()))
        if not pin or not xs:
            continue
        for kind, club, a, b in xs:
            off = _offsets(a, b, pin)
            if not off:
                continue
            lat, along, L = off
            if kind == "TEE" and par >= 4:
                carry = metres(a, b)
                if not (110 < carry < 340) or abs(lat) > 90:
                    continue
                # measured later against this hole's own fairway centre (doglegs)
                tee.setdefault((cid, n), []).append((lat, carry, o, GROUPS[0][3](club), yr))
            elif kind == "APPROACH" or (kind == "TEE" and par == 3):
                if not (25 < L < 230) or abs(lat) > 55 or abs(along) > 70:
                    continue
                for key, _, _, fit in GROUPS[1:]:
                    if fit(club):
                        pts.append((yr, key, (lat, along)))
    # The tee-to-pin line cuts across a dogleg, so each hole's fairway centre is learned from the
    # tee shots there: the median of the fairway hits, else of all of them (three or more).
    for shots_here in tee.values():
        hits = [t[0] for t in shots_here if t[2] == "HIT"]
        centre = statistics.median(hits) if hits else statistics.median([t[0] for t in shots_here]) if len(shots_here) >= 3 else None
        if centre is None:
            continue
        for lat, carry, o, is_driver, yr in shots_here:
            off = lat - centre
            if o in ("LEFT", "RIGHT"):
                miss.append((yr, o.lower(), abs(off)))
            if is_driver:
                pts.append((yr, "driver", (off, carry)))
    out = _summary(fw, miss, pts, None, bins=True)
    if not out:
        return None
    per = {y: _summary(fw, miss, pts, y, bins=False) for y in sorted({y for y, _ in fw if y})}
    per = {y: v for y, v in per.items() if v}
    if per:
        out["years"] = per
    return out


def _summary(fw_all, miss_all, pts_all, year: str | None, bins: bool) -> dict | None:
    """The dispersion block for one year (None: every round). bins only for the whole."""
    keep = (lambda y: True) if year is None else (lambda y: y == year)
    fw = {"hit": 0, "left": 0, "right": 0}
    for y, o in fw_all:
        if keep(y):
            fw[o] += 1
    if not sum(fw.values()):
        return None
    miss = {"left": [], "right": []}
    for y, side, v in miss_all:
        if keep(y):
            miss[side].append(v)
    out = {"fairways": {**fw, **{f"{k}Yd": round(sum(v) / len(v) * YD, 1) for k, v in miss.items() if v}}, "groups": []}
    for key, label, measure, _ in GROUPS:
        P = [p for y, k, p in pts_all if k == key and keep(y)]
        if len(P) < 8:
            continue
        lat = [p[0] for p in P]
        if measure == "fairway":   # no target distance off the tee: the spread of carry instead
            carry = [p[1] for p in P]
            g = {"lateral": _stats(lat), "carry": _stats(carry), "missYd": round(sum(abs(v) for v in lat) / len(lat) * YD, 1)}
        else:
            along = [p[1] for p in P]
            g = {"lateral": _stats(lat), "along": _stats(along), "missYd": round(sum(math.hypot(*p) for p in P) / len(P) * YD, 1)}
        grp = {"key": key, "label": label, "measure": measure, "n": len(P), **g}
        if bins:
            bn: dict[tuple[int, int], int] = {}
            for p in P:   # coarse 10-yard bins, relative to the target line
                k = (round(p[0] * YD / 10), round((p[1] - (sum(q[1] for q in P) / len(P) if measure == "fairway" else 0)) * YD / 10))
                bn[k] = bn.get(k, 0) + 1
            grp["bins"] = [[x, y, c] for (x, y), c in sorted(bn.items())]
        out["groups"].append(grp)
    return out


def build(arccos: dict | None = None) -> dict:
    """golf.json from CACHE. `arccos`: the Arccos converter's settings for this build (default
    ARCCOS)."""
    summaries = {s["id"]: s for s in load(CACHE / "summary.json")["scorecardSummaries"]}
    clubtypes = {t["value"]: t["name"] for t in load(CACHE / "clubtypes.json")}
    clubs = {c["id"]: clubtypes.get(c["clubTypeId"], "Club") for c in load(CACHE / "clubs.json")}
    stats = load(CACHE / "stats.json")
    now_ts = datetime.now(timezone.utc).timestamp()
    typical = typical_hours(summaries)
    WARNINGS.clear()
    SKIPPED.clear()

    courses: dict[str, dict] = {}
    course_rounds: dict[str, int] = {}
    course_latest: dict[str, str] = {}
    rounds: list[dict] = []
    dropped: dict[str, int] = {}
    mapped: list[str] = []
    mapped_year: dict[str, str] = {}   # sid -> the round's local year (per-year dispersion)
    for sid, summ in summaries.items():
        if not re.fullmatch(r"\d{1,20}", str(sid)):   # a round id names files under CACHE: digits only
            dropped["malformed"] = dropped.get("malformed", 0) + 1
            SKIPPED.append((f"garmin:{sid}", "malformed"))
            continue
        p = CACHE / "scorecard" / f"{sid}.json"
        if not p.exists():
            continue
        try:
            rnd, course, slug = map_round(sid, summ, load(p), clubs, now_ts, dropped, typical)
        except Skip as e:
            dropped[str(e)] = dropped.get(str(e), 0) + 1
            SKIPPED.append((f"garmin:{sid}", str(e)))
            continue
        except Exception as e:  # never fail the whole map on one round
            dropped["malformed"] = dropped.get("malformed", 0) + 1
            SKIPPED.append((f"garmin:{sid}", "malformed"))
            print(f"skipped round {sid}: {type(e).__name__}: {e}", file=sys.stderr)
            continue
        # The course entry follows the most recent round there (its tee's stroke index).
        if slug not in courses or rnd["start"] > course_latest[slug]:
            courses[slug], course_latest[slug] = course, rnd["start"]
        course_rounds[slug] = course_rounds.get(slug, 0) + 1
        rounds.append(rnd)
        mapped.append(str(sid))
        mapped_year[str(sid)] = rnd["start"][:4]

    # Arccos rounds (an Arccos export in <raw cache>/arccos/; providers/arccos/mapper.py, with its
    # club and time-zone settings): merged into a Garmin round of the same outing, else added
    # with their own course entries.
    arccos_kept: list[dict] = []
    arccos_course_rounds: dict[str, int] = {}
    if (CACHE / "arccos").is_dir():
        from ..arccos import mapper as arccos_map
        this = sys.modules[__name__]
        found, new_courses = arccos_map.rounds(this, CACHE / "arccos", courses, dropped, ARCCOS if arccos is None else arccos)
        arccos_kept = arccos_map.merge(this, rounds, found, dropped)
        for rnd in arccos_kept:
            slug = rnd["course"]
            if slug not in courses:
                courses[slug] = new_courses[slug]
            # Not counted in course_rounds: the home course follows the Garmin rounds, today's
            # golf (an older export's many rounds at one course would otherwise take it over).
            arccos_course_rounds[slug] = arccos_course_rounds.get(slug, 0) + 1
            rounds.append(rnd)
        dropped["arccos_rounds"] = len(arccos_kept)
        dropped["arccos_inferred_par_courses"] = sum(1 for c in courses.values() if c.get("_par") == "inferred")

    manual = load(MANUAL) if MANUAL.exists() else {}
    # Manual rounds (18Birdies etc.), schema-shaped, merged as-is.
    for slug, c in (manual.get("courses") or {}).items():
        courses.setdefault(slug, c)
    for r in manual.get("rounds") or []:
        rounds.append({**r, "source": "manual"})

    rounds.sort(key=lambda r: r["start"])
    seen: dict[str, int] = {}
    for r in rounds:
        k = r["id"]
        seen[k] = seen.get(k, 0) + 1
        if seen[k] > 1:
            r["id"] = f"{k}-{seen[k]}"

    # Per-round stroke index (2026-12-14): the course entry carries its latest round's tee; a
    # round on another tee with other indexes (e.g. a course's two tee sets) keeps its own, for
    # the holes it played, where they rank its holes differently (the page only compares them).
    def ranks(v):
        return sorted(range(len(v)), key=lambda i: v[i])
    for r in rounds:
        own = (r.pop("_hcp", None) or [])[:len(r["holes"])]
        course_si = [h.get("handicap") for h in (courses.get(r["course"]) or {}).get("holes") or []][:len(r["holes"])]
        if own and (None in course_si or len(course_si) < len(own) or ranks(own) != ranks(course_si)):
            r["handicaps"] = own

    # The page opens on the most recent round whose best or worst hole has shots, so it leads with a
    # whole replay; with none, the latest round. lastRound stays the latest.
    featured = dict(manual.get("featured") or {})
    ids = {r["id"] for r in rounds}
    if featured.get("round") not in ids:
        shown = next((r for r in reversed(rounds) if shown_holes_have_shots(r, courses.get(r["course"]))), None)
        featured["round"] = (shown or rounds[-1])["id"] if rounds else None
    # Every round keeps its shots (past rounds' best and worst holes are shown
    # too). The course-renderer reads them; build-page.mjs publishes golf.json with the featured round's only,
    # and past rounds' shots ship only inside their rendered holes.

    history = derived_history(rounds, stats.get("handicap"))
    if arccos_kept:
        # On Arccos rounds' dates without a Garmin-derived point (before the first Garmin round, and
        # any Arccos-only stretch), an index estimated from WHS differentials
        # over every rated 18-hole round, marked estimated. Garmin's stay as is.
        est, bad_tees = arccos_map.estimated_history(rounds, courses, {h["date"] for h in history})
        history = sorted(est + history, key=lambda h: h["date"])   # stable: dates never collide
        if bad_tees:
            warn("estimated index", f"{bad_tees} round(s) skipped: tee rating or slope out of bounds")
        dropped["estimated_index_bad_tees"] = bad_tees
    for r in rounds:
        r.pop("_ch", None)
        r.pop("_whs", None)
        r.pop("_centre", None)
        r.pop("_utc", None)
    index = round(float(stats["handicap"]), 1) if stats.get("handicap") is not None else (
        history[-1]["index"] if history else None)
    handicap = {"index": index, "history": history}
    prev = next((h["index"] for h in reversed(history) if h["index"] != index), None)
    if prev is not None:
        handicap["previous"] = prev

    # Home course: the most Garmin rounds; Arccos rounds only break ties (and decide with no Garmin rounds).
    played = sorted(courses, key=lambda s: (-course_rounds.get(s, 0), -arccos_course_rounds.get(s, 0)))
    for c in courses.values():
        c.pop("_par", None)
        c.pop("_state", None)
        if not c.get("tees"):
            c.pop("tees", None)
    for r in rounds:
        if not r.get("tees"):
            r.pop("tees", None)

    out = {
        "schema": 2,
        "updated": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "player": {**PLAYER, "homeCourse": played[0] if played else ""},
        "lastRound": max((r.get("end") or r["start"]) for r in rounds) if rounds else None,
        "handicap": handicap,
        "courses": courses,
        "rounds": rounds,
    }
    if featured.get("round"):
        out["featured"] = featured
    if manual.get("notes"):
        out["notes"] = manual["notes"]
    try:   # optional: an odd raw record must never fail the whole map
        extra = arccos_map.dispersion_records(arccos_kept, courses) if arccos_kept else []
        disp = dispersion(mapped, clubs, mapped_year, extra)
    except Exception as e:
        print(f"dispersion skipped: {type(e).__name__}: {e}", file=sys.stderr)
        disp = None
    if disp:
        out["dispersion"] = disp
    for r in rounds:
        r.pop("_arccos", None)
    out["_dropped"] = dropped
    return out


if __name__ == "__main__":
    data = build()
    dropped = data.pop("_dropped")
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if target:
        tmp = target.with_suffix(".tmp")
        tmp.write_text(text)
        tmp.replace(target)
    else:
        sys.stdout.write(text)
    print(json.dumps({"rounds": len(data["rounds"]), "courses": len(data["courses"]),
                      "featured": (data.get("featured") or {}).get("round"), "dropped": dropped,
                      "bytes": len(text.encode())}), file=sys.stderr)
