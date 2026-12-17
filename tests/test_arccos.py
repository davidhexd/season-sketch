"""The Arccos converter and its dedupe against Garmin (providers/arccos/mapper.py, merged by
providers/garmin/mapper.py), on synthetic data only.

    python -m unittest tests.test_arccos
    write_mixed_fixture(<dir>) builds a raw cache with both sources (engine/test/
    data-invariants-check.mjs maps it with the Garmin mapper and checks the result)

The fixture (every course invented): a course "Test Links" (18 holes, par 72) both sources know,
a 9-hole "Hilltop GC - North" only Arccos knows, and a Hawaii course, "Kalani Point GC - Gold",
whose tee carries a 55/55 rating and slope (an export quirk). Holes are straight lines running
north, six to a row, 250 m apart and rows 600 m apart (within the mapper's 1.5 km on-course
radius); a par 3 is 150 m, a par 4 340 m, a par 5 460 m. Shots carry Arccos's clubType codes
(the default table's: 1 driver, 8 7 iron, 11 pitching wedge, 12 putter) and the fixture's own
bag slots (SLOT) as clubId.
"""
from __future__ import annotations

import contextlib
import io
import json
import math
import os
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))
from season_sketch.providers.arccos import mapper as am  # noqa: E402
from season_sketch.providers.garmin import mapper as gm  # noqa: E402

# clubType code (arccos_hole) -> the fixture's bag slot (clubId): arbitrary, not the codes.
SLOT = {1: 3, 8: 5, 11: 7, 12: 9}

LAT0, LON0 = 37.7, -122.4
KX, KY = math.cos(math.radians(LAT0)) * 111320, 110540
SEMI = 2 ** 31 / 180
PARS18 = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 4, 3, 5, 4, 4, 3, 4, 5]   # 72
LEN = {3: 150, 4: 340, 5: 460}


