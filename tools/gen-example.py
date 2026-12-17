#!/usr/bin/env python3
"""Write examples/rounds-shots.json: three made-up seasons of a fictional golfer, with shot GPS.

    python3 tools/gen-example.py [--out FILE] [--summary]

"Sam Sample" is invented, and so is every score and shot. The courses are real: each shot is
placed on the course's OpenStreetMap geometry, bundled under engine/course/<slug>/ (ODbL; see
each NOTICE.md), so the example builds offline and its holes draw on the real map. A shot isn't
where anyone's ball went.

The model, in short:
- Skill drifts from about an 18 to a 14 Handicap Index over 2024-2026; each round has its own
  form. Hole scores are drawn from it, harder on longer holes and on harder courses.
- The Handicap Index is computed from the rounds (WHS: best 8 of the last 20 differentials),
  seeded with 20 earlier rounds that aren't in the file.
- Shots follow each hole's line: a tee shot with dispersion (now and then a hook or a slice),
  approaches toward the green, chips when the green was missed, putts to a pin set on the green.
  Lies come from the OSM polygons. A few holes have a water or out-of-bounds penalty.
- The last round (Chambers Bay, 13 December 2026) is fixed so its best hole is 15 and its worst
  18: the holes whose elevation and imagery are bundled, so its 3D holes need no download.

Deterministic: the same code writes the same file (seeded random, no clock).
"""
from __future__ import annotations

import argparse
import json
import math
import random
import statistics
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from season_sketch.holes import slugify  # noqa: E402  (the same slug the build uses)

ROOT = Path(__file__).resolve().parents[1]
SEED_DIR = ROOT / "engine" / "course"
SEED = 20261216

# The courses: real places, a made-up golfer. The OSM hole lines start at the back tees (each
# card is 7,000-7,600 yards), so the tee is the back tee, and its rating and slope are round,
# plausible numbers for that length, not the courses' published ratings. Pars and lengths come from
# OpenStreetMap (each hole's par tag and line), not the official card.
COURSES = {
    "chambers-bay": dict(name="Chambers Bay", short="Chambers Bay", tz="America/Los_Angeles",
                         location=(47.2005, -122.5715), tee="Chambers", rating=76.0, slope=141),
    "edgewood-tahoe": dict(name="Edgewood Tahoe Golf Course", short="Edgewood Tahoe", tz="America/Los_Angeles",
                           location=(38.9665, -119.9405), tee="Black", rating=75.0, slope=140),
    "tpc-scottsdale": dict(name="TPC Scottsdale Stadium Course", short="TPC Scottsdale", tz="America/Phoenix",
                           location=(33.6420, -111.9110), tee="TPC", rating=74.6, slope=138),
    "tpc-sawgrass": dict(name="TPC Sawgrass Players Stadium Course", short="TPC Sawgrass", tz="America/New_York",
                         location=(30.1980, -81.3945), tee="TPC", rating=75.8, slope=145),
    "st-andrews-old": dict(name="The Old Course, St Andrews", short="St Andrews Old", tz="Europe/London",
                           location=(56.3480, -2.8120), tee="Championship", rating=74.0, slope=134),
}
HOME = "chambers-bay"
# Per course, hole number -> the OSM way to play, where the map's nearest way is another course's.
WAYS: dict = {}
# Per course, hole number -> (par, metres) for a hole the map lacks (no shots there).
CARD_FILL: dict = {}

# Trips away from home: (date, course, local tee time).
TRIPS = [
    ("2024-03-09", "tpc-scottsdale", "08:20"), ("2024-03-10", "tpc-scottsdale", "07:50"),
    ("2024-08-17", "edgewood-tahoe", "10:40"),
    ("2025-04-26", "tpc-sawgrass", "08:30"),
    ("2025-07-19", "edgewood-tahoe", "09:10"),
    ("2025-09-20", "st-andrews-old", "11:30"),
    ("2026-03-14", "tpc-scottsdale", "08:00"), ("2026-03-15", "tpc-scottsdale", "07:40"),
    ("2026-04-25", "tpc-sawgrass", "09:00"),
    ("2026-08-08", "edgewood-tahoe", "08:50"),
]
ROUNDS_PER_YEAR = {2024: 38, 2025: 42, 2026: 41}
LAST = ("2026-12-13", HOME, "09:20")
# The last round's best and worst holes: the ones whose elevation and imagery are bundled.
LAST_BEST, LAST_WORST = 15, 18
SKILL = [(date(2024, 1, 1), 19.6), (date(2025, 1, 1), 17.6), (date(2025, 9, 1), 15.8), (date(2026, 12, 31), 16.2)]

