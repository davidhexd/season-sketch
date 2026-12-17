"""Arccos rounds for golf.json, merged with a Garmin cache: the converter and its dedupe.

The Garmin mapper (providers/garmin/mapper.py) calls it when <raw cache>/arccos/ exists, holding
Arccos's own replies as an arccos-export style folder: round-<roundId>.json or, as arccos-export
names them, round_<roundId>.json (GET
/users/{userId}/rounds/{roundId}), course-<courseId>-<courseVersion>.json (GET
/courses/{courseId}?courseVersion=…), rounds.json (the round list) and, optionally, bag.json: the
golfer's bag as Arccos sends it (GET /users/{userId}/bags/{bagId}, the bagId from GET
/users/{userId}), {"bagId": …, "clubs": [{"clubId", "clubType", "clubMakeOther",
"clubModelOther", "isDeleted", "startDate", "endDate"}, …]}, userId and email stripped; an
arccos-export fork (https://github.com/davidhexd/arccos-export) writes it next to its output.
Standard library only.

`m` below is the Garmin mapper module (passed in, so both share its WARNINGS, settings and
helpers). Every Arccos-specific step is here, explicit; prompts/providers.json tells an agent the
same steps for a rounds.json.

Settings: a host's dict, passed per call (rounds(), convert(), or the Garmin mapper's
build(arccos=…)); nothing is kept between calls. Every key is optional (settings_of()):
- "clubs": {clubType id: club name}, a host's own names for Arccos's club codes. It wins over the
  bag and the default table (below), e.g. a table calibrated on the golfer's distances.
- "zones", "state_zones", "lon_zones": the time zones, replacing ZONES, STATE_ZONES and
  LON_ZONES. A round's UTC times are written in its course's local time: the zone of the course's
  US state, or, for a course without one (missing or ""), of its longitude band, with the US
  daylight-saving rules where the zone keeps them. A course elsewhere has no zone, and its rounds
  are skipped ("timezone"); a host can extend the tables.

Rounds
- Ended, not ignored, not deleted. The same hole rules as Garmin: every hole of the course
  scored; else the front nine with less than half the back (a 9-hole round); else at least half
  scored (partial: true, null for the rest); else dropped as incomplete.
- strokes = scoreOverride or noOfShots (penalties included: Arccos records one shot per stroke
  played, and shots + penalties equal the score), putts as logged, penalties = the shots'
  noOfPenalties. firstPuttFt: feet from the first putt's start (the hole's shot `putts` from the
  end, after another shot) to the hole's pin (pinLat/pinLong), 0.1 ft; left out without them, and
  beyond FIRST_PUTT_MAX_FT (GPS or pin error, counted "far_first_putts"). Only the first putt:
  Arccos places later putts from a model (whole-foot distances from the pin), so they say nothing.
- start/end in the course's local time (above).
- Shots: every shot in play order. The first is the tee shot, the last `putts` are putts, a shot
  starting within CHIP_M of the pin is a chip, the rest approaches. Lies: the shot before a putt
  finished on the green, the last one in the hole, a par 4/5 tee shot on the fairway or in the
  rough by the hole's fairway flags (the golfer's own correction, the *User flags, first), else
  unknown. A penalty on the tee shot is left to the page (it draws the penalised flight to the
  next shot's start, the drop, as for Garmin); a penalty on any later shot is an explicit drop
  entry at the next shot's start, which is where Arccos ends the penalised shot. The same
  on-course filters as Garmin. Shot distances are metres.
- Clubs (ClubNames): every shot has clubId (the golfer's bag slot) and clubType (Arccos's code
  for the kind of club). Its name, first match wins: the host's "clubs" for the clubType; else
  the bag.json club with that clubId, whatever its isDeleted or endDate (a retired club keeps
  naming the rounds it played);
  else the default table (CLUB_TYPES) for the clubType; else none (clubId 0 or clubType 0,
  Arccos's "no club", or a code the table lacks: never a made-up name). From the bag: the clubType's name, then its make and model ("7 Iron · PING
  G425"), when the bag's clubType agrees with the shot's (else the shot's clubType names it,
  without make and model). The table names woods, irons and putters; hybrids and wedges
  (HYBRID_TYPES, WEDGE_TYPES) are "Hybrid" and "Wedge", since their codes don't tell a loft
  apart, unless a bag wedge's make or model gives its loft ("54° Wedge"). With a bag, two clubs
  of one name (a driver replaced, say) take the months they were used: "Driver (to 2024-12)",
  "Driver (from 2024-12)". A putt keeps a club only if it's a putter, and a putter only names a
  putt.
- Tee rating and slope: the round's tee (teeId) in the round's own course version
  (courseId, courseVersion), for the estimated index only. When that tee has no rating or no
  slope there, the newest other version of the same course that has a tee of the same name (case
  and spacing aside) with both lends them; pars never move. None anywhere: the round has none.

Courses
- Keyed like Garmin's (short_name, slugify, the course aliases; Arccos keys "arccos:<courseId>").
  An Arccos name is normalised first: GC/CC spelled out, "(TPC)" dropped, " - " as the variant,
  and a variant that repeats the club's name dropped.
- Par per hole: Garmin's course entry when the golfer played it on Garmin too; else the OSM par
  tags in the committed course seeds (m.COURSE_DIR/<slug>/) when they add up to the course's par
  (never the course-renderer's cache, which fills in night by night, so pars would change under published
  rounds); else inferred from the hole's length (median tee shot start to pin over the rounds
  there) and fitted to the course's par and each round's par for the holes it played. Stroke
  index unknown.

Dedupe (a golfer who used both apps on some rounds)
- An Arccos round is the same as a Garmin round when they start within MATCH_HOURS of each other
  and their shots' median positions are within MATCH_M (or, without Garmin shots, the same
  course). It merges when the strokes agree on at least MATCH_AGREE of the holes both scored; less
  is a conflict: the Garmin round is kept, the Arccos one dropped, and a warning names both.
- A merged round keeps Garmin's scorecard, times, tees and handicap; Arccos fills the holes Garmin
  left unscored and supplies a hole's shots when it has more of them than Garmin there (and both
  scored it the same; its firstPuttFt too, when both logged the same putts). Garmin's club names and club counts stay: a swing takes the club of the
  Garmin shot it pairs with, else none. It stays source "garmin", with also: ["arccos"]. No
  label on the page.
- The home course follows Garmin rounds only (Arccos ones break ties).

Estimated handicap index (estimated_history)
- A rolling WHS index over every complete, rated 18-hole round of either source, oldest first:
  differential = 113 / slope x (adjusted gross - rating), adjusted gross with net double bogey
  (par + 5 before there's an index); the index is the best 8 of the latest 20 differentials,
  with WHS's table for fewer. No PCC, no soft or hard cap; 9-hole and partial rounds don't count.
- A point (marked estimated) only from the EST_MIN_SCORES-th differential, only for an Arccos
  round, and never on a date that has a Garmin-derived point. The page never judges estimated
  points for milestones (engine lib/golfdata.mjs handicapMilestone).
- Sanity filter: a tee whose rating is more than TEE_RATING_OFF from the course's par, or whose
  slope is outside SLOPE_RANGE, is skipped (and counted).
"""
from __future__ import annotations