def origin_xy(n: int) -> tuple[float, float]:
    return ((n - 1) % 6) * 250, ((n - 1) // 6) * 600


def ll(x: float, y: float, lat0=LAT0, lon0=LON0) -> list[float]:
    kx = math.cos(math.radians(lat0)) * 111320
    return [round(lat0 + y / KY, 6), round(lon0 + x / kx, 6)]


def iso(t: datetime) -> str:
    return t.strftime("%Y-%m-%dT%H:%M:%S.000Z")


# ---------- Arccos ----------

def arccos_hole(n: int, par: int, strokes: int, putts: int = 2, pens: dict | None = None, origin=(LAT0, LON0),
                fairway: str = "T", t0: datetime | None = None) -> dict:
    """strokes = shots + penalties, as Arccos records them. pens: {shot index: penalties}."""
    pens = pens or {}
    (x, y0), L = origin_xy(n), LEN[par]
    pin = ll(x, y0 + L, *origin)
    n_shots = strokes - sum(pens.values())
    full = n_shots - putts
    pts = [ll(x, y0, *origin)]
    for i in range(1, full):
        pts.append(ll(x + (6 if i % 2 else -6), y0 + L * (0.55 + 0.4 * i / full), *origin))
    pts.append(ll(x, y0 + L - 5, *origin))                      # on the green
    for k in range(1, putts):
        pts.append(ll(x, y0 + L - 5 + 5 * k / putts, *origin))
    pts.append(pin)
    shots = []
    for i in range(n_shots):
        a, b = pts[i], pts[i + 1]
        club = 12 if i >= full else (1 if i == 0 and par >= 4 else 11 if i == 0 else 8)
        shots.append({"shotId": n * 100 + i, "clubType": club, "clubId": SLOT[club], "startLat": a[0], "startLong": a[1],
                      "endLat": b[0], "endLong": b[1], "distance": round(math.dist([(a[0] - LAT0) * KY, (a[1] - LON0) * KX], [(b[0] - LAT0) * KY, (b[1] - LON0) * KX]), 1),
                      "noOfPenalties": pens.get(i, 0), "shouldIgnore": "F", "isSandUser": None,
                      "shotTime": iso((t0 or datetime(2024, 1, 1, tzinfo=timezone.utc)) + timedelta(minutes=12 * n + i))})
    return {"holeId": n, "noOfShots": strokes, "putts": putts, "scoreOverride": None, "shouldIgnore": "F",
            "isFairWay": fairway if par >= 4 else "F", "isFairWayLeft": "F", "isFairWayRight": "T" if fairway == "F" and par >= 4 else "F",
            "isFairWayUser": None, "isFairWayLeftUser": None, "isFairWayRightUser": None,
            "pinLat": pin[0], "pinLong": pin[1], "shots": shots}


def arccos_round(rid: int, course_id: int, name: str, start: datetime, holes: list, ended="T", hours=4.2) -> dict:
    return {"roundId": rid, "roundVersion": 1, "courseId": course_id, "courseVersion": 1, "courseName": name,
            "startTime": iso(start), "endTime": iso(start + timedelta(hours=hours)), "lastModifiedTime": iso(start + timedelta(hours=5)),
            "isEnded": ended, "shouldIgnore": "F", "teeId": 2, "noOfHoles": len([h for h in holes if h]),
            "holes": holes}


def arccos_course(cid: int, name: str, n: int, par: int, lat=LAT0, lon=LON0, state="CA", rating=0, slope=0) -> dict:
    return {"courseId": cid, "courseVersion": 1, "name": name, "noOfHoles": n, "mensPar": par, "latitude": lat,
            "longitude": lon, "state": state, "courseTees": [{"teeId": 2, "name": "White", "rating": rating, "slope": slope}]}


# ---------- Garmin ----------

def garmin(sid: int, start: datetime, strokes: dict[int, int], tee_shots: bool = True, hours=4.2) -> tuple[dict, dict, dict]:
    """(summary row, scorecard file, shots file): Test Links, tee shots only (Garmin logs no putts)."""
    end = start + timedelta(hours=hours)
    off = timedelta(hours=-7)
    holes = [{"number": n, "strokes": s, "putts": 2} for n, s in strokes.items()]
    sc = {"id": sid, "startTime": iso(start), "endTime": iso(end),
          "formattedStartTime": (start + off).replace(tzinfo=timezone(off)).isoformat(),
          "formattedEndTime": (end + off).replace(tzinfo=timezone(off)).isoformat(),
          "teeBox": "White", "playerHandicap": 14, "teeBoxRating": 70.0, "teeBoxSlope": 120, "courseHandicapStr": "".join(f"{i:02d}" for i in range(1, 19)), "holes": holes}
    cs = {"name": "Test Links", "holePars": "".join(map(str, PARS18)), "lat": int(LAT0 * 1e6), "lon": int(LON0 * 1e6), "courseGlobalId": 9001}
    shots = []
    for n in strokes if tee_shots else []:
        (x, y0), L = origin_xy(n), LEN[PARS18[n - 1]]
        a, b = ll(x, y0 + 2), ll(x + 8, y0 + L * 0.6)
        shots.append({"holeNumber": n, "shots": [{"holeNumber": n, "shotOrder": 1, "shotType": "TEE", "clubId": 1,
                      "startLoc": {"lat": round(a[0] * SEMI), "lon": round(a[1] * SEMI), "lie": "TeeBox"},
                      "endLoc": {"lat": round(b[0] * SEMI), "lon": round(b[1] * SEMI), "lie": "Fairway"}, "meters": L * 0.6}]})
    summ = {"id": sid, "roundType": "ALL", "startTime": iso(start), "endTime": iso(end), "roundInProgress": False,
            "holes": [{"number": n, "strokes": s} for n, s in strokes.items()]}
    return summ, {"scorecardDetails": [{"scorecard": sc}], "courseSnapshots": [cs]}, {"holeShots": shots}


T = lambda *a: datetime(*a, tzinfo=timezone.utc)
G1_START = T(2024, 6, 5, 13, 0)      # both sources: merged
G3_START = T(2024, 7, 1, 15, 0)      # both, strokes disagree: conflict
G2_START = T(2025, 3, 28, 20, 0)     # Garmin scored nothing; Arccos 14 holes


def write_mixed_fixture(d) -> dict:
    """A raw cache with both sources under d (summary.json ..., arccos/). Returns what to expect."""
    d = Path(d)
    for sub in ("scorecard", "shots", "arccos"):
        (d / sub).mkdir(parents=True, exist_ok=True)
    five = {n: PARS18[n - 1] + 1 for n in range(1, 19)}           # bogey golf, 90
    rows = []
    for sid, start, strokes in [(1, G1_START, five), (3, G3_START, five), (2, G2_START, {}),
                                (4, T(2026, 11, 1, 16, 0), five)]:
        summ, sc, sh = garmin(sid, start, strokes)
        rows.append(summ)
        (d / "scorecard" / f"{sid}.json").write_text(json.dumps(sc))
        (d / "shots" / f"{sid}.json").write_text(json.dumps(sh))
    (d / "summary.json").write_text(json.dumps({"scorecardSummaries": rows}))
    (d / "clubtypes.json").write_text(json.dumps([{"value": 1, "name": "Driver"}]))
    (d / "clubs.json").write_text(json.dumps([{"id": 1, "clubTypeId": 1}]))
    (d / "stats.json").write_text(json.dumps({"handicap": 18.0}))

    A = d / "arccos"
    hilltop = (37.75, -122.3)
    maui = (20.9, -156.68)
    courses = [arccos_course(10, "Test Links GC", 18, 72, rating=70.0, slope=120), arccos_course(20, "Hilltop GC - North", 9, 33, *hilltop),
               arccos_course(30, "Kalani Point GC - Gold", 18, 72, *maui, state="HI", rating=55.0, slope=55)]
    hill_pars = [4, 3, 4, 5, 3, 4, 3, 4, 3]   # 33
    rounds = [
        # A1: Garmin 1's outing; hole 3 disagrees (Garmin 4, Arccos 5) and keeps Garmin's shot;
        # hole 5's tee shot took a penalty that Garmin's card doesn't record
        arccos_round(101, 10, "Test Links GC", G1_START + timedelta(minutes=1),
                     [arccos_hole(n, PARS18[n - 1], five[n] + (1 if n == 3 else 0), t0=G1_START,
                                  pens={0: 1} if n == 5 else None) for n in range(1, 19)]),
        # A2: Garmin 3's outing, every hole a stroke better: a conflict, dropped
        arccos_round(102, 10, "Test Links GC", G3_START + timedelta(minutes=2),
                     [arccos_hole(n, PARS18[n - 1], five[n] - 1) for n in range(1, 19)]),
        # A3: Garmin 2's outing (no Garmin holes): partial, 14 of 18
        arccos_round(103, 10, "Test Links GC", G2_START + timedelta(minutes=9),
                     [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 15)]),
        # A4: Arccos only, 2023, a 9-hole course; a penalty on the tee shot of 2, one on the approach of 4
        arccos_round(104, 20, "Hilltop GC - North", T(2023, 7, 1, 16, 0),
                     [arccos_hole(n, hill_pars[n - 1], hill_pars[n - 1] + 1 + (1 if n in (2, 4) else 0), origin=hilltop,
                                  pens={0: 1} if n == 2 else {1: 1} if n == 4 else None, fairway="F" if n == 1 else "T")
                      for n in range(1, 10)], hours=2.1),
        # A5: the front nine of Test Links only: a 9-hole round
        arccos_round(105, 10, "Test Links GC", T(2023, 8, 1, 15, 0), [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 10)]),
        # A6: 5 holes: incomplete, dropped
        arccos_round(106, 10, "Test Links GC", T(2023, 9, 1, 15, 0), [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 6)]),
        # A7: Hawaii, 2024-02-10 08:00 local = 18:00 UTC
        arccos_round(107, 30, "Kalani Point GC - Gold", T(2024, 2, 10, 18, 0),
                     [arccos_hole(n, PARS18[n - 1], five[n], origin=maui) for n in range(1, 19)]),
        # A9-A11: three more at Hilltop: Arccos has more rounds there (4) than Garmin at Test Links
        # (3), but the home course follows Garmin
        *[arccos_round(109 + k, 20, "Hilltop GC - North", T(2023, 7, 8 + 7 * k, 16, 0),
                       [arccos_hole(n, hill_pars[n - 1], hill_pars[n - 1] + 1, origin=hilltop) for n in range(1, 10)], hours=2.1)
          for k in range(3)],
        # A12-A19: rated 18-hole rounds at Test Links before Garmin's first: the estimated index
        # (each 90 against a 70.0/120 tee: differential 18.8). A point only from the 8th: 18.8.
        *[arccos_round(112 + k, 10, "Test Links GC", T(2023, 10, 1, 16, 0) + timedelta(days=7 * k),
                       [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 19)]) for k in range(8)],
        # A20: rated, 18 holes, after Garmin's last point (2024-07-01): an Arccos-only stretch, so it
        # gets an estimated point too (an Arccos-only stretch)
        arccos_round(120, 10, "Test Links GC", T(2024, 10, 6, 16, 0), [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 19)]),
        # A8: never ended: dropped
        arccos_round(108, 10, "Test Links GC", T(2024, 9, 1, 15, 0), [arccos_hole(n, PARS18[n - 1], five[n]) for n in range(1, 19)], ended="F"),
    ]
    for r in rounds:
        (A / f"round-{r['roundId']}.json").write_text(json.dumps(r))
    for c in courses:
        (A / f"course-{c['courseId']}-1.json").write_text(json.dumps(c))
    played = lambda r: sum((hill_pars if r["courseId"] == 20 else PARS18)[h["holeId"] - 1] for h in r["holes"] if h)
    (A / "rounds.json").write_text(json.dumps([{"roundId": r["roundId"], "roundVersion": 1, "isDeleted": "F", "par": played(r)} for r in rounds]))
    return {"garmin_rounds": 3, "arccos_rounds": 16, "merged": 1, "conflict": 1}