YD = 1.09361
# Full-swing clubs and their typical total distance in metres for this golfer.
# The most any shot with a club may travel (metres): the generator asserts it.
CLUB_MAX = {"Driver": 265, "3 Wood": 235, "4 Hybrid": 205, "5 Iron": 190, "6 Iron": 180, "7 Iron": 170, "8 Iron": 160,
            "9 Iron": 150, "Pitching Wedge": 135, "Gap Wedge": 120, "Sand Wedge": 100, "Lob Wedge": 75}
PUTT_MAX = 30   # metres: a putt starts on the green
REACH = 175     # what a fair full shot after the tee covers, for counting the shots a hole needs
CLUBS = [("Driver", 205), ("3 Wood", 185), ("4 Hybrid", 165), ("5 Iron", 152), ("6 Iron", 143), ("7 Iron", 134),
         ("8 Iron", 125), ("9 Iron", 115), ("Pitching Wedge", 103), ("Gap Wedge", 90), ("Sand Wedge", 74), ("Lob Wedge", 52)]


# ---------- geometry (local metres around the course, x east, y north) ----------
class Course:
    def __init__(self, slug: str):
        self.slug, self.meta = slug, COURSES[slug]
        lat0, lon0 = self.meta["location"]
        self.lat0, self.lon0 = lat0, lon0
        self.kx, self.ky = math.cos(math.radians(lat0)) * 111320, 110540
        els = json.loads((SEED_DIR / slug / f"{slug}-osm.json").read_text())["elements"]
        self.lines, self.pars = {}, {}
        self.polys = {k: [] for k in ("green", "fairway", "bunker", "tee", "water")}
        for e in els:
            t, g = e["tags"], e["geometry"]
            kind = t.get("golf")
            if kind == "hole":
                n = int(t["ref"])
                want = WAYS.get(slug, {}).get(n)
                if (t.get("way") == want) if want else t.get("primary"):
                    self.lines[n] = [self.m(p) for p in g]
                    self.pars[n] = int(t.get("par") or 4)
            elif len(g) > 2:
                if kind in ("green", "fairway", "bunker", "tee"):
                    self.polys[kind].append([self.m(p) for p in g])
                elif kind in ("water_hazard", "lateral_water_hazard") or t.get("natural") == "water":
                    self.polys["water"].append([self.m(p) for p in g])
        self.card = {}
        for n in range(1, 19):
            if n in self.lines:
                self.card[n] = (self.pars[n], round(line_len(self.lines[n])))
            else:
                self.card[n] = CARD_FILL[slug][n]

    def m(self, p):
        return ((p[1] - self.lon0) * self.kx, (p[0] - self.lat0) * self.ky)

    def ll(self, q):
        return [round(self.lat0 + q[1] / self.ky, 5), round(self.lon0 + q[0] / self.kx, 5)]

    def lie(self, p) -> str:
        for k in ("green", "bunker", "water", "fairway", "tee"):
            if any(inside(p, P) for P in self.polys[k]):
                return {"tee": "fairway"}.get(k, k)
        return "rough"


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def line_len(P):
    return sum(dist(P[i], P[i + 1]) for i in range(len(P) - 1))


def inside(p, P):
    c, j = False, len(P) - 1
    for i in range(len(P)):
        if (P[i][1] > p[1]) != (P[j][1] > p[1]) and p[0] < (P[j][0] - P[i][0]) * (p[1] - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]:
            c = not c
        j = i
    return c


def along(P, d):
    """The point d metres along the line from the tee, and the unit direction there."""
    d = max(0.0, d)
    for i in range(len(P) - 1):
        s = dist(P[i], P[i + 1])
        if d <= s or i == len(P) - 2:
            t = min(1.0, d / s if s else 0)
            u = ((P[i + 1][0] - P[i][0]) / s, (P[i + 1][1] - P[i][1]) / s)
            return (P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t), u
        d -= s


