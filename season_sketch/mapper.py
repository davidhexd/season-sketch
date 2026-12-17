"""Normalised rounds (model.py) -> golf.json, schema 2.

Used by every provider that returns normalised rounds (the rounds-file provider today; the Garmin
export and CSV providers later). Rules shared with the Garmin mapper:
- only complete rounds; simulator, incomplete and in-progress rounds are skipped;
- rounds that ended (or, without an end, started) less than SETTLE_HOURS ago are skipped, so a
  round in progress is never published;
- a round with every hole scored keeps them all; one with at least half its holes scored is a
  partial round (null for each unscored hole); fewer: dropped. A front or back nine counts as 9;
- shot points more than SHOT_BOUNDS_KM from the course (or, without a location, the round's
  median shot) are dropped;
- a malformed round is skipped and named, never failing the whole map.

Format 2 (schema/rounds.schema.json): the local date and time come from time_zone; a date-only
start is drawn at 12:00 local; holes 1-18 in any subset (a round listing only holes 1-9 is a
9-hole round, anything else is drawn as 18 holes with the unlisted ones unscored); the course card
merges every round's pars, yards (metres converted) and stroke index; source comes from provider;
a shot without kind is a tee shot (first), a putt (the hole's last `putts`) or an approach;
distance_m of a tee shot on a par 4 or 5 feeds the longest drive; a hole's first putt (its first
putt shot, after another shot) and its measured pin give firstPuttFt (feet, up to 150); and shot clubs feed the clubs tile when the round has no
clubs. Tee rating and slope go to teeRating and teeSlope. Rounds' own handicap index builds the
handicap chart when the file has no top-level handicap.
"""
from __future__ import annotations

import math
import statistics
from collections import Counter
from datetime import datetime, timedelta, timezone
from typing import Iterable

from .holes import drawn_holes, missing_pars, short_name, slugify, span  # noqa: F401 (slugify, short_name re-exported)
from .model import Handicap, Player, Round

SETTLE_HOURS = 2
SHOT_BOUNDS_KM = 2.5
YARD_M = 0.9144


def _km(a, b) -> float:
    la = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 110.54, (a[1] - b[1]) * 111.32 * math.cos(la))


def _ll(p):
    return [round(float(p[0]), 6), round(float(p[1]), 6)]


def _zone(tz):
    if not tz:
        return None
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(tz)
    except Exception:
        return None


def local_time(iso: str, tz: str | None) -> str:
    """golf.json's local time with an offset. A date-only value is drawn at 12:00 local."""
    zone = _zone(tz)
    if len(iso) == 10:
        t = datetime.fromisoformat(iso + "T12:00:00")
        t = t.replace(tzinfo=zone) if zone else t.replace(tzinfo=timezone.utc)
        return t.isoformat(timespec="seconds")
    t = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    if zone:
        return t.astimezone(zone).isoformat(timespec="seconds")
    return iso


def _when(iso: str) -> datetime:
    if len(iso) == 10:  # a date only: the end of that day
        return datetime.fromisoformat(iso + "T23:59:00+00:00")
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def _yards(h) -> int | None:
    if getattr(h, "yards", None):
        return h.yards
    if getattr(h, "meters", None):
        return round(h.meters / YARD_M)
    return None


def _kinds(h) -> list[str]:
    """Each shot's kind, inferring the missing ones: the first is a tee shot, the hole's last
    `putts` shots are putts, the rest approaches."""
    shots = sorted(h.shots, key=lambda s: s.n)
    putts = h.putts or 0
    out = []
    for i, s in enumerate(shots):
        if s.kind:
            out.append(s.kind)
        elif i == 0:
            out.append("tee")
        elif i >= len(shots) - putts:
            out.append("putt")
        else:
            out.append("approach")
    return out


FIRST_PUTT_MAX_FT = 150   # farther from the pin than this: GPS or pin error, left out


def first_putt_ft(h) -> float | None:
    """Feet (0.1) from the hole's first putt's start to its measured pin, when the first putt
    follows another shot and both points are known; None otherwise or beyond FIRST_PUTT_MAX_FT."""
    if not h.putts or not h.pin or h.pin.source != "measured":
        return None
    shots, kinds = sorted(h.shots, key=lambda s: s.n), _kinds(h)
    if len(shots) <= h.putts:   # only putts logged: the first is inferred a tee shot, the "first putt" a later one
        return None
    i = next((k for k, kind in enumerate(kinds) if kind == "putt"), None)
    if not i or not shots[i].frm:   # (none, or a putt first: no shot before it)
        return None
    ft = _km(shots[i].frm, h.pin.at) * 1000 / 0.3048
    return round(ft, 1) if ft <= FIRST_PUTT_MAX_FT else None