def build(d: Path, course_dir: Path | None = None, settings: dict | None = None) -> dict:
    """The Garmin mapper on a raw cache; `settings`: the Arccos converter's (default none)."""
    course_dir = course_dir or Path(d).parent / "no-courses"
    gm.CACHE, gm.COURSE_DIR, gm.ALIASES = Path(d), Path(course_dir), Path(course_dir) / "no-aliases.json"
    gm.WARNINGS.clear()
    with contextlib.redirect_stderr(io.StringIO()):
        out = gm.build(arccos=settings or {})
    return out


class MapTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.dir = Path(cls.tmp.name) / "raw"
        os.environ["GOLF_CACHE"] = str(Path(cls.tmp.name) / "cache")   # no stray OSM pars
        write_mixed_fixture(cls.dir)
        cls.out = build(cls.dir, Path(cls.tmp.name) / "courses")
        cls.warnings = list(gm.WARNINGS)
        cls.by_id = {r["id"]: r for r in cls.out["rounds"]}

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def r(self, prefix):
        hits = [r for i, r in self.by_id.items() if i.startswith(prefix)]
        self.assertEqual(len(hits), 1, f"{prefix}: {sorted(self.by_id)}")
        return hits[0]

    def test_counts_and_ids(self):
        d = self.out["_dropped"]
        self.assertEqual(d.get("arccos_merged"), 1)
        self.assertEqual(d.get("arccos_conflict"), 1)
        self.assertEqual(d.get("arccos_rounds"), 16)    # A3, A4, A5, A7, A9-A11, A12-A19, A20
        self.assertEqual(len(self.out["rounds"]), 3 + 16)
        self.assertEqual(len(self.by_id), len(self.out["rounds"]), "ids unique")
        self.assertEqual({r["source"] for r in self.out["rounds"]}, {"garmin", "arccos"})
        for r in self.out["rounds"]:
            self.assertIn(r["course"], self.out["courses"])
            self.assertLessEqual(len(r["holes"]), len(self.out["courses"][r["course"]]["holes"]))
            self.assertFalse([k for k in r if k.startswith("_")], "internal fields popped")
        for c in self.out["courses"].values():
            self.assertFalse([k for k in c if k.startswith("_")])

    def test_merged_round(self):
        g = self.r("2024-06-05-test")
        self.assertEqual(g["source"], "garmin")
        self.assertEqual(g["also"], ["arccos"])
        self.assertEqual(g["holes"][2]["strokes"], 4, "Garmin's card wins")
        by = {}
        for s in g["shots"]:
            by.setdefault(s["hole"], []).append(s)
        self.assertEqual(len(by[3]), 1, "hole 3 disagrees: Garmin's one tee shot stays")
        self.assertEqual(len(by[1]), 5, "hole 1 agrees: Arccos's five shots, putts included")
        self.assertEqual([s["type"] for s in by[1]], ["tee", "approach", "approach", "putt", "putt"])
        self.assertEqual(by[1][-1]["lie"], "hole")
        self.assertEqual(g["start"][:19], "2024-06-05T06:00:00", "Garmin's local start")
        self.assertEqual(g["holes"][4].get("penalties"), 1, "Arccos's penalty fills Garmin's blank")
        self.assertEqual(len(by[5]) + 1, g["holes"][4]["strokes"])

    def test_merged_first_putt(self):
        g = self.r("2024-06-05-test")
        # hole 1: the cards agree and Arccos supplies its shots, so its first putt (5 m out) comes with them
        self.assertAlmostEqual(g["holes"][0]["firstPuttFt"], 5 / 0.3048, delta=0.5)
        self.assertNotIn("firstPuttFt", g["holes"][2], "hole 3 disagrees: Garmin's shots, no Arccos putt")
        a = next(r for r in self.out["rounds"] if r["source"] == "arccos")
        self.assertTrue(all(abs(h["firstPuttFt"] - 5 / 0.3048) < 0.5 for h in a["holes"] if h and h.get("putts")))

    def test_home_course_follows_garmin(self):
        self.assertEqual(self.out["player"]["homeCourse"], "test", "4 Arccos rounds at Hilltop don't beat 3 Garmin ones")

    def test_merged_keeps_garmin_clubs(self):
        g = self.r("2024-06-05-test")
        self.assertEqual(g["clubs"], {"Driver": 18}, "Garmin's counts")
        h1 = [s for s in g["shots"] if s["hole"] == 1]
        self.assertEqual(h1[0].get("club"), "Driver", "the tee shot pairs with Garmin's")
        self.assertFalse([s for s in h1 if s["type"] == "approach" and s.get("club")], "unpaired swings get no Arccos name")
        self.assertTrue(all(s.get("club") == "Putter" for s in h1 if s["type"] == "putt"))

    def test_conflict_keeps_garmin(self):
        g = self.r("2024-07-01-test")
        self.assertEqual(g["source"], "garmin")
        self.assertNotIn("also", g)
        self.assertTrue(any("conflict" in w for w in self.warnings))

    def test_partial_from_arccos(self):
        a = self.r("2025-03-28-test")
        self.assertEqual(a["source"], "arccos")
        self.assertTrue(a["partial"])
        self.assertEqual(len(a["holes"]), 18)
        self.assertEqual(sum(1 for h in a["holes"] if h), 14)
        self.assertEqual(a["start"], "2025-03-28T13:09:00-07:00", "PDT")

    def test_nine_hole_and_dropped(self):
        a = self.r("2023-08-01-test")
        self.assertEqual(len(a["holes"]), 9)
        self.assertNotIn("partial", a)
        self.assertFalse(any(i.startswith("2023-09-01") or i.startswith("2024-09-01") for i in self.by_id))

    def test_new_course_and_penalties(self):
        a = self.r("2023-07-01-hilltop-north")
        c = self.out["courses"]["hilltop-north"]
        self.assertEqual([h["par"] for h in c["holes"]], [4, 3, 4, 5, 3, 4, 3, 4, 3], "inferred par")
        self.assertEqual(c["name"], "Hilltop Golf Club – North")
        self.assertEqual(c["tees"], "White")
        self.assertEqual(a["holes"][1]["penalties"], 1)
        h2 = [s for s in a["shots"] if s["hole"] == 2]
        self.assertFalse([s for s in h2 if s["type"] == "penalty"], "a tee shot's penalty is the page's to draw")
        h4 = [s for s in a["shots"] if s["hole"] == 4]
        drops = [i for i, s in enumerate(h4) if s["type"] == "penalty"]
        self.assertEqual(drops, [2], "a later shot's penalty: a drop right after it")
        self.assertEqual(h4[2]["from"], h4[3]["from"], "the drop is where the next shot starts")
        for n, h in enumerate(a["holes"], 1):
            played = [s for s in a["shots"] if s["hole"] == n and s["type"] != "penalty"]
            self.assertEqual(len(played) + h["penalties"], h["strokes"], f"hole {n}: shots + penalties = strokes")
        tee1 = [s for s in a["shots"] if s["hole"] == 1][0]
        self.assertEqual(tee1["lie"], "rough", "fairway missed right")
        self.assertEqual(tee1["club"], "Driver")
        self.assertNotIn("Putter", a["clubs"])

    def test_estimated_index(self):
        h = self.out["handicap"]["history"]
        est = [p for p in h if p.get("estimated")]
        gar = [p for p in h if not p.get("estimated")]
        self.assertEqual(est, [{"date": "2023-11-19", "index": 18.8, "estimated": True},
                               {"date": "2024-10-06", "index": 18.8, "estimated": True}],
                         "from the 8th differential only; A20 fills the Arccos-only stretch after Garmin's points")
        self.assertEqual(self.out["_dropped"].get("estimated_index_bad_tees"), 1, "Kalani Point's 55/55 tee is skipped")
        self.assertEqual(gar[0], {"date": "2024-06-05", "index": 15.1}, "Garmin's own, from its course handicap")
        self.assertEqual([p["date"] for p in h], sorted(p["date"] for p in h), "oldest first")
        self.assertFalse({p["date"] for p in est} & {p["date"] for p in gar}, "never on a date Garmin has a point")
        self.assertLessEqual(abs(est[0]["index"] - gar[0]["index"]), 5, "no cliff at the handover")
        # The current handicap block is Garmin's alone: the same as a map without Arccos.
        with tempfile.TemporaryDirectory() as t:
            import shutil
            shutil.copytree(self.dir, Path(t) / "raw", ignore=shutil.ignore_patterns("arccos"))
            plain = build(Path(t) / "raw")
        mine = self.out["handicap"]
        self.assertEqual((mine["index"], mine.get("previous"), gar), (plain["handicap"]["index"], plain["handicap"].get("previous"), plain["handicap"]["history"]))

    def test_estimated_covered_dates(self):
        """An Arccos round gets a point unless Garmin has one that day; every rated round counts."""
        courses = {"c": {"holes": [{"par": 4, "handicap": n} for n in range(1, 19)]}}
        rnd = lambda day, src: {"start": f"2024-{day}T09:00:00-07:00", "course": "c", "source": src,
                                "holes": [{"strokes": 5}] * 18, "_whs": {"rating": 72.0, "slope": 113}}
        rounds = [rnd(f"01-{d:02d}", "arccos") for d in range(1, 9)] + [rnd("02-01", "garmin"), rnd("03-01", "arccos"), rnd("04-01", "arccos")]
        est, skipped = am.estimated_history(rounds, courses, {"2024-02-01", "2024-04-01"})
        self.assertEqual((skipped, [p["date"] for p in est]), (0, ["2024-01-08", "2024-03-01"]),
                         "from the 8th; not Garmin's round, nor an Arccos round on a date Garmin has a point")
        self.assertTrue(all(p["estimated"] and p["index"] == 18.0 for p in est), "every differential 18.0 (90 on a 72.0/113 tee)")

    def test_whs_table(self):
        self.assertIsNone(am.whs_index([10, 12]))
        self.assertEqual(am.whs_index([10, 12, 14]), 8.0)
        self.assertEqual(am.whs_index([float(x) for x in range(1, 21)]), 4.5, "best 8 of 20")
        self.assertEqual(am.whs_index([float(x) for x in range(1, 26)]), 9.5, "the latest 20 only")
        pars = [4] * 18
        holes = [{"strokes": 9}] + [{"strokes": 4}] * 17
        self.assertEqual(am.adjusted_gross(holes, pars, None, None), 9 + 68, "par + 5 before an index")
        self.assertEqual(am.adjusted_gross(holes, pars, None, 0), 6 + 68, "net double bogey")
        self.assertEqual(am.adjusted_gross(holes, pars, list(range(1, 19)), 1), 7 + 68, "stroke index 1 gets the stroke")

    def test_hawaii(self):
        a = self.r("2024-02-10-kalani-point-gold")
        self.assertEqual(a["start"], "2024-02-10T08:00:00-10:00")

    def test_dispersion_years(self):
        self.assertIn("2023", (self.out.get("dispersion") or {}).get("years", {}), "Arccos-only years count")

    def test_schema(self):
        try:
            import jsonschema
        except ImportError:
            self.skipTest("jsonschema not installed (the golf venv has it)")
        out = {k: v for k, v in self.out.items() if k != "_dropped"}
        schema = json.loads((ROOT / "engine/golf.schema.json").read_text())
        errs = list(jsonschema.Draft202012Validator(schema).iter_errors(out))
        self.assertEqual(errs, [])