def progress(P, p):
    """How far along the line (metres from the tee) the point nearest p is."""
    best, run = (float("inf"), 0.0), 0.0
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]
        L = dist(a, b) or 1e-9
        t = max(0.0, min(1.0, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / (L * L)))
        q = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        if dist(p, q) < best[0]:
            best = (dist(p, q), run + t * L)
        run += L
    return best[1]


def within(a, b, d):
    """b, or the point d metres from a toward b when b is further: a shot never outruns its club."""
    return b if dist(a, b) <= d else toward(a, b, d)


class NeedMore(Exception):
    """The hole's score leaves too few shots for its length (or for the ball to reach the green)."""


def right(p, u, mm):
    """mm metres to the golfer's right, facing u."""
    return (p[0] + u[1] * mm, p[1] - u[0] * mm)


def toward(a, b, d):
    L = dist(a, b) or 1
    return (a[0] + (b[0] - a[0]) * d / L, a[1] + (b[1] - a[1]) * d / L)


def club_for(d, tee=False):
    if tee and d > 175:
        return "Driver"
    for name, reach in reversed(CLUBS):
        if reach >= d * 0.97:
            return name
    return "Driver" if tee else "3 Wood"


# ---------- the golfer ----------
def skill_on(day: date) -> float:
    for (d0, s0), (d1, s1) in zip(SKILL, SKILL[1:]):
        if d0 <= day <= d1:
            return s0 + (s1 - s0) * (day - d0).days / (d1 - d0).days
    return SKILL[-1][1]


# Score against par on one hole (birdie, par, bogey, double, triple, quadruple), for golfers
# from about a 6 to about a 30 handicap (from the back tees); a hole's mean picks a blend of the two nearest rows.
SHAPES = [
    [0.08, 0.58, 0.27, 0.06, 0.01, 0.00],
    [0.05, 0.44, 0.37, 0.11, 0.025, 0.005],
    [0.03, 0.32, 0.41, 0.18, 0.05, 0.01],
    [0.02, 0.24, 0.41, 0.24, 0.07, 0.02],
    [0.01, 0.15, 0.37, 0.31, 0.12, 0.04],
    [0.005, 0.09, 0.29, 0.33, 0.19, 0.095],
]
SHAPE_MEAN = [sum((k - 1) * p for k, p in enumerate(row)) / sum(row) for row in SHAPES]


def draw_over_par(rng, mu):
    """A hole's score against par with mean about mu (skewed right: doubles and worse happen)."""
    if mu <= SHAPE_MEAN[0]:
        row = SHAPES[0]
    elif mu >= SHAPE_MEAN[-1]:
        row = SHAPES[-1]
    else:
        i = max(j for j in range(len(SHAPES)) if SHAPE_MEAN[j] <= mu)
        t = (mu - SHAPE_MEAN[i]) / (SHAPE_MEAN[i + 1] - SHAPE_MEAN[i])
        row = [a + (b - a) * t for a, b in zip(SHAPES[i], SHAPES[i + 1])]
    return rng.choices(range(-1, 5), row)[0]


def hole_scores(rng, course: Course, s: float, form: float):
    """Scores against par for 18 holes, for a golfer of index s on this course, on a day's form."""
    m = course.meta
    par = sum(p for p, _ in course.card.values())
    # Expected strokes over par: course handicap, plus the usual gap between an average round
    # and the index (which is the best 8 of 20), plus the day's form.
    over = s * m["slope"] / 113 + (m["rating"] - par) + 2.6 + form
    typical = {3: 160, 4: 350, 5: 460}
    w = {n: 0.7 + 0.3 * L / typical.get(p, 350) for n, (p, L) in course.card.items()}
    k = 18 / sum(w.values())
    return {n: draw_over_par(rng, over / 18 * w[n] * k) for n in range(1, 19)}