import json
import math
import re
import statistics
from datetime import datetime, timedelta, timezone
from pathlib import Path

CHIP_M = 40          # a non-putt starting this close to the pin is a chip
MATCH_HOURS = 3      # dedupe: start times within this
MATCH_M = 300        # dedupe: median shot positions within this
MATCH_AGREE = 0.8    # dedupe: share of common holes whose strokes agree
PAIR_M = 30          # merge: an Arccos swing takes the club of the Garmin shot starting this close
NEAR_COURSE_M = 1000  # a new Arccos course this close to a Garmin one with another key: warn (alias?)
PAR3_MAX_YD, PAR4_MAX_YD = 250, 470   # hole length -> par, men's tees (USGA guidance, rounded)
FIRST_PUTT_MAX_FT = 150   # a first putt farther than this from the pin is GPS or pin error: left out
FT = 1 / 0.3048

YD = 1 / 0.9144


def settings_of(settings: dict | None) -> dict:
    """A host's settings dict, with every missing key at its default: {"clubs": {"<clubType id>":
    "<name>", …} (default none), "zones": {zone: [standard UTC offset, US daylight saving?]},
    "state_zones": {state: zone}, "lon_zones": [[west, east, zone], …]}. Each given key replaces
    that table. A new dict: the module's defaults never change."""
    s = settings or {}
    return {
        "clubs": {int(k): str(v) for k, v in (s.get("clubs") or {}).items()},
        "zones": {z: (int(v[0]), bool(v[1])) for z, v in s["zones"].items()} if "zones" in s else dict(ZONES),
        "state_zones": dict(s["state_zones"]) if "state_zones" in s else dict(STATE_ZONES),
        "lon_zones": [(float(w), float(e), z) for w, e, z in s["lon_zones"]] if "lon_zones" in s else list(LON_ZONES),
    }


# ---------- clubs ----------

# Arccos clubType -> club name: arccos-api 0.7.0's CLUB_TYPE_NAMES (arccos/resources/clubs.py,
# MIT, © 2026 Paul Frederiksen; THIRD_PARTY.md), its short names spelled out. Arccos doesn't
# publish its codes. The woods, irons and putters agree with golfers' distances; the hybrid and
# wedge entries don't hold up (two "56" codes, and codes golfers use that it lacks), so those
# kinds stay generic: HYBRID_TYPES and WEDGE_TYPES, named "Hybrid" and "Wedge".
CLUB_TYPES = {
    1: "Driver", 2: "3 Wood", 3: "5 Wood", 4: "7 Wood", 5: "4 Iron", 6: "5 Iron", 7: "6 Iron", 8: "7 Iron",
    9: "8 Iron", 10: "9 Iron", 11: "Pitching Wedge", 12: "Putter", 13: "Sand Wedge", 14: "Lob Wedge",
    15: "Putter", 17: "3 Hybrid", 18: "4 Hybrid", 19: "5 Hybrid", 20: "6 Hybrid", 21: "7 Hybrid",
    43: "Approach Wedge", 44: "2 Iron", 45: "2 Hybrid", 46: "Driving Iron", 47: "Gap Wedge",
    48: "52° Wedge", 49: "54° Wedge", 50: "56° Wedge", 51: "58° Wedge", 52: "60° Wedge", 53: "56° Wedge",
    54: "3 Iron",
}
HYBRID_TYPES = {17, 18, 19, 20, 21, 35, 36, 45}
WEDGE_TYPES = {13, 14, 43, 47, 48, 49, 50, 51, 52, 53, 55}
WEDGE_LOFT = re.compile(r"\b(4[6-9]|5\d|6[0-4])(?!\d)\s*°?")   # a loft in a wedge's make or model


def type_name(club_type) -> str | None:
    """The default name for an Arccos clubType: the table's, "Hybrid" or "Wedge", else None."""
    try:
        t = int(club_type)
    except (TypeError, ValueError):
        return None
    return "Hybrid" if t in HYBRID_TYPES else "Wedge" if t in WEDGE_TYPES else CLUB_TYPES.get(t)


def club_kind(name: str) -> str:
    """The kind in a club's name, without its make and model or months: "7 Iron · PING G425" ->
    "7 Iron", "Driver (to 2024-12)" -> "Driver"."""
    return name.split(" · ")[0].split(" (")[0]


def _flag(v) -> bool:
    return v is True or str(v).upper() in ("T", "TRUE")