class UnitTest(unittest.TestCase):
    def test_names(self):
        m = gm
        self.assertEqual(am.normalise_name("Bayview GC - Old"), "Bayview Golf Club ~ Old")
        self.assertEqual(am.normalise_name("Bayview GC - Bayview"), "Bayview Golf Club")
        self.assertEqual(am.normalise_name("Sample Links (TPC) GC"), "Sample Links Golf Club")
        self.assertEqual(m.slugify(m.short_name(am.normalise_name("Bayview GC - Old"))), "bayview-old")
        self.assertEqual(m.slugify(m.short_name(am.normalise_name("Sample Muni - Lower"))), "sample-lower")

    def test_dst(self):
        self.assertEqual(am.utc_offset_h("pacific", T(2024, 3, 10, 9, 59)), -8)
        self.assertEqual(am.utc_offset_h("pacific", T(2024, 3, 10, 10, 0)), -7)
        self.assertEqual(am.utc_offset_h("pacific", T(2024, 11, 3, 8, 59)), -7)
        self.assertEqual(am.utc_offset_h("pacific", T(2024, 11, 3, 9, 0)), -8)
        self.assertEqual(am.utc_offset_h("hawaii", T(2024, 7, 1)), -10)
        self.assertEqual(am.zone_of({"state": "NY"}, -74), "eastern")
        self.assertEqual(am.utc_offset_h("eastern", T(2024, 3, 10, 6, 59)), -5)
        self.assertEqual(am.utc_offset_h("eastern", T(2024, 3, 10, 7, 0)), -4, "02:00 EST is 07:00 UTC")
        self.assertEqual(am.utc_offset_h("eastern", T(2024, 11, 3, 6, 0)), -5, "02:00 EDT is 06:00 UTC")
        self.assertEqual(am.utc_offset_h("arizona", T(2024, 7, 1)), -7, "no daylight saving")
        self.assertIsNone(am.zone_of({"state": "ON"}, -79), "outside the tables: skipped")
        self.assertEqual(am.zone_of({}, -122.4), "pacific", "no state: by longitude")
        self.assertEqual(am.zone_of(None, -156.7), "hawaii")
        self.assertIsNone(am.zone_of(None, -74), "no state, outside the longitude bands")
        self.assertEqual(am.zone_of({"state": ""}, -122.4), "pacific", "an empty state: by longitude too")
        self.assertIsNone(am.zone_of({"state": ""}, None))

    def test_fit_pars(self):
        pars, unmet = am.fit_pars({1: 240, 2: 380, 3: 480, 4: 260}, [([1, 2, 3, 4], 15)])
        self.assertEqual(unmet, [])
        self.assertEqual(sum(pars.values()), 15)
        self.assertEqual(pars[1], 3, "the longer par 3 candidate (260) moves, not 240")
        pars, unmet = am.fit_pars({1: 300, 2: 0.0}, [([1, 2], 9)], fill=[2])
        self.assertEqual(pars, {1: 4, 2: 5}, "an unplayed hole moves first")