def split_putts(rng, par, d, gir_bias):
    """Putts on a hole scored par+d: one-putt saves and birdies, three-putts on some bogeys."""
    if d <= -1:
        return 1 if rng.random() < 0.93 else 0
    if d == 0:
        return 2 if rng.random() < 0.62 + gir_bias else 1
    r = rng.random()
    return 3 if r < 0.10 + 0.04 * (d >= 2) else 1 if r < 0.30 else 2


# ---------- one hole's shots ----------
def first_putt_m(rng, putts):
    if putts <= 1:
        return rng.uniform(0.8, 4.5)
    if putts == 2:
        return rng.uniform(4, 13)
    return rng.uniform(9, 20)


def pin_spot(rng, course, P):
    end = P[-1]
    for _ in range(12):
        q = (end[0] + rng.uniform(-6, 6), end[1] + rng.uniform(-6, 6))
        if course.lie(q) == "green":
            return q
    return end


def near_pin(rng, course, pin, u, d):
    """A point on the green about d metres from the pin, short of it more often than long."""
    for _ in range(20):
        a = math.atan2(-u[1], -u[0]) + rng.gauss(0, 1.0)
        q = (pin[0] + math.cos(a) * d, pin[1] + math.sin(a) * d)
        if course.lie(q) == "green":
            return q
        d *= 0.9
    return toward(pin, pin, 0)


def miss_green(rng, course, pin, u, near=(10, 28)):
    """A missed approach: short, left, right or long of the green, often in a bunker."""
    bunkers = [c for c in (centroid(B) for B in course.polys["bunker"]) if 6 < dist(c, pin) < 35]
    if bunkers and rng.random() < 0.25:
        return rng.choice(bunkers)
    for _ in range(20):
        a = math.atan2(-u[1], -u[0]) + rng.choice([0, 0, 1, -1, 2.5]) * rng.uniform(0.6, 1.0)
        q = (pin[0] + math.cos(a) * rng.uniform(*near), pin[1] + math.sin(a) * rng.uniform(*near))
        if course.lie(q) not in ("green", "water"):
            return q
    return right(pin, u, 18)


def centroid(P):
    return (sum(p[0] for p in P) / len(P), sum(p[1] for p in P) / len(P))


def reachable_water(course, P, p, reach=250):
    """The water edge nearest the landing spot p, within 90 m of it and within a drive of the tee."""
    best = None
    for W in course.polys["water"]:
        for q in W:
            if dist(P[0], q) <= reach and dist(p, q) < 90 and (best is None or dist(p, q) < best[0]):
                best = (dist(p, q), q, W)
    return best and best[1:]


def water_near(course, p, within=60):
    best = None
    for W in course.polys["water"]:
        for q in W:
            d = dist(p, q)
            if d < within and (best is None or d < best[0]):
                best = (d, q, W)
    return best