class ClubNames:
    """Shot -> club name for one export: the host's names, the bag, the default table (see the
    module docstring). `bag`: bag.json as Arccos sent it ({"clubs": [...]}, or the list)."""

    def __init__(self, overrides: dict[int, str], bag, rounds: list[dict]):
        self.overrides = overrides
        clubs = bag.get("clubs") if isinstance(bag, dict) else bag
        self.bag: dict[int, list[dict]] = {}
        for c in clubs if isinstance(clubs, list) else []:
            try:
                self.bag.setdefault(int(c["clubId"]), []).append(c)
            except (KeyError, TypeError, ValueError):
                continue
        self.months: dict[tuple, str] = {}   # (clubId, entry, clubType) -> "(to 2024-12)", for names two clubs share
        if self.bag:
            used: dict[tuple, list[str]] = {}
            names: dict[tuple, str] = {}
            for r in rounds:
                day = str(r.get("startTime") or "")[:10]
                for h in r.get("holes") or []:
                    for s in (h or {}).get("shots") or []:
                        key, name = self._from_bag(s, day)
                        if key and name:
                            used.setdefault(key, []).append(day)
                            names[key] = name
            by_name: dict[str, list[tuple]] = {}
            for key, name in names.items():
                by_name.setdefault(name, []).append(key)
            for name, keys in by_name.items():
                if len(keys) < 2:
                    continue
                span = {k: (min(used[k])[:7], max(used[k])[:7]) for k in keys}
                for k in keys:
                    a, b = span[k]
                    others = [span[o] for o in keys if o != k]
                    if all(b <= oa for oa, _ in others) and b < max(ob for _, ob in others):
                        self.months[k] = f" (to {b})"
                    elif all(a >= ob for _, ob in others) and a > min(oa for oa, _ in others):
                        self.months[k] = f" (from {a})"
                    else:
                        self.months[k] = f" ({a} – {b})" if a != b else f" ({a})"
                labels = [self.months[k] for k in keys]
                for k in keys:   # still alike (the same months): the bag slot tells them apart
                    if labels.count(self.months[k]) > 1:
                        self.months[k] += f" #{k[0]}"

    def _entry(self, club_id, day: str) -> dict | None:
        try:
            cands = self.bag.get(int(club_id)) or []
        except (TypeError, ValueError):
            return None
        if len(cands) > 1:   # a slot reused: the club in the bag that day, else its latest
            on = [c for c in cands if str(c.get("startDate") or "")[:10] <= day
                  and (not c.get("endDate") or day <= str(c["endDate"])[:10])]
            cands = on or sorted(cands, key=lambda c: str(c.get("startDate") or ""))
        return cands[-1] if cands else None

    def _from_bag(self, s: dict, day: str) -> tuple[tuple | None, str | None]:
        c = self._entry(s.get("clubId"), day)
        if c is None:
            return None, None
        t = s.get("clubType")
        name = type_name(t)
        if name is None:
            return None, None
        agree = str(c.get("clubType")) == str(t)
        mm = " ".join(str(c.get(k) or "").strip() for k in ("clubMakeOther", "clubModelOther")).strip() if agree else ""
        if agree and name == "Wedge" and (m := WEDGE_LOFT.search(mm)):
            name = f"{m.group(1)}° Wedge"
        return (int(s["clubId"]), id(c), str(t)), (f"{name} · {mm}" if mm else name)

    def __call__(self, s: dict, day: str) -> str | None:
        if str(s.get("clubId")) == "0":   # Arccos's "no club", whatever the clubType
            return None
        try:
            t = int(s.get("clubType"))
        except (TypeError, ValueError):
            t = None
        if t in self.overrides:
            return self.overrides[t]
        key, name = self._from_bag(s, day)
        if name:
            return name + self.months.get(key, "")
        return type_name(t)


# ---------- time ----------

def _nth_sunday(year: int, month: int, n: int) -> datetime:
    d = datetime(year, month, 1, tzinfo=timezone.utc)
    d += timedelta(days=(6 - d.weekday()) % 7)
    return d + timedelta(weeks=n - 1)


# zone -> (standard hours east of UTC, keeps US daylight saving time)
ZONES = {"eastern": (-5, True), "central": (-6, True), "mountain": (-7, True), "arizona": (-7, False),
         "pacific": (-8, True), "alaska": (-9, True), "hawaii": (-10, False)}
# US state -> zone (a state split between zones takes its main one)
STATE_ZONES = {
    **dict.fromkeys(["CT", "DE", "DC", "FL", "GA", "IN", "KY", "ME", "MD", "MA", "MI", "NH", "NJ", "NY", "NC", "OH",
                     "PA", "RI", "SC", "VT", "VA", "WV"], "eastern"),
    **dict.fromkeys(["AL", "AR", "IL", "IA", "KS", "LA", "MN", "MS", "MO", "NE", "ND", "OK", "SD", "TN", "TX", "WI"], "central"),
    **dict.fromkeys(["CO", "ID", "MT", "NM", "UT", "WY"], "mountain"),
    "AZ": "arizona", **dict.fromkeys(["CA", "NV", "OR", "WA"], "pacific"), "AK": "alaska", "HI": "hawaii",
}
# A course without a state: (west, east) longitude band, inclusive, -> zone.
LON_ZONES = [(-180.0, -150.0, "hawaii"), (-125.0, -114.0, "pacific")]


def utc_offset_h(zone: str, t: datetime, zones: dict | None = None) -> int:
    """Hours east of UTC at t. With US daylight saving, one more from 02:00 local on the second
    Sunday of March to 02:00 local on the first Sunday of November (US rules since 2007)."""
    std, dst = (ZONES if zones is None else zones)[zone]
    if not dst:
        return std
    on = _nth_sunday(t.year, 3, 2) + timedelta(hours=2 - std)          # 02:00 standard time
    off = _nth_sunday(t.year, 11, 1) + timedelta(hours=2 - (std + 1))  # 02:00 daylight time
    return std + 1 if on <= t < off else std


def zone_of(course: dict | None, lon: float | None, cfg: dict | None = None) -> str | None:
    """The course's zone: by its state when it has one, else (no state, or "") by longitude;
    None elsewhere. `cfg`: settings_of()'s tables (default: the module's)."""
    cfg = cfg or settings_of(None)
    state = (course or {}).get("state")
    if state:
        return cfg["state_zones"].get(state)
    if lon is None:
        return None
    return next((z for w, e, z in cfg["lon_zones"] if w <= lon <= e), None)


def parse_utc(s: str | None) -> datetime | None:
    if not s:
        return None
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def local_iso(t: datetime, zone: str, zones: dict | None = None) -> str:
    return t.astimezone(timezone(timedelta(hours=utc_offset_h(zone, t, zones)))).replace(microsecond=0).isoformat()


# ---------- names ----------

def normalise_name(name: str) -> str:
    """'Bayview GC - Old' -> 'Bayview Golf Club ~ Old' (Garmin's shape)."""
    n = re.sub(r"\s*\(TPC\)", "", name or "")
    n = re.sub(r"\bG&CC\b", "Golf & Country Club", n)
    n = re.sub(r"\bGC\b", "Golf Club", n)
    n = re.sub(r"\bCC\b", "Country Club", n)
    n = re.sub(r"\bMuni\b", "Municipal", n)
    base, sep, variant = n.partition(" - ")
    if sep:
        words = lambda s: set(re.findall(r"[a-z0-9]+", s.lower()))
        if words(variant) <= words(base):   # "Bayview GC - Bayview"
            return base.strip()
        return f"{base.strip()} ~ {variant.strip()}"
    return n.strip()


def course_key(m, raw_name: str, course_id) -> tuple[str, str]:
    """(slug, short) as the Garmin mapper would key this course."""
    short = m.short_name(normalise_name(raw_name))
    aliases = m.load_aliases()
    slug = aliases.get(f"arccos:{course_id}") or aliases.get(m.slugify(short)) or m.slugify(short)
    return slug, short


# ---------- geometry ----------

def _pt(lat, lon) -> list[float] | None:
    if lat is None or lon is None:
        return None
    return [round(float(lat), 6), round(float(lon), 6)]