class SettingsTest(unittest.TestCase):
    """The host's settings: clubs and time zones are data, never code, and per call."""

    def test_settings_of(self):
        zones, states, lon = dict(am.ZONES), dict(am.STATE_ZONES), list(am.LON_ZONES)
        cfg = am.settings_of({"clubs": {"7": "Six"}, "zones": {"cet": [1, False]}, "state_zones": {"XX": "cet"},
                              "lon_zones": [[0, 20, "cet"]]})
        self.assertEqual(cfg["clubs"], {7: "Six"})
        self.assertEqual(am.zone_of({"state": "XX"}, None, cfg), "cet")
        self.assertEqual(am.zone_of({}, 10.0, cfg), "cet")
        self.assertEqual(am.utc_offset_h("cet", T(2024, 7, 1), cfg["zones"]), 1)
        self.assertEqual((am.ZONES, am.STATE_ZONES, am.LON_ZONES), (zones, states, lon), "the defaults never change")
        self.assertIsNone(am.zone_of({"state": "XX"}, None), "the next call without settings: the defaults")
        self.assertEqual(am.settings_of(None)["clubs"], {})

    def test_default_table(self):
        with tempfile.TemporaryDirectory() as t:
            write_mixed_fixture(Path(t) / "raw")
            out = build(Path(t) / "raw")
        a = next(r for r in out["rounds"] if r["id"].startswith("2023-07-01-hilltop"))
        self.assertEqual(a["clubs"], {"7 Iron": 15, "Driver": 5, "Pitching Wedge": 4},
                         "no settings and no bag: Arccos's codes by the default table (putts aren't counted)")
        self.assertTrue(all(s.get("club") == "Putter" for s in a["shots"] if s["type"] == "putt"))

    def test_host_clubs_win(self):
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            write_bag(raw / "arccos", BAG)
            out = build(raw, settings={"clubs": {"1": "Big Stick", "12": "Putter"}})
        a = next(r for r in out["rounds"] if r["id"].startswith("2023-07-01-hilltop"))
        self.assertEqual(a["clubs"]["Big Stick"], 5, "the host's name for clubType 1 wins over the bag's Driver")
        self.assertIn("7 Iron · Example Forged", a["clubs"], "codes the host doesn't name: the bag")
        self.assertTrue(all(s.get("club") == "Putter" for s in a["shots"] if s["type"] == "putt"))

    def test_tee_rating_from_the_rounds_course_version(self):
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            # Version 2 of Test Links with another rating; the rounds still name version 1.
            c = json.loads((raw / "arccos/course-10-1.json").read_text())
            c.update(courseVersion=2, courseTees=[{"teeId": 2, "name": "White", "rating": 60.0, "slope": 100}])
            (raw / "arccos/course-10-2.json").write_text(json.dumps(c))
            out = build(raw)
        est = [p for p in out["handicap"]["history"] if p.get("estimated")]
        self.assertEqual(est[0]["index"], 18.8, "the version-1 tee (70.0/120), not the newer version's")
        self.assertNotIn("arccos_tee_rating_borrowed", out["_dropped"])

    def test_tee_rating_borrowed_from_another_version(self):
        """A tee without a rating in the round's version borrows the newest other version's of the
        same name (case and spacing aside); pars stay the version's own."""
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            v1 = json.loads((raw / "arccos/course-10-1.json").read_text())
            v1["courseTees"] = [{"teeId": 2, "name": "White ", "rating": None, "slope": 72}]
            (raw / "arccos/course-10-1.json").write_text(json.dumps(v1))
            for ver, tees in [(2, [{"teeId": 5, "name": "WHITE", "rating": 70.0, "slope": 120}]),
                              (3, [{"teeId": 6, "name": "white", "rating": 0, "slope": 0},         # unrated: passed over
                                   {"teeId": 7, "name": "Blue", "rating": 60.0, "slope": 100}]),   # another tee
                              (4, [{"teeId": 8, "name": "white", "rating": 71.0, "slope": None}])]:  # no slope
                (raw / f"arccos/course-10-{ver}.json").write_text(json.dumps({**v1, "courseVersion": ver, "mensPar": 70, "courseTees": tees}))
            out = build(raw)
            est = [p for p in out["handicap"]["history"] if p.get("estimated")]
            self.assertEqual(est[0], {"date": "2023-11-19", "index": 18.8, "estimated": True},
                             "version 2's WHITE 70.0/120: the newest with both")
            self.assertEqual(out["_dropped"].get("arccos_tee_rating_borrowed"), 13, "every mapped Test Links round (only 18-hole ones count for the index)")
            self.assertEqual(sum(h["par"] for h in out["courses"]["test"]["holes"]), 72, "pars untouched")
            # No version with a rated tee of that name: no rating, nothing invented.
            for ver in (2, 4):
                (raw / f"arccos/course-10-{ver}.json").unlink()
            out = build(raw)
        self.assertFalse([p for p in out["handicap"]["history"] if p.get("estimated")])
        self.assertNotIn("arccos_tee_rating_borrowed", out["_dropped"])

    def test_tee_rating_no_borrow_for_a_rated_tee(self):
        courses = {(1, 1): {"courseTees": [{"teeId": 2, "name": "Gold", "rating": 68.0, "slope": 118}]},
                   (1, 2): {"courseTees": [{"teeId": 2, "name": "Gold", "rating": 70.0, "slope": 125}]},
                   (2, 2): {"courseTees": [{"teeId": 2, "name": "Gold", "rating": 71.0, "slope": 130}]}}
        r = {"courseId": 1, "courseVersion": 1, "teeId": 2}
        self.assertEqual(am.tee_rating(r, courses), ({"rating": 68.0, "slope": 118}, False))
        courses[(1, 1)]["courseTees"][0]["rating"] = None
        self.assertEqual(am.tee_rating(r, courses), ({"rating": 70.0, "slope": 125}, True), "same course only")
        self.assertEqual(am.tee_rating({**r, "teeId": 9}, courses), (None, False), "a tee the version lacks: no name to match")