def play_hole(rng, course: Course, n: int, strokes: int, putts: int, penalty: str | None):
    """The shots of hole n as rounds.json shots (and penalty_list), or None without geometry."""
    P = course.lines.get(n)
    if not P:
        return None
    par = course.card[n][0]
    L = line_len(P)
    pin = pin_spot(rng, course, P)
    pen_strokes = {"water": 1, "ob": 2}.get(penalty, 0)
    full = strokes - putts - pen_strokes
    shots, pens = [], []
    at, lie = P[0], "tee"

    def add(kind, club, to, lie_after):
        nonlocal at, lie
        s = {"n": len(shots) + 1, "kind": kind}
        if club and kind != "putt":
            s["club"] = club
        s.update(frm=course.ll(at), to=course.ll(to), lie_after=lie_after)
        shots.append(s)
        at, lie = to, lie_after

    u_end = along(P, L - 1)[1]
    hit = 0
    # The tee shot.
    if par >= 4:
        short_hole = L < 300
        club = "3 Wood" if short_hole or rng.random() < 0.12 else "Driver"
        D = (rng.gauss(205, 16) if club == "Driver" else rng.gauss(185, 12))
        D = min(D, L - 70, 245 if club == "Driver" else 215)
        p, u = along(P, D)
        wet = reachable_water(course, P, p, CLUB_MAX[club] - 5) if penalty == "water" else None
        if wet:
            q, W = wet
            to = toward(q, centroid(W), 3)
            add("tee", club, to, "water")
            drop = toward(q, p, 6)
            pens.append({"strokes": 1, "kind": "water", "frm": course.ll(to), "drop": course.ll(drop), "after_shot": 1})
            at, lie = drop, course.lie(drop)
            if lie == "water":
                lie = "rough"
        elif penalty:
            # A big hook into the trees: out of bounds, dropped at the edge of the fairway (2 strokes).
            hook = rng.choice([-1, -1, 1])
            to = within(P[0], right(p, u, hook * rng.uniform(42, 58)), CLUB_MAX[club] - 5)
            add("tee", club, to, "unknown")
            drop = right(along(P, D - 8)[0], u, hook * rng.uniform(16, 22))
            pens.append({"strokes": 2, "kind": "ob", "frm": course.ll(to), "drop": course.ll(drop), "after_shot": 1})
            at, lie = drop, course.lie(drop)
            if lie == "water":
                lie = "rough"
            penalty = None
        else:
            r = rng.random()
            off = rng.gauss(0, 11) if r > 0.14 else (-rng.uniform(26, 40) if r < 0.09 else rng.uniform(24, 36))  # hook, slice
            to = within(P[0], right(p, u, off), CLUB_MAX[club] - 5)
            lie_after = course.lie(to)
            if lie_after == "water":
                to = right(p, u, off * 0.3)
                lie_after = course.lie(to)
            add("tee", club, to, lie_after)
        hit = 1
    # Full shots left after the tee (par 3: all of them, the tee shot included).
    left = full - hit
    while left > 0:
        R = dist(at, pin)
        last = left == 1
        # Shots still needed to reach the green with a fair hit, then the spare ones are short-game misses.
        # A par 3's tee shot can be a wood (up to about 225 m); later shots cover REACH each.
        tee_reach = 225 if not shots and par == 3 else REACH
        need = 1 if R - 8 <= tee_reach else 1 + math.ceil((R - 8 - tee_reach) / REACH)
        if left < need:
            raise NeedMore
        if last:
            to = near_pin(rng, course, pin, u_end, first_putt_m(rng, putts)) if putts else pin
            lie_after = "green" if putts else "hole"
        elif left > need:
            # A miss: the approach (or tee shot on a par 3) finishes off the green.
            if R > 45:
                go = min(R - rng.uniform(12, 30), 180)
                p = toward(at, pin, go)
                p = (p[0] + rng.gauss(0, 7), p[1] + rng.gauss(0, 7))
                to = p if dist(p, pin) > 12 and course.lie(p) not in ("green", "water") else miss_green(rng, course, pin, u_end)
                if dist(at, to) > 185:   # a miss beside the green is out of this shot's reach: short of it instead
                    to = toward(at, pin, min(go, 180) - 15)
            else:
                to = miss_green(rng, course, pin, u_end, near=(5, 12))
            lie_after = course.lie(to)
            if lie_after == "green":
                lie_after = "rough"
        else:
            go = min(R / need * rng.uniform(0.95, 1.05), 185)
            if R > 200:   # down the hole's line from where the ball is, never further than the shot
                p, u = along(P, progress(P, at) + go)
                if dist(at, p) > go:
                    p = toward(at, p, go)
            else:
                p, u = toward(at, pin, go), u_end
            to = right(p, u, rng.gauss(0, 9))
            lie_after = course.lie(to)
            if lie_after in ("water", "green"):
                to = p
                lie_after = course.lie(to)
                if lie_after == "green":
                    lie_after = "fringe"
        d = dist(at, to)
        tee_shot = not shots and par == 3
        if tee_shot:
            kind = "tee"
        elif lie == "bunker" and d < 60:
            kind = "bunker"
        elif d < 40:
            kind = "chip"
        elif not last and dist(to, pin) > 60 and par == 5:
            kind = "layup"
        else:
            kind = "approach"
        club = ("Sand Wedge" if kind == "bunker" else
                rng.choice(["Lob Wedge", "Sand Wedge", "Pitching Wedge"]) if kind == "chip" else
                club_for(d, tee=False))
        add(kind, club, to, lie_after)
        left -= 1
    # The putts: from the green only.
    if putts and (lie != "green" or dist(at, pin) > PUTT_MAX):
        raise NeedMore
    for k in range(1, putts + 1):
        if k == putts:
            add("putt", "Putter", pin, "hole")
        else:
            R = dist(at, pin)
            nxt = rng.uniform(0.4, 1.6) if k == putts - 1 else rng.uniform(1.2, 2.8)
            # Past the hole on one side, or short.
            to = toward(at, pin, R + (nxt if rng.random() < 0.6 else -nxt))
            to = (to[0] + rng.gauss(0, 0.3), to[1] + rng.gauss(0, 0.3))
            add("putt", "Putter", to, "green")
    check_shots(course, n, shots)
    out = {"shots": shots, "pin": {"at": course.ll(pin), "source": "measured"}}
    if pens:
        out["penalty_list"] = pens
    if par >= 4 and shots:
        tee_lie = shots[0]["lie_after"]
        if tee_lie == "fairway":
            out["fairway"] = "hit"
        else:
            tp, tu = along(P, dist(P[0], course.m((shots[0]["to"][0], shots[0]["to"][1]))))
            x = course.m(tuple(shots[0]["to"]))
            side = (x[0] - tp[0]) * tu[1] - (x[1] - tp[1]) * tu[0]
            out["fairway"] = "right" if side > 0 else "left"
    elif par == 3:
        out["fairway"] = "na"
    on = next((s["n"] for s in shots if s["lie_after"] in ("green", "hole")), None)
    out["gir"] = bool(on and on + pen_strokes <= par - 2)
    return out