def holes_of(r: dict) -> dict[int, dict]:
    holes = r.get("holes")
    if not isinstance(holes, list):   # a malformed reply: no holes, never a crash
        return {}
    return {int(h["holeId"]): h for h in holes if isinstance(h, dict) and h.get("holeId")}


def strokes_of(h: dict) -> int:
    return int(h.get("scoreOverride") or h.get("noOfShots") or 0)


def tee_to_pin_yd(h: dict) -> float | None:
    sh = h.get("shots") or []
    a, pin = (_pt(sh[0].get("startLat"), sh[0].get("startLong")) if sh else None), _pt(h.get("pinLat"), h.get("pinLong"))
    return None if not a or not pin else _metres(a, pin) * YD


def _first_putt_raw(h: dict) -> float | None:
    """Feet from the first putt's start to the pin: the last `putts` shots are putts, and the
    first of them must follow another shot (its start is where that shot ended). None without putts,
    a pin or the start."""
    putts = int(h.get("putts") or 0)
    sh = [s for s in h.get("shots") or [] if s.get("shouldIgnore") != "T"]
    if putts < 1 or len(sh) <= putts:
        return None
    a, pin = _pt(sh[-putts].get("startLat"), sh[-putts].get("startLong")), _pt(h.get("pinLat"), h.get("pinLong"))
    return None if not a or not pin else _metres(a, pin) * FT


def first_putt_ft(h: dict) -> float | None:
    """A hole's first-putt distance in feet (0.1), within FIRST_PUTT_MAX_FT; else None. Only the
    first putt is measured: Arccos places the later ones from a model (whole-foot distances)."""
    d = _first_putt_raw(h)
    return None if d is None or d > FIRST_PUTT_MAX_FT else round(d, 1)


def ft_far(h: dict) -> bool:
    d = _first_putt_raw(h)
    return d is not None and d > FIRST_PUTT_MAX_FT


def _metres(a, b) -> float:
    la = math.radians((a[0] + b[0]) / 2)
    return 6371000 * math.hypot(math.radians(b[0] - a[0]), math.radians(b[1] - a[1]) * math.cos(la))


# ---------- par ----------

def par_from_yards(yd: float) -> int:
    return 3 if yd <= PAR3_MAX_YD else 4 if yd <= PAR4_MAX_YD else 5