# ---------- the bag ----------

# bag.json as the arccos-export fork (https://github.com/davidhexd/arccos-export) writes it
# (GET /users/{userId}/bags/{bagId}: bagId,
# bagVersion, noOfClubs, clubs[]: clubId, clubType, clubMakeOther, clubModelOther, isDeleted,
# startDate, endDate, clubMakeId, clubModelId, sensorTypeId; no loft field); invented makes and models.
BAG = {"bagId": 77, "bagVersion": 3, "noOfClubs": 4, "clubs": [
    {"clubId": 3, "clubType": 1, "clubMakeOther": "", "clubModelOther": "", "isDeleted": "F", "startDate": "2023-01-01T00:00:00Z", "endDate": None},
    {"clubId": 5, "clubType": 8, "clubMakeOther": "Example", "clubModelOther": "Forged", "isDeleted": "F", "startDate": "2023-01-01T00:00:00Z", "endDate": None},
    {"clubId": 7, "clubType": 11, "clubMakeOther": None, "clubModelOther": None, "isDeleted": "F",   # not deleted, but ended:
     "startDate": "2023-01-01T00:00:00Z", "endDate": "2023-09-01T00:00:00Z", "clubMakeId": 0, "clubModelId": 0, "sensorTypeId": 1},  # still names its shots
    {"clubId": 9, "clubType": 12, "clubMakeOther": "Sample", "clubModelOther": "Blade", "isDeleted": "F", "startDate": "2023-01-01T00:00:00Z", "endDate": None},
]}
SWITCH = "2024-03-01"   # fixture (b): the driver in slot 3 retired, a new one in slot 20