def check_shots(course, n, shots):
    """No shot longer than its club allows, and putts only from the green."""
    for s in shots:
        d = dist(course.m(tuple(s["frm"])), course.m(tuple(s["to"])))
        if s["kind"] == "putt":
            assert d <= PUTT_MAX + 1, f"{course.slug} No. {n}: a {d:.0f} m putt"
        else:
            assert d <= CLUB_MAX[s["club"]], f"{course.slug} No. {n}: {s['club']} {d:.0f} m"


# ---------- the calendar ----------
def season_dates(rng, year, count, taken):
    """Weekend mornings at home, more in summer, a few weekday evenings; spaced like a real season."""
    days, d = [], date(year, 1, 1)
    end = date(2026, 12, 12) if year == 2026 else date(year, 12, 31)
    while d <= end:
        if d not in taken:
            wk = d.weekday()
            season = 0.55 + 0.45 * math.sin((d.timetuple().tm_yday - 80) / 365 * 2 * math.pi)
            if wk in (5, 6):
                days.append((d, season * (1.0 if wk == 5 else 0.7)))
            elif wk == 2 and 5 <= d.month <= 9:
                days.append((d, season * 0.25))
        d += timedelta(days=1)
    picked = set()
    while len(picked) < count:
        d = rng.choices([x for x, _ in days], [w for _, w in days])[0]
        # No two home rounds on the same weekend.
        if any(abs((d - p).days) <= 1 for p in picked | taken):
            continue
        picked.add(d)
    return sorted(picked)


def tee_time(rng, d: date) -> str:
    if d.weekday() == 2:
        return f"{rng.choice([15, 16])}:{rng.choice(['10', '20', '30', '40'])}"
    h = rng.choices([6, 7, 8, 9, 10, 11, 13], [2, 6, 7, 5, 3, 2, 1])[0]
    return f"{h:02d}:{rng.choice(['00', '10', '20', '30', '40', '50'])}"


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="seconds")