def fit_pars(yards: dict[int, float], constraints: list[tuple[list[int], int]], fill: list[int] = ()) -> tuple[dict[int, int], list]:
    """Pars from hole lengths, then moved one stroke at a time to meet each (holes, par total)
    constraint: the hole nearest its threshold in the needed direction. `fill`: holes without a
    length, par 4 to start and the first to move (their length is unknown). Returns (pars, unmet)."""
    pars = {n: (4 if n in fill else par_from_yards(y)) for n, y in yards.items()}
    for _ in range(40):
        unmet = [(hs, t) for hs, t in constraints if all(n in pars for n in hs) and sum(pars[n] for n in hs) != t]
        if not unmet:
            break
        hs, t = unmet[0]
        if abs(sum(pars[n] for n in hs) - t) > max(3, len(hs) // 3, sum(1 for n in hs if n in fill)):
            break   # too far off to be a threshold question
        up = sum(pars[n] for n in hs) < t
        cand = [n for n in hs if (pars[n] < 5 if up else pars[n] > 3)]
        if not cand:
            break
        edge = lambda n: (PAR3_MAX_YD if pars[n] == 3 else PAR4_MAX_YD) if up else (PAR3_MAX_YD if pars[n] == 4 else PAR4_MAX_YD)
        n = min(cand, key=lambda n: (n not in fill, abs(yards[n] - edge(n)), n))
        pars[n] += 1 if up else -1
    unmet = [(hs, t) for hs, t in constraints if all(n in pars for n in hs) and sum(pars[n] for n in hs) != t]
    return pars, unmet


def osm_pars(m, slug: str, n: int) -> list[int] | None:
    """Par tags of OSM golf=hole ways 1..n from the committed course seeds, or None."""
    # Only the committed seeds (m.COURSE_DIR/<slug>/): never the course-renderer's cache, which fills in as
    # nights render, so pars would change under published rounds.
    for d in [m.COURSE_DIR / slug]:
        for f in sorted(d.glob("*-osm.json")) if d.is_dir() else []:
            try:
                got = {}
                for e in m.load(f).get("elements") or []:
                    t = e.get("tags") or {}
                    if t.get("golf") == "hole" and str(t.get("ref", "")).isdigit() and str(t.get("par", "")).isdigit():
                        got.setdefault(int(t["ref"]), int(t["par"]))
                if all(k in got for k in range(1, n + 1)):
                    return [got[k] for k in range(1, n + 1)]
            except Exception:
                continue
    return None


# ---------- loading ----------

def load_export(d: Path) -> tuple[list[dict], dict, dict, object]:
    """(rounds, {roundId: list row}, {(courseId, version): course}, bag.json or None)."""
    rounds, courses = [], {}
    seen = set()
    for p in sorted(d.glob("round-*.json")) + sorted(d.glob("round_*.json")):   # ours, arccos-export's
        try:
            r = json.loads(p.read_text())
        except Exception:
            continue
        if r.get("roundId") in seen:
            continue
        seen.add(r.get("roundId"))
        rounds.append(r)
    for p in sorted(d.glob("course-*.json")):
        try:
            c = json.loads(p.read_text())
            courses[(int(c["courseId"]), int(c["courseVersion"]))] = c
        except Exception:
            continue
    try:
        rows = {int(r["roundId"]): r for r in json.loads((d / "rounds.json").read_text())}
    except Exception:
        rows = {}
    try:
        bag = json.loads((d / "bag.json").read_text())
    except Exception:
        bag = None
    return rounds, rows, courses, bag


# ---------- the map ----------

def build_courses(m, rounds: list[dict], rows: dict, courses_raw: dict, garmin_courses: dict) -> tuple[dict, dict]:
    """Course entries for the Arccos-only courses, and {roundId: slug} for every usable round."""
    by_slug: dict[str, list[dict]] = {}
    slug_of: dict[int, str] = {}
    for r in rounds:
        try:
            slug, _ = course_key(m, r.get("courseName") or "", r.get("courseId"))
        except Exception:
            continue
        slug_of[int(r["roundId"])] = slug
        by_slug.setdefault(slug, []).append(r)
    out = {}
    for slug, rs in by_slug.items():
        if slug in garmin_courses:
            continue
        rs = sorted(rs, key=lambda r: r.get("startTime") or "")
        latest = rs[-1]
        c = courses_raw.get((int(latest["courseId"]), int(latest["courseVersion"]))) or {}
        n = int(c.get("noOfHoles") or max([18] + [k for r in rs for k in holes_of(r)]))
        n = 9 if n <= 9 else 18
        where = f"Arccos course {slug}"
        pars = osm_pars(m, slug, n)
        if pars and c.get("mensPar") and sum(pars) != int(c["mensPar"]):
            pars = None   # fetch-course fills a missing tag with 4: only a set that adds up counts
        how = "osm"
        if not pars:
            how = "inferred"
            per_hole: dict[int, list[float]] = {}
            for r in rs:
                for k, h in holes_of(r).items():
                    y = tee_to_pin_yd(h)
                    if y and k <= n:
                        per_hole.setdefault(k, []).append(y)
            yards = {k: statistics.median(v) for k, v in per_hole.items()}
            known = max((k for k in range(1, n + 1) if all(j in yards for j in range(1, k + 1))), default=0)
            if known < 9:
                m.warn(where, f"hole lengths for only {known} holes in a row; course left out")
                continue
            fill = []   # holes never played: par 4, then fitted to the course's par below
            if known < n:
                total_known = c.get("mensPar") and int(c.get("noOfHoles") or 0) == n
                if total_known and sum(1 for k in range(1, n + 1) if k not in yards) <= 9:
                    fill = [k for k in range(1, n + 1) if k not in yards]
                else:
                    n = 9
            yards = {k: yards.get(k, 0.0) for k in range(1, n + 1)}
            cons = []
            if c.get("mensPar") and int(c.get("noOfHoles") or 0) == n:
                cons.append((list(range(1, n + 1)), int(c["mensPar"])))
            for r in rs:
                row = rows.get(int(r["roundId"])) or {}
                played = sorted(k for k in holes_of(r) if k <= n)
                if row.get("par") and played and max(holes_of(r)) <= n:
                    cons.append((played, int(row["par"])))
            fitted, unmet = fit_pars(yards, cons, fill)
            if fill:
                m.warn(where, f"holes {fill} never played: par estimated to fit the course's par {c.get('mensPar')}")
            if unmet:
                m.warn(where, f"inferred pars miss {len(unmet)} par totals (e.g. {sum(fitted[k] for k in unmet[0][0])} for {unmet[0][1]})")
            pars = [fitted[k] for k in range(1, n + 1)]
        tee = next((t.get("name") for t in c.get("courseTees") or [] if t.get("teeId") == latest.get("teeId")), None)
        name = normalise_name(latest.get("courseName") or slug)
        loc = _pt(c.get("latitude"), c.get("longitude"))
        if not loc:
            pts = [_pt(s.get("startLat"), s.get("startLong")) for r in rs for h in holes_of(r).values() for s in h.get("shots") or []]
            pts = [p for p in pts if p]
            loc = [round(statistics.median(p[0] for p in pts), 6), round(statistics.median(p[1] for p in pts), 6)] if pts else None
        if not loc:
            m.warn(where, "no location; course left out")
            continue
        out[slug] = {"name": name.replace(" ~ ", " – "), "short": m.short_name(name), "location": loc,
                     **({"tees": tee} if tee else {}), "osm": (m.COURSE_DIR / slug).is_dir(),
                     "holes": [{"par": p} for p in pars], "_par": how, "_state": c.get("state")}
        for gslug, gc in ([] if f"arccos:{latest.get('courseId')}" in m.load_aliases() else garmin_courses.items()):
            if gc.get("location") and m.metres(gc["location"], loc) <= NEAR_COURSE_M:
                m.warn(where, f"within {NEAR_COURSE_M} m of Garmin course {gslug}: the same course? (course-aliases.json, arccos:{latest.get('courseId')})")
                break
    return out, slug_of


def _rated(tee: dict | None) -> dict | None:
    t = tee or {}
    return {"rating": float(t["rating"]), "slope": int(t["slope"])} if t.get("rating") and t.get("slope") else None


def _tee_name(name) -> str:
    return " ".join(str(name or "").split()).casefold()


def tee_rating(r: dict, courses_raw: dict) -> tuple[dict | None, bool]:
    """(rating and slope of the round's tee, borrowed?). The round's own course version first;
    when its tee has no rating or no slope there, the newest other version of the course with a
    tee of the same name (case and spacing aside) that has both. Never invented."""
    cid, ver = int(r["courseId"]), int(r["courseVersion"])
    tee = next((t for t in (courses_raw.get((cid, ver)) or {}).get("courseTees") or [] if t.get("teeId") == r.get("teeId")), None)
    own = _rated(tee)
    if own or not tee or not _tee_name(tee.get("name")):
        return own, False
    for v in sorted((v for c, v in courses_raw if c == cid and v != ver), reverse=True):
        for t in courses_raw[(cid, v)].get("courseTees") or []:
            if _tee_name(t.get("name")) == _tee_name(tee["name"]) and _rated(t):
                return _rated(t), True
    return None, False


def map_round(m, r: dict, row: dict, slug: str, course: dict, courses_raw: dict, dropped: dict,
              cfg: dict | None = None, clubs: ClubNames | None = None) -> dict:
    """One Arccos round -> a golf.json round (with _utc, _centre, _arccos). Raises m.Skip.
    `cfg`: settings_of(); `clubs`: the export's ClubNames (default: no bag, the host's clubs)."""
    cfg = cfg or settings_of(None)
    clubs = clubs or ClubNames(cfg["clubs"], None, [])
    if r.get("isEnded") != "T" or r.get("shouldIgnore") == "T" or row.get("isDeleted") == "T":
        raise m.Skip("arccos_unfinished")
    pars = [h["par"] for h in course["holes"]]
    holes_by_n = {k: h for k, h in holes_of(r).items() if strokes_of(h) > 0 and h.get("shouldIgnore") != "T"}
    if any(k > len(pars) for k in holes_by_n):
        raise m.Skip("arccos_holes_mismatch")
    partial = False
    if all(n in holes_by_n for n in range(1, len(pars) + 1)):
        n_holes = len(pars)
    elif len(pars) >= 9 and all(n in holes_by_n for n in range(1, 10)) and (
            len(pars) == 9 or 2 * sum(1 for n in range(10, len(pars) + 1) if n in holes_by_n) < len(pars) - 9):
        n_holes = 9
    elif 2 * sum(1 for n in range(1, len(pars) + 1) if n in holes_by_n) >= len(pars):
        n_holes, partial = len(pars), True
    else:
        raise m.Skip("incomplete")

    craw = courses_raw.get((int(r["courseId"]), int(r["courseVersion"])))
    first = next((s for h in holes_by_n.values() for s in h.get("shots") or []), None)
    zone = zone_of(craw, (craw or {}).get("longitude") or (first or {}).get("startLong"), cfg)
    t0, t1 = parse_utc(r.get("startTime")), parse_utc(r.get("endTime"))
    if not zone or not t0:
        raise m.Skip("timezone" if t0 else "malformed")
    start = local_iso(t0, zone, cfg["zones"])
    where = f"{start[:10]} {course.get('short') or slug} (Arccos {r['roundId']})"

    holes = []
    for n in range(1, n_holes + 1):
        h = holes_by_n.get(n)
        if h is None:
            holes.append(None)
            continue
        e = {"strokes": strokes_of(h)}
        if h.get("putts") is not None:
            e["putts"] = int(h["putts"])
        e["penalties"] = sum(int(s.get("noOfPenalties") or 0) for s in h.get("shots") or [])
        ft = first_putt_ft(h)
        if ft is not None:
            e["firstPuttFt"] = ft
        elif ft_far(h):
            dropped["far_first_putts"] = dropped.get("far_first_putts", 0) + 1
        holes.append(e)
    rnd = {"id": f"{start[:10]}-{slug}", "course": slug, "source": "arccos", "start": start, "holes": holes}
    tee = next((t.get("name") for t in (craw or {}).get("courseTees") or [] if t.get("teeId") == r.get("teeId")), None)
    if tee:
        rnd["tees"] = tee
    if t1:
        span = (t1 - t0).total_seconds() / 3600
        if 0 < span <= m.RESAVED_HOURS:
            rnd["end"] = local_iso(t1, zone, cfg["zones"])
        else:
            m.warn(where, f"ends {span:.1f} h after its start; end left out (the clock counts from the start)")
    if partial:
        rnd["partial"] = True

    # Shots, in play order, per hole.
    raw = []   # (hole, shot dict, from, to)
    per_hole_kept: dict[int, int] = {}
    for n in range(1, n_holes + 1):
        h = holes_by_n.get(n)
        if not h:
            continue
        sh = [s for s in h.get("shots") or [] if s.get("shouldIgnore") != "T"]
        pin = _pt(h.get("pinLat"), h.get("pinLong"))
        putts = int(h.get("putts") or 0)
        for i, s in enumerate(sh):
            a = _pt(s.get("startLat"), s.get("startLong"))
            b = _pt(s.get("endLat"), s.get("endLong")) or (pin if i == len(sh) - 1 else None)
            if not a or not b:
                dropped["malformed_shots"] = dropped.get("malformed_shots", 0) + 1
                continue
            if i == 0:
                kind = "tee"
            elif i >= len(sh) - putts:
                kind = "putt"
            elif pin and _metres(a, pin) <= CHIP_M:
                kind = "chip"
            else:
                kind = "approach"
            nxt_putt = i + 1 < len(sh) and i + 1 >= len(sh) - putts
            if i == len(sh) - 1:
                lie = "hole"
            elif nxt_putt or kind == "putt":
                lie = "green"
            elif i == 0 and pars[n - 1] >= 4:
                hit = h.get("isFairWayUser") if h.get("isFairWayUser") is not None else h.get("isFairWay") == "T"
                left = h.get("isFairWayLeftUser") if h.get("isFairWayLeftUser") is not None else h.get("isFairWayLeft") == "T"
                right = h.get("isFairWayRightUser") if h.get("isFairWayRightUser") is not None else h.get("isFairWayRight") == "T"
                lie = "fairway" if hit else "rough" if (left or right) else "unknown"
            else:
                lie = "unknown"
            shot = {"hole": n, "type": kind, "from": a, "to": b, "lie": lie}
            club = clubs(s, str(r.get("startTime") or "")[:10])
            if club and (kind == "putt") == (club_kind(club) == "Putter"):
                shot["club"] = club
            raw.append((n, shot, s))
            if i > 0:   # a later shot's penalty: an explicit drop where the next shot starts
                for _ in range(int(s.get("noOfPenalties") or 0)):
                    raw.append((n, {"hole": n, "type": "penalty", "from": b, "to": b}, None))
    shots = []
    if raw:
        pts = [p for _, x, _ in raw for p in (x["from"], x["to"])]
        centre = [statistics.median(p[0] for p in pts), statistics.median(p[1] for p in pts)]
        lines = m.osm_hole_lines(slug)
        hole_lines: dict[int, list] = {}
        for n, x, _ in raw:
            if n not in hole_lines:
                hole_lines[n] = lines if lines and m.line_dist(x["from"], lines) <= m.HOLE_LINE_NEAR_M else []
        for n, x, s in raw:
            hl = hole_lines[n]
            if not (m.on_course(x["from"], centre, hl) and m.on_course(x["to"], centre, hl)):
                dropped["off_course_shots"] = dropped.get("off_course_shots", 0) + 1
                continue
            shots.append(x)
        rnd["_centre"] = centre
    if shots:
        rnd["shots"] = shots
        drives = [(s, x) for n, x, s in raw if x in shots and x["type"] == "tee" and pars[n - 1] >= 4 and isinstance((s or {}).get("distance"), (int, float))]
        if drives:
            s, x = max(drives, key=lambda t: t[0]["distance"])
            rnd["longestDrive"] = {"yards": round(s["distance"] * YD), "hole": x["hole"]}
        counts = clubs_of(shots)
        if counts:
            rnd["clubs"] = counts
    whs, borrowed = tee_rating(r, courses_raw)
    if whs:
        rnd["_whs"] = whs
        if borrowed:
            dropped["arccos_tee_rating_borrowed"] = dropped.get("arccos_tee_rating_borrowed", 0) + 1
    rnd["_utc"] = t0.timestamp()
    rnd["_arccos"] = {"id": r["roundId"], "fairways": {n: h for n, h in holes_by_n.items() if n <= n_holes}}
    return rnd


def clubs_of(shots: list[dict]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for s in shots:
        if s.get("type") not in ("putt", "penalty", "drop") and s.get("club"):
            counts[s["club"]] = counts.get(s["club"], 0) + 1
    return dict(sorted(counts.items(), key=lambda kv: -kv[1]))


def rounds(m, d: Path, garmin_courses: dict, dropped: dict, settings: dict | None = None) -> tuple[list[dict], dict]:
    """(Arccos rounds, course entries for courses only Arccos has). `settings`: the host's
    (settings_of()), for this call only."""
    cfg = settings_of(settings)
    raw, rows, courses_raw, bag = load_export(d)
    clubs = ClubNames(cfg["clubs"], bag, raw)
    new_courses, slug_of = build_courses(m, raw, rows, courses_raw, garmin_courses)
    out = []
    for r in raw:
        rid = int(r.get("roundId") or 0)
        slug = slug_of.get(rid)
        course = garmin_courses.get(slug) or new_courses.get(slug)
        if not course:
            dropped["arccos_no_course"] = dropped.get("arccos_no_course", 0) + 1
            m.SKIPPED.append((f"arccos:{rid}", "arccos_no_course"))
            continue
        try:
            out.append(map_round(m, r, rows.get(rid) or {}, slug, course, courses_raw, dropped, cfg, clubs))
        except m.Skip as e:
            dropped[str(e)] = dropped.get(str(e), 0) + 1
            m.SKIPPED.append((f"arccos:{rid}", str(e)))
        except Exception as e:   # never fail the whole map on one round
            dropped["malformed"] = dropped.get("malformed", 0) + 1
            m.SKIPPED.append((f"arccos:{rid}", "malformed"))
            m.warn(f"Arccos {rid}", f"skipped: {type(e).__name__}: {e}")
    return out, new_courses


# ---------- dedupe ----------

def _epoch(iso: str) -> float:
    return datetime.fromisoformat(iso).timestamp()


def merge(m, garmin: list[dict], arccos: list[dict], dropped: dict) -> list[dict]:
    """Merge Arccos rounds into the Garmin ones in place; returns the Arccos rounds left to add."""
    keep = []
    for a in arccos:
        cands = []
        for g in garmin:
            if g.get("source") != "garmin" or abs(_epoch(g["start"]) - a["_utc"]) > MATCH_HOURS * 3600:
                continue
            if g.get("_centre") and a.get("_centre"):
                if m.metres(g["_centre"], a["_centre"]) > MATCH_M:
                    continue
            elif g["course"] != a["course"]:
                continue
            cands.append(g)
        if not cands:
            keep.append(a)
            continue
        g = min(cands, key=lambda g: abs(_epoch(g["start"]) - a["_utc"]))
        common = [i for i in range(min(len(g["holes"]), len(a["holes"]))) if g["holes"][i] and a["holes"][i]]
        agree = sum(g["holes"][i]["strokes"] == a["holes"][i]["strokes"] for i in common)
        where = f"{g['start'][:10]} {g['course']} (Arccos {a['_arccos']['id']})"
        if common and agree < MATCH_AGREE * len(common):
            m.warn(where, f"conflict with the Garmin round at the same time: strokes agree on {agree} of {len(common)} holes; kept Garmin's, dropped Arccos's")
            dropped["arccos_conflict"] = dropped.get("arccos_conflict", 0) + 1
            continue
        merge_one(g, a)
        dropped["arccos_merged"] = dropped.get("arccos_merged", 0) + 1
    return keep


def i_ok(g: dict, a: dict, h: int) -> bool:
    """Both scored hole h with the same strokes, and the same penalties where Garmin's card has
    them (so Arccos's shots tell Garmin's card's story)."""
    gh = g["holes"][h - 1] if h <= len(g["holes"]) else None
    ah = a["holes"][h - 1] if h <= len(a["holes"]) else None
    return bool(gh and ah and gh["strokes"] == ah["strokes"]
                and gh.get("penalties") in (None, ah.get("penalties")))


def merge_one(g: dict, a: dict) -> None:
    """Garmin's scorecard wins; Arccos fills unscored holes, and supplies a hole's shots when it
    has more of them there and both scored the hole the same (else the shots and the card
    would disagree). Garmin's club names win too (Arccos ids can't tell wedges apart): an Arccos swing on a hole Garmin scored takes the club of the Garmin shot it
    pairs with (starts within PAIR_M), else none; putts and the holes Arccos filled keep its own."""
    n = len(g["holes"])
    filled = set()
    for i in range(n):
        if g["holes"][i] is None and i < len(a["holes"]) and a["holes"][i]:
            g["holes"][i] = dict(a["holes"][i])
            filled.add(i + 1)
    if g.get("partial") and all(g["holes"]):
        g.pop("partial")
    gs, as_ = g.get("shots") or [], [s for s in a.get("shots") or [] if s["hole"] <= n]
    shots, took = [], False
    for h in range(1, n + 1):
        mine = [s for s in gs if s["hole"] == h]
        theirs = [dict(s) for s in as_ if s["hole"] == h]
        if i_ok(g, a, h) and len(theirs) > len(mine):
            if h not in filled:
                free = [s for s in mine if s.get("type") not in ("putt", "penalty", "drop")]
                for s in theirs:
                    if s["type"] in ("putt", "penalty", "drop"):
                        continue
                    pair = min(free, key=lambda x: _metres(x["from"], s["from"]), default=None)
                    if pair and _metres(pair["from"], s["from"]) <= PAIR_M:
                        free.remove(pair)
                        if pair.get("club"):
                            s["club"] = pair["club"]
                        else:
                            s.pop("club", None)
                    else:
                        s.pop("club", None)
            shots += theirs
            took = True
            gh, ah = g["holes"][h - 1], a["holes"][h - 1]
            if h not in filled and "firstPuttFt" in ah and gh.get("putts") == ah.get("putts"):
                gh["firstPuttFt"] = ah["firstPuttFt"]   # (its putts are Arccos's putt shots)
            if g["holes"][h - 1].get("penalties") is None and a["holes"][h - 1].get("penalties") is not None:
                g["holes"][h - 1]["penalties"] = a["holes"][h - 1]["penalties"]   # Garmin's card had none
        else:
            shots += mine
    if took:
        g["shots"] = shots
        if not g.get("clubs"):   # Garmin's counts stay; only a round without them takes these
            counts = clubs_of(shots)
            if counts:
                g["clubs"] = counts
        if a.get("longestDrive") and a["longestDrive"]["yards"] > (g.get("longestDrive") or {}).get("yards", 0):
            g["longestDrive"] = a["longestDrive"]
    if took or filled:
        g["also"] = sorted(set(g.get("also") or []) | {"arccos"})


# ---------- estimated handicap index ----------

def whs_index(diffs: list[float]) -> float | None:
    """The WHS index from the most recent differentials (at most 20), with its table for fewer."""
    d = sorted(diffs[-20:])
    n = len(d)
    if n < 3:
        return None
    use, adj = {3: (1, -2.0), 4: (1, -1.0), 5: (1, 0), 6: (2, -1.0), 7: (2, 0), 8: (2, 0)}.get(n, (0, 0))
    if not use:
        use = 3 if n <= 11 else 4 if n <= 14 else 5 if n <= 16 else 6 if n <= 18 else 7 if n == 19 else 8
    return min(54.0, round(sum(d[:use]) / use + adj, 1))


def adjusted_gross(holes: list[dict], pars: list[int], si: list[int] | None, ch: int | None) -> int:
    """Net double bogey per hole: par + 2 + strokes received (par + 5 before there's an index).
    Strokes go by the stroke index where the course has one, else to the longer-par holes first
    then by number (an approximation: Arccos has no stroke index)."""
    if ch is None:
        return sum(min(h["strokes"], p + 5) for h, p in zip(holes, pars))
    n = len(pars)
    order = sorted(range(n), key=lambda i: (si[i], i)) if si and len(si) == n and all(si) else \
        sorted(range(n), key=lambda i: (-pars[i], i))
    got = [ch // n] * n
    for i in order[:ch % n]:
        got[i] += 1
    return sum(min(h["strokes"], p + 2 + max(0, k)) for h, p, k in zip(holes, pars, got))


EST_MIN_SCORES = 8      # plot an estimated point only from this many differentials (the 3-7 table swings)
TEE_RATING_OFF = 10     # a tee rating further than this from the course's par is a data error ...
SLOPE_RANGE = (55, 155)  # ... as is a slope outside WHS's range (an export can carry 55/55)


def estimated_history(rounds: list[dict], courses: dict, covered: set[str]) -> tuple[list[dict], int]:
    """Index points for the Arccos rounds on dates without a Garmin-derived point (`covered`: the
    dates that have one), from a rolling WHS index over every complete 18-hole round with a tee
    rating and slope, of either source, oldest first: differential = 113 / slope x (adjusted
    gross - rating). No PCC and no soft or hard cap; 9-hole and partial rounds don't count. Each
    point is the index after that round, marked estimated, once there are EST_MIN_SCORES
    differentials. So the line runs before Garmin's first point and through any stretch played
    only with Arccos. A tee whose rating or
    slope fails the sanity bounds is skipped. Returns (points, tees skipped)."""
    diffs, out, index, skipped = [], [], None, 0
    for r in sorted(rounds, key=lambda r: r["start"]):
        w = r.get("_whs")
        c = courses.get(r["course"]) or {}
        pars = [h["par"] for h in c.get("holes") or []]
        if not w or r.get("partial") or len(r["holes"]) != 18 or len(pars) != 18 or not all(r["holes"]):
            continue
        if abs(w["rating"] - sum(pars)) > TEE_RATING_OFF or not SLOPE_RANGE[0] <= w["slope"] <= SLOPE_RANGE[1]:
            skipped += 1
            continue
        ch = None if index is None else round(index * w["slope"] / 113 + (w["rating"] - sum(pars)))
        si = r.get("handicaps") or [h.get("handicap") for h in c["holes"]]
        ags = adjusted_gross(r["holes"], pars, si, ch)
        diffs.append(round(113 / w["slope"] * (ags - w["rating"]), 1))
        index = whs_index(diffs)
        if (index is not None and len(diffs) >= EST_MIN_SCORES and r.get("source") == "arccos"
                and r["start"][:10] not in covered):
            out.append({"date": r["start"][:10], "index": index, "estimated": True})
    return out, skipped


# ---------- dispersion input ----------

def dispersion_records(rnds: list[dict], courses: dict) -> list[tuple]:
    """(sid, year, course key, hole, par, fairway outcome, pin, [(kind, club, from, to)]) per hole of
    each Arccos round, in the shape the Garmin mapper's dispersion() reads Garmin's."""
    out = []
    for r in rnds:
        pars = [h["par"] for h in courses[r["course"]]["holes"]]
        for n, h in r["_arccos"]["fairways"].items():
            par = pars[n - 1] if n <= len(pars) else 4
            hit = h.get("isFairWayUser") if h.get("isFairWayUser") is not None else h.get("isFairWay") == "T"
            left = h.get("isFairWayLeftUser") if h.get("isFairWayLeftUser") is not None else h.get("isFairWayLeft") == "T"
            right = h.get("isFairWayRightUser") if h.get("isFairWayRightUser") is not None else h.get("isFairWayRight") == "T"
            fw = None if par < 4 else "HIT" if hit else "LEFT" if left else "RIGHT" if right else None
            pin = _pt(h.get("pinLat"), h.get("pinLong"))
            shots = [("TEE" if s["type"] == "tee" else "APPROACH", club_kind(s.get("club") or ""), s["from"], s["to"])
                     for s in r.get("shots") or [] if s["hole"] == n and s["type"] not in ("putt", "penalty", "chip")]
            out.append((f"arccos:{r['_arccos']['id']}", r["start"][:4], f"a:{r['course']}", n, par, fw, pin, shots))
    return out


# ---------- standalone ----------

def convert(export_dir, settings: dict | None = None) -> dict:
    """golf.json (schema 2) from a raw Arccos export alone, with no Garmin rounds: the folder
    arccos-export writes (round-<roundId>.json, course-<courseId>-<courseVersion>.json and
    rounds.json, Arccos's replies unchanged, and bag.json if pulled). `settings`: optional, as for
    settings_of(), for this call only (none: the defaults, whatever an earlier call passed). The
    Garmin mapper's own settings (course aliases and seeds, player) apply as set on that module.
    The result keeps the mapper's "_dropped" counts; drop every top-level "_" key before
    publishing."""
    import os
    import tempfile
    from ..garmin import mapper as gm
    with tempfile.TemporaryDirectory() as t:
        raw = Path(t)
        for sub in ("scorecard", "shots"):
            (raw / sub).mkdir()
        (raw / "summary.json").write_text('{"scorecardSummaries": []}')
        (raw / "clubtypes.json").write_text("[]")
        (raw / "clubs.json").write_text("[]")
        (raw / "stats.json").write_text("{}")
        os.symlink(Path(export_dir).resolve(), raw / "arccos")
        saved = gm.CACHE
        gm.CACHE = raw
        try:
            return gm.build(arccos=settings or {})
        finally:
            gm.CACHE = saved


if __name__ == "__main__":
    # python -m season_sketch.providers.arccos.mapper <export dir> [OUT.json] [--settings arccos.json]
    import sys
    args = sys.argv[1:]
    cfg = None
    if "--settings" in args:
        i = args.index("--settings")
        cfg = json.loads(Path(args[i + 1]).read_text())
        del args[i:i + 2]
    data = convert(Path(args[0]), cfg)
    dropped = data.pop("_dropped", {})
    data = {k: v for k, v in data.items() if not k.startswith("_")}
    text = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    if len(args) > 1:
        Path(args[1]).write_text(text)
    else:
        sys.stdout.write(text)
    print(json.dumps({"rounds": len(data["rounds"]), "courses": len(data["courses"]), "dropped": dropped}), file=sys.stderr)