def write_bag(d: Path, bag: dict, new_driver_from: str | None = None) -> None:
    (d / "bag.json").write_text(json.dumps(bag))
    if new_driver_from:   # the rounds from that day on swing the new driver (slot 20)
        for p in d.glob("round-*.json"):
            r = json.loads(p.read_text())
            if r["startTime"][:10] >= new_driver_from:
                for h in r["holes"]:
                    for s in h["shots"]:
                        if s["clubType"] == 1:
                            s["clubId"] = 20
                p.write_text(json.dumps(r))


def standalone(raw: Path, settings: dict | None = None) -> dict:
    gm.COURSE_DIR, gm.ALIASES = raw.parent / "none", raw.parent / "none.json"
    with contextlib.redirect_stderr(io.StringIO()):
        return am.convert(raw / "arccos", settings)


class BagTest(unittest.TestCase):
    def club_rows(self, out) -> dict:
        rows: dict[str, int] = {}
        for r in out["rounds"]:
            for k, v in (r.get("clubs") or {}).items():
                rows[k] = rows.get(k, 0) + v
        return rows

    def test_a_bag(self):
        """(a) A bag: the driver (no make or model) and a 7 iron with them."""
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            write_bag(raw / "arccos", BAG)
            out = standalone(raw)
        rows = self.club_rows(out)
        self.assertEqual(set(rows), {"Driver", "7 Iron · Example Forged", "Pitching Wedge"},
                         "a club whose endDate has passed (isDeleted F) still names later shots by its clubId")
        putts = [s for r in out["rounds"] for s in r.get("shots") or [] if s["type"] == "putt"]
        self.assertTrue(putts and all(s.get("club") == "Putter · Sample Blade" for s in putts), "a named putter still names putts")
        disp = json.dumps(out.get("dispersion"))
        self.assertIn('"mid"', disp, "a 7 iron with its make and model is still a mid iron")
        self.assertIn('"driver"', disp)

    def test_b_retired_driver(self):
        """(b) The same bag with slot 3 retired and a new driver in slot 20, rounds on both sides."""
        bag = json.loads(json.dumps(BAG))
        bag["clubs"][0].update(isDeleted="T", endDate=SWITCH + "T00:00:00Z")
        bag["clubs"].append({"clubId": 20, "clubType": 1, "clubMakeOther": "", "clubModelOther": "", "isDeleted": "F",
                             "startDate": SWITCH + "T00:00:00Z", "endDate": None})
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            write_bag(raw / "arccos", bag, new_driver_from=SWITCH)
            out = standalone(raw)
        by_date = {r["start"][:10]: r for r in out["rounds"]}
        old, new = by_date["2023-07-01"], by_date["2025-03-28"]
        self.assertEqual({k for k in old["clubs"] if k.startswith("Driver")}, {"Driver (to 2024-02)"}, "the retired club still names its rounds")
        self.assertEqual({k for k in new["clubs"] if k.startswith("Driver")}, {"Driver (from 2024-06)"})
        rows = self.club_rows(out)
        self.assertEqual(sorted(k for k in rows if k.startswith("Driver")), ["Driver (from 2024-06)", "Driver (to 2024-02)"],
                         "two drivers, two rows, by the months each was swung")

    def test_c_no_bag(self):
        """(c) No bag.json: the default table, hybrids and wedges generic, 0 and unknown codes none."""
        names = am.ClubNames({}, None, [])
        got = [names({"clubType": t, "clubId": 4}, "2024-01-01") for t in (1, 8, 12, 35, 49, 0, 99, None)]
        self.assertEqual(got, ["Driver", "7 Iron", "Putter", "Hybrid", "Wedge", None, None, None])
        self.assertEqual([am.type_name(t) for t in (2, 3, 11, 13, 18, 47, 55, 54)],
                         ["3 Wood", "5 Wood", "Pitching Wedge", "Wedge", "Hybrid", "Wedge", "Wedge", "3 Iron"])

    def test_d_slot_missing_from_bag(self):
        """(d) A shot whose clubId isn't in the bag falls back to the table."""
        names = am.ClubNames({}, BAG, [])
        self.assertEqual(names({"clubType": 8, "clubId": 5}, "2024-01-01"), "7 Iron · Example Forged")
        self.assertEqual(names({"clubType": 8, "clubId": 42}, "2024-01-01"), "7 Iron")
        self.assertEqual(names({"clubType": 0, "clubId": 0}, "2024-01-01"), None)
        self.assertEqual(names({"clubType": 8, "clubId": 0}, "2024-01-01"), None, "clubId 0 is Arccos's no club")

    def test_bag_details(self):
        bag = {"clubs": [
            {"clubId": 1, "clubType": 49, "clubMakeOther": "Example", "clubModelOther": "Spin 54.10", "isDeleted": "F"},
            {"clubId": 2, "clubType": 51, "clubMakeOther": "Example", "clubModelOther": "Spin", "isDeleted": "F"},
            {"clubId": 3, "clubType": 7, "clubMakeOther": "Example", "clubModelOther": "X100", "isDeleted": "F"},
            {"clubId": 4, "clubType": 36, "clubMakeOther": "", "clubModelOther": "", "isDeleted": "T"},
        ]}
        names = am.ClubNames({}, bag, [])
        day = "2024-01-01"
        self.assertEqual(names({"clubType": 49, "clubId": 1}, day), "54° Wedge · Example Spin 54.10", "a loft in the model names the wedge")
        self.assertEqual(names({"clubType": 51, "clubId": 2}, day), "Wedge · Example Spin")
        self.assertEqual(names({"clubType": 8, "clubId": 3}, day), "7 Iron", "types disagree: the shot's type, no make or model")
        self.assertEqual(names({"clubType": 36, "clubId": 4}, day), "Hybrid", "a deleted club still names its shots")
        self.assertEqual(am.club_kind("54° Wedge · Example Spin 54.10"), "54° Wedge")
        self.assertEqual(am.club_kind("Driver (to 2024-02)"), "Driver")
        self.assertEqual(am.ClubNames({}, {"clubs": "odd"}, [])({"clubType": 1, "clubId": 3}, day), "Driver", "a malformed bag: the table")

    def test_arccos_export_names(self):
        """arccos-export's own file names (round_<id>.json) read the same; a round under both names counts once."""
        with tempfile.TemporaryDirectory() as t:
            raw = Path(t) / "raw"
            write_mixed_fixture(raw)
            before = standalone(raw)
            for p in sorted((raw / "arccos").glob("round-*.json"))[::2]:
                p.rename(p.with_name(p.name.replace("round-", "round_")))
            (raw / "arccos" / "round_102.json").write_text((raw / "arccos" / "round-102.json").read_text())   # both names
            after = standalone(raw)
        self.assertEqual([r["id"] for r in after["rounds"]], [r["id"] for r in before["rounds"]])

    def test_reused_slot(self):
        """A slot listed twice (unconfirmed whether Arccos does this): the club in the bag that day."""
        bag = {"clubs": [
            {"clubId": 6, "clubType": 2, "clubMakeOther": "Old", "clubModelOther": "", "isDeleted": "T", "startDate": "2023-01-01", "endDate": "2024-01-01"},
            {"clubId": 6, "clubType": 2, "clubMakeOther": "New", "clubModelOther": "", "isDeleted": "F", "startDate": "2024-01-01", "endDate": None},
        ]}
        names = am.ClubNames({}, bag, [])
        self.assertEqual(names({"clubType": 2, "clubId": 6}, "2023-06-01"), "3 Wood · Old")
        self.assertEqual(names({"clubType": 2, "clubId": 6}, "2024-06-01"), "3 Wood · New")