def map_rounds(rounds: Iterable[Round], player: Player | None = None, handicap: Handicap | None = None,
               now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    player = player or Player()
    rounds = sorted(rounds, key=lambda r: _when(r.start))
    dropped: Counter = Counter()
    skipped: list[str] = []   # one line per skipped round: which one, and why

    def skip(r, key, why):
        dropped[key] += 1
        try:
            name = f"{r.start[:10]}, {r.course.name}"
        except (AttributeError, TypeError):
            name = "?"
        skipped.append(f"{r.label + ' ' if getattr(r, 'label', None) else ''}({name}): {why}")

    # Course cards, merged across rounds: par, yards and stroke index by hole number (first wins).
    cards: dict[str, dict[int, dict]] = {}
    meta: dict[str, dict] = {}
    for r in rounds:
        try:
            short = r.course.short or short_name(r.course.name)
            slug = slugify(short)
            m = meta.setdefault(slug, {"name": r.course.name, "short": short, "location": None, "tees": None})
            if m["location"] is None and r.course.location:
                m["location"] = _ll(r.course.location)
            if m["tees"] is None and r.course.tees:
                m["tees"] = r.course.tees
            card = cards.setdefault(slug, {})
            for src in (r.course.holes, r.holes):
                for h in src:
                    e = card.setdefault(h.number, {})
                    if h.par and "par" not in e:
                        e["par"] = h.par
                    y = _yards(h)
                    if y and "yards" not in e:
                        e["yards"] = y
                    if getattr(h, "stroke_index", None) and "handicap" not in e:
                        e["handicap"] = h.stroke_index
        except (AttributeError, TypeError):
            continue

    out_rounds: list[dict] = []
    lengths: dict[str, int] = {}
    ids: Counter = Counter()
    hc_points: list[tuple[str, float]] = []
    for r in rounds:
        try:
            if r.status != "complete":
                skip(r, r.status, f"status is {r.status}; only complete rounds are drawn")
                continue
            if now - _when(r.end or r.start) < timedelta(hours=SETTLE_HOURS):
                skip(r, "settling", f"finished less than {SETTLE_HOURS} hours ago (or not yet)")
                continue
            numbers = [h.number for h in r.holes]
            if not numbers:
                skip(r, "too few holes", "no holes")
                continue
            nine = max(numbers) <= 9 or min(numbers) >= 10
            length = len(drawn_holes(numbers))
            scored = [h for h in r.holes if h.strokes and not h.picked_up]
            if len(scored) * 2 < (9 if nine else 18):
                skip(r, "too few holes", f"{len(scored)} of {9 if nine else 18} holes scored; at least half are needed")
                continue
            short = r.course.short or short_name(r.course.name)
            slug = slugify(short)
            card = cards.get(slug, {})
            missing = missing_pars(numbers, {n: e.get("par") for n, e in card.items()})
            if missing:  # check's R2 rejects these first; kept so a direct caller can't draw a hole without a par
                skip(r, "no par", f"needs the par of hole{'s' if len(missing) > 1 else ''} {span(missing)} "
                                  "(give the course's holes, course.holes)")
                continue
            lengths[slug] = max(lengths.get(slug, 0), length)
            by_number = {h.number: h for h in r.holes}
            holes = []
            for n in range(1, length + 1):
                h = by_number.get(n)
                if not h or not h.strokes or h.picked_up:
                    holes.append(None)
                    continue
                e = {"strokes": h.strokes}
                if h.putts is not None:
                    e["putts"] = h.putts
                if h.penalties is not None:
                    e["penalties"] = h.penalties
                ft = first_putt_ft(h)
                if ft is not None:
                    e["firstPuttFt"] = ft
                holes.append(e)
            start = local_time(r.start, r.time_zone)
            day = start[:10]
            base = f"{day}-{slug}"
            ids[base] += 1
            rid = base if ids[base] == 1 else f"{base}-{ids[base]}"
            out = {"id": rid, "course": slug, "start": start, "holes": holes, "source": r.provider or "manual"}
            if len(r.start) == 10:   # a date only: drawn at 12:00, but no tee time to show or count
                out["timeUnknown"] = True
            if r.end:
                out["end"] = local_time(r.end, r.time_zone)
            if None in holes:
                out["partial"] = True
            tee = r.tee or {}
            tees = tee.get("name") or r.course.tees
            if tees:
                out["tees"] = tees
            if tee.get("rating") is not None:
                out["teeRating"] = tee["rating"]
            if tee.get("slope") is not None:
                out["teeSlope"] = tee["slope"]
            if r.distance_km is not None:
                out["distanceKm"] = round(r.distance_km, 2)
            loc = r.course.location or meta[slug]["location"]
            pts = [s.frm for h in r.holes for s in h.shots if s.frm]
            centre = loc or ((statistics.median(p[0] for p in pts), statistics.median(p[1] for p in pts)) if pts else None)
            near = lambda p: centre is None or _km(p, centre) <= SHOT_BOUNDS_KM  # noqa: E731
            shots, clubs, drive = [], Counter(), None
            for h in sorted(r.holes, key=lambda h: h.number):
                for s, kind in zip(sorted(h.shots, key=lambda s: s.n), _kinds(h)):
                    if s.club and kind != "putt":
                        clubs[s.club] += 1
                    if kind == "tee" and s.distance_m and (h.par or 0) >= 4 and (drive is None or s.distance_m > drive[0]):
                        drive = (s.distance_m, h.number)
                    if s.frm and s.to and near(s.frm) and near(s.to):
                        e = {"hole": h.number, "type": kind, "from": _ll(s.frm), "to": _ll(s.to)}
                        if s.club:
                            e["club"] = s.club
                        if s.lie_after:
                            e["lie"] = s.lie_after
                        shots.append(e)
                    for p in h.penalty_list:
                        if p.after_shot == s.n and p.frm and p.drop and near(p.frm) and near(p.drop):
                            shots.append({"hole": h.number, "type": "penalty", "from": _ll(p.frm), "to": _ll(p.drop)})
            if r.clubs:
                out["clubs"] = dict(r.clubs)
            elif clubs:
                out["clubs"] = dict(clubs)
            if drive:
                out["longestDrive"] = {"yards": round(drive[0] / YARD_M), "hole": drive[1]}
            if shots:
                out["shots"] = shots
            if (r.handicap or {}).get("index") is not None:
                hc_points.append((day, r.handicap["index"]))
            out_rounds.append(out)
        except (AttributeError, KeyError, TypeError, ValueError) as e:
            skip(r, "malformed", f"malformed ({e})")
    courses: dict[str, dict] = {}
    for slug in lengths:
        m, card = meta[slug], cards[slug]
        c = {"name": m["name"], "short": m["short"], "location": m["location"], "holes": []}
        for n in range(1, lengths[slug] + 1):
            c["holes"].append({k: card[n][k] for k in ("par", "yards", "handicap") if k in card[n]})
        if m["tees"]:
            c["tees"] = m["tees"]
        if c["location"] is None:  # the median of the course's shots, else the course can't be placed
            pts = [s["from"] for r in out_rounds if r["course"] == slug for s in r.get("shots", [])]
            if not pts:
                raise ValueError(f"course {m['name']!r} needs a location: add \"location\": [latitude, longitude] to its course")
            c["location"] = [round(statistics.median(p[0] for p in pts), 6), round(statistics.median(p[1] for p in pts), 6)]
        courses[slug] = c
    if not out_rounds:
        raise ValueError("no rounds to draw" + ("; skipped " + "; ".join(skipped) if skipped else ""))
    played = Counter(r["course"] for r in out_rounds)
    last = out_rounds[-1]
    hc = handicap or Handicap()
    if hc.index is None and hc_points:  # the rounds' own index, when the file has no top-level one
        hist = sorted(dict(hc_points).items())
        hc = Handicap(index=hist[-1][1], history=hist)
    g = {
        "schema": 2,
        "updated": now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "player": {"name": player.name, "hand": player.hand, "homeCourse": played.most_common(1)[0][0]},
        "lastRound": last.get("end") or last["start"],
        "courses": courses,
        "rounds": out_rounds,
    }
    if hc.index is not None:  # optional: without it the page leaves out the Index column and the handicap chart
        g["handicap"] = {"index": hc.index, "history": [{"date": d, "index": i} for d, i in hc.history]}
    if dropped:
        g["_dropped"] = dict(dropped)
        g["_skipped"] = skipped
    return g