# ---------- WHS handicap ----------
def index_of(diffs):
    last = diffs[-20:]
    best = sorted(last)[:8]
    return math.floor(statistics.mean(best) * 10 + 0.5) / 10


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", default=str(ROOT / "examples" / "rounds-shots.json"))
    ap.add_argument("--summary", action="store_true", help="print a per-season summary")
    a = ap.parse_args()
    rng = random.Random(SEED)
    courses = {slug: Course(slug) for slug in COURSES}
    for slug, c in COURSES.items():   # the page finds each course's map by the slug of its short name
        assert slugify(c["short"]) == slug, (slug, c["short"])

    plan = [(date.fromisoformat(d), c, t) for d, c, t in TRIPS]
    taken = {d for d, _, _ in plan} | {date.fromisoformat(LAST[0])}
    for year, total in ROUNDS_PER_YEAR.items():
        trips = sum(1 for d, _, _ in plan if d.year == year) + (1 if year == 2026 else 0)
        for d in season_dates(rng, year, total - trips, taken):
            plan.append((d, HOME, tee_time(rng, d)))
            taken.add(d)
    plan.sort()
    plan.append((date.fromisoformat(LAST[0]), LAST[1], LAST[2]))

    # 20 earlier rounds seed the index (WHS needs 20 for best 8); they aren't in the file.
    diffs = [rng.gauss(SKILL[0][1] + 2.2, 2.6) for _ in range(20)]
    rounds, history, seen = [], [], set()
    for i, (d, slug, tt) in enumerate(plan):
        C, m = courses[slug], courses[slug].meta
        last = i == len(plan) - 1
        if last:
            rng = random.Random(SEED + 1)   # the last round's own stream, so the fixed card doesn't shift it
        s = skill_on(d)
        form = rng.gauss(0, 1.8)
        if slug != HOME:
            form += 1.5  # an unfamiliar course
        over = hole_scores(rng, C, s, form)
        if last:
            # Pars and bogeys, one birdie and one double: on the holes whose 3D inputs are bundled.
            over = {n: (1 if n in (1, 3, 5, 6, 8, 10, 13, 14, 16) else 0) for n in range(1, 19)}
            over.update({LAST_BEST: -1, LAST_WORST: 2})
        holes = []
        for n in range(1, 19):
            par, L = C.card[n]
            dd = over[n]
            strokes = par + dd
            if strokes < 2:
                strokes, dd = 2, 2 - par
            putts = split_putts(rng, par, dd, 0.05 if s < 16 else 0.0)
            pen = None
            if not last and dd >= 2 and par >= 4 and n in C.lines and rng.random() < 0.18:
                pen = "water" if reachable_water(C, C.lines[n], along(C.lines[n], 205)[0], 230) else "ob" if dd >= 3 or rng.random() < 0.25 else None
            if n not in C.lines:
                pen = None
            elif not last and dd == 1 and par >= 4 and rng.random() < 0.06 and reachable_water(C, C.lines[n], along(C.lines[n], 205)[0], 230):
                pen = "water"
            # Every hole needs one full shot at least, and a hole-out from off the green has no putts.
            pen_s = {"water": 1, "ob": 2}.get(pen, 0)
            while strokes - putts - pen_s < 1:
                putts -= 1
            if putts == 0 and strokes - pen_s > par + 1:
                putts = 1
            h = {"number": n, "par": par, "strokes": strokes, "putts": putts}
            if pen_s:
                h["penalties"] = pen_s
            # A score too low for the hole's length (or a penalty that leaves no shot to reach the
            # green) takes a putt off first (a chip and one putt), then adds a stroke.
            while True:
                try:
                    play = play_hole(rng, C, n, strokes, putts, pen)
                    break
                except NeedMore:
                    if putts > 1:
                        putts -= 1
                    else:
                        strokes += 1
            h["strokes"], h["putts"] = strokes, putts
            if play:
                h.update(play)
            holes.append(h)
        if last:   # the featured holes must stay the ones whose 3D inputs are bundled
            vs = {h["number"]: h["strokes"] - h["par"] for h in holes}
            assert min(vs, key=vs.get) == LAST_BEST and sorted(vs.values()).count(vs[LAST_BEST]) == 1, vs
            assert max(vs, key=vs.get) == LAST_WORST and sorted(vs.values()).count(vs[LAST_WORST]) == 1, vs
        gross = sum(h["strokes"] for h in holes)
        diff = (113 / m["slope"]) * (gross - m["rating"])
        diffs.append(diff)
        idx = index_of(diffs)
        history.append((d.isoformat(), idx))
        tz = ZoneInfo(m["tz"])
        hh, mm = map(int, tt.split(":"))
        start = datetime(d.year, d.month, d.day, hh, mm, tzinfo=tz)
        end = start + timedelta(minutes=rng.randint(232, 278) if d.weekday() >= 5 else rng.randint(215, 245))
        rid = 4_100_000 + i * 37
        walked = sum(line_len(C.lines[n]) for n in C.lines) * 1.32 / 1000
        rounds.append({
            "id": f"manual:{rid}",
            "provider": "manual",
            "start": iso(start), "end": iso(end), "time_zone": m["tz"],
            # The course in full on its first round; later rounds give its name and short name (the
            # short name is what joins a round to its map in engine/course/<slug>/).
            "course": {"name": m["name"], "short": m["short"]} if slug in seen else {
                "name": m["name"], "short": m["short"], "location": list(m["location"]),
                "holes": [{"par": p, "meters": max(30, L)} for p, L in (C.card[n] for n in range(1, 19))]},
            "tee": {"name": m["tee"], "rating": m["rating"], "slope": m["slope"], "par": sum(p for p, _ in C.card.values())},
            "distance_km": round(walked + rng.uniform(-0.3, 0.4), 2),
            "holes": holes,
        })
        seen.add(slug)

    doc = {
        "$schema": "https://github.com/davidhexd/season-sketch/schema/rounds.schema.json",
        "format": 2,
        "generator": {"name": "season-sketch tools/gen-example.py",
                      "source": "Made up: a fictional golfer's three seasons on real courses' OpenStreetMap geometry"},
        "player": {"name": "Sam Sample", "hand": "right"},
        "handicap": {"index": history[-1][1], "history": [[d, i] for d, i in dedupe(history)]},
        "rounds": rounds,
    }
    Path(a.out).write_text(dump(doc))
    print(f"wrote {Path(a.out).relative_to(ROOT) if Path(a.out).is_relative_to(ROOT) else a.out}: {len(rounds)} rounds, "
          f"{sum(len(h.get('shots', [])) for r in rounds for h in r['holes'])} shots, {Path(a.out).stat().st_size / 1024:.0f} KB")
    if a.summary:
        summary(rounds, history)