class StandaloneTest(unittest.TestCase):
    def test_convert_raw_export(self):
        with tempfile.TemporaryDirectory() as t:
            write_mixed_fixture(Path(t) / "raw")
            gm.COURSE_DIR, gm.ALIASES = Path(t) / "none", Path(t) / "none.json"
            with contextlib.redirect_stderr(io.StringIO()):
                out = am.convert(Path(t) / "raw" / "arccos", {"clubs": {"1": "Big Stick"}})
                again = am.convert(Path(t) / "raw" / "arccos")
        self.assertTrue(out["rounds"])
        self.assertTrue(all(r["source"] == "arccos" for r in out["rounds"]), "an Arccos export alone")
        self.assertTrue(any(p.get("estimated") for p in out["handicap"]["history"]), "the estimated index")
        self.assertTrue(any(s.get("club") == "Big Stick" for r in out["rounds"] for s in r.get("shots") or []))
        self.assertFalse(any(s.get("club") == "Big Stick" for r in again["rounds"] for s in r.get("shots") or []),
                         "a later call without settings doesn't keep an earlier caller's clubs")
        self.assertTrue(any(s.get("club") == "Driver" for r in again["rounds"] for s in r.get("shots") or []))



class FirstPuttTest(unittest.TestCase):
    """firstPuttFt: the first putt's start to the pin, in feet; none without a shot before it,
    and none past FIRST_PUTT_MAX_FT."""
    def hole(self, putts, start, pin=(37.0, -122.0), n_before=2):
        sh = [{"startLat": 37.001, "startLong": -122.0, "shouldIgnore": "F"} for _ in range(n_before)]
        sh += [{"startLat": start[0], "startLong": start[1], "shouldIgnore": "F"}] + [{"startLat": pin[0], "startLong": pin[1], "shouldIgnore": "F"} for _ in range(putts - 1)]
        return {"putts": putts, "pinLat": pin[0], "pinLong": pin[1], "shots": sh}

    def test_distance(self):
        ft = am.first_putt_ft(self.hole(2, (37.0 + 20 * 0.3048 / 111195, -122.0)))
        self.assertAlmostEqual(ft, 20.0, delta=0.2)

    def test_chip_in_and_putt_first(self):
        self.assertIsNone(am.first_putt_ft(self.hole(0, (37.0, -122.0))))
        self.assertIsNone(am.first_putt_ft(self.hole(2, (37.00001, -122.0), n_before=0)))

    def test_far(self):
        h = self.hole(2, (37.0 + 200 * 0.3048 / 111195, -122.0))
        self.assertIsNone(am.first_putt_ft(h))
        self.assertTrue(am.ft_far(h))


if __name__ == "__main__":
    unittest.main()