def dedupe(history):
    out = {}
    for d, i in history:
        out[d] = i
    return sorted(out.items())


def dump(doc) -> str:
    """Compact but readable: one round per line block, one hole per line."""
    doc = dict(doc)
    rounds = [dict(r) for r in doc.pop("rounds")]
    head = json.dumps(doc, ensure_ascii=False, separators=(",", ": "))[:-1]
    parts = []
    for r in rounds:
        holes = r.pop("holes")
        rh = json.dumps(r, ensure_ascii=False, separators=(",", ":"))[:-1]
        hl = ",\n".join("      " + json.dumps(h, ensure_ascii=False, separators=(",", ":")) for h in holes)
        parts.append(f"    {rh},\"holes\":[\n{hl}\n    ]}}")
    return head + ",\n  \"rounds\": [\n" + ",\n".join(parts) + "\n  ]\n}\n"


def summary(rounds, history):
    by_year = {}
    for r, (_, idx) in zip(rounds, history):
        y = r["start"][:4]
        by_year.setdefault(y, []).append((r, idx))
    for y, rs in by_year.items():
        g = [sum(h["strokes"] for h in r["holes"]) for r, _ in rs]
        putts = [sum(h["putts"] for h in r["holes"]) for r, _ in rs]
        pens = sum(h.get("penalties", 0) for r, _ in rs for h in r["holes"])
        res = {}
        for r, _ in rs:
            for h in r["holes"]:
                k = h["strokes"] - h["par"]
                res[k] = res.get(k, 0) + 1
        nh = sum(res.values())
        dist_s = " ".join(f"{k:+d}:{v / nh:.0%}" for k, v in sorted(res.items()))
        courses = {}
        for r, _ in rs:
            name = r["course"]["short"]
            courses[name] = courses.get(name, 0) + 1
        print(f"{y}: {len(rs)} rounds; gross mean {statistics.mean(g):.1f} (best {min(g)}, worst {max(g)}); "
              f"putts {statistics.mean(putts):.1f}/round; penalty strokes {pens}; index {rs[0][1]} -> {rs[-1][1]}")
        print(f"      holes {dist_s}; courses {courses}")


if __name__ == "__main__":
    main()
