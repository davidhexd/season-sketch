"""Format 2 through the mapper: python3 -m unittest discover -s tests"""
import copy
import json
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from season_sketch.mapper import map_rounds  # noqa: E402
from season_sketch.providers.rounds import parse  # noqa: E402

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)


def mapped(doc):
    rounds, p, h, _ = parse(doc)
    return map_rounds(rounds, player=p, handicap=h, now=NOW)


def example(name):
    return json.loads((ROOT / "examples" / name).read_text())


class Format2MapperTest(unittest.TestCase):
    def test_shots_example(self):
        # The one-round shots file that was the example before the generated history (tools/gen-example.py).
        g = mapped(json.loads((ROOT / "tests/fixtures/rounds-shots-one.json").read_text()))
        (r,) = g["rounds"]
        # UTC times become the course's local time, and the date and id follow it.
        self.assertEqual(r["start"], "2026-05-23T10:05:00-07:00")
        self.assertEqual(r["end"], "2026-05-23T14:12:00-07:00")
        self.assertEqual(r["id"], "2026-05-23-example")
        self.assertEqual(r["source"], "arccos")
        self.assertEqual((r["tees"], r["teeRating"], r["teeSlope"]), ("Blue", 35.1, 124))
        # Metres on the card become yards.
        self.assertEqual(g["courses"]["example"]["holes"][0], {"par": 4, "yards": 350})
        self.assertEqual([s["type"] for s in r["shots"] if s["hole"] == 1], ["tee", "penalty", "approach", "putt", "putt"])
        self.assertEqual(r["clubs"], {"Driver": 1, "7 Iron": 1})

    def test_scores_example(self):
        g = mapped(example("rounds-scores.json"))
        front, back, full = g["rounds"]
        self.assertEqual(front["source"], "golfpad")
        self.assertEqual(len(front["holes"]), 9)
        # A back nine: 18 entries, the front unscored; the picked-up hole is unscored too.
        self.assertEqual(back["source"], "ghin")
        self.assertEqual(len(back["holes"]), 18)
        self.assertTrue(back["partial"])
        self.assertEqual(back["holes"][:9], [None] * 9)
        self.assertIsNone(back["holes"][13])
        self.assertEqual(back["holes"][9], {"strokes": 6})
        # Date only: drawn at 12:00 local (no zone given, so UTC).
        self.assertEqual(back["start"], "2026-05-16T12:00:00+00:00")
        self.assertTrue(back["timeUnknown"])
        self.assertNotIn("timeUnknown", front)
        # One course: the front nine's pars from round 1, the back nine's from round 2, SI per hole.
        holes = g["courses"]["example"]["holes"]
        self.assertEqual(len(holes), 18)
        self.assertEqual(holes[9], {"par": 4, "handicap": 8})
        # The last round, the one the page features, is a full 18.
        self.assertEqual(len(full["holes"]), 18)
        self.assertNotIn("partial", full)
        self.assertEqual(sum(h["strokes"] for h in full["holes"]), 86)

    def test_back_nine_needs_front_pars(self):
        d = example("rounds-scores.json")
        d["rounds"] = [d["rounds"][1]]
        d["rounds"][0]["course"] = {"name": "Example Municipal Golf Course", "location": [37.7, -122.4]}
        with self.assertRaises(ValueError) as e:
            mapped(d)
        # check (R2) rejects it before the mapper, with the mapper's own rule (holes.missing_pars).
        self.assertIn("/rounds/0/course/holes: this round is drawn as holes 1-18, but no round at this course gives the par of holes 1-9", str(e.exception))

    def test_date_only_with_zone(self):
        d = example("rounds.json")
        d["rounds"][0].update(start="2026-05-02", time_zone="America/Los_Angeles")
        r = mapped(d)["rounds"][0]
        self.assertEqual(r["start"], "2026-05-02T12:00:00-07:00")
        self.assertTrue(r["timeUnknown"])

    def test_inferred_kinds_distance_and_clubs(self):
        d = example("rounds.json")
        h = d["rounds"][0]["holes"][0]  # par 4, 5 strokes
        h["putts"] = 2
        h["shots"] = [{"n": 1, "club": "Driver", "distance_m": 230}, {"n": 2, "club": "7 Iron"},
                      {"n": 3, "club": "Sand Wedge"}, {"n": 4, "club": "Putter"}, {"n": 5, "club": "Putter"}]
        r = mapped(d)["rounds"][0]
        self.assertEqual(r["longestDrive"], {"yards": 252, "hole": 1})
        self.assertEqual(r["clubs"], {"Driver": 1, "7 Iron": 1, "Sand Wedge": 1})
        self.assertNotIn("shots", r)  # no positions, so nothing to draw

    def test_round_handicaps_make_the_chart(self):
        d = example("rounds.json")
        second = copy.deepcopy(d["rounds"][0])
        second["start"] = "2026-06-02T08:10:00-07:00"
        d["rounds"][0]["handicap"] = {"index": 21.9}
        second["handicap"] = {"index": 21.4, "course_handicap": 22}
        d["rounds"].append(second)
        g = mapped(d)
        self.assertEqual(g["handicap"], {"index": 21.4, "history": [{"date": "2026-05-02", "index": 21.9}, {"date": "2026-06-02", "index": 21.4}]})

    def test_format1_output_unchanged(self):
        # The format-1 examples map as before: manual source, same ids, starts and holes.
        g = mapped(example("rounds.example.json"))
        r = g["rounds"][0]
        self.assertEqual((r["id"], r["source"], r["start"]), ("2026-05-02-example-muni", "manual", "2026-05-02T08:10:00-07:00"))
        self.assertEqual(r["holes"][2], {"strokes": 7, "putts": 3, "penalties": 1})
        self.assertEqual(g["handicap"]["index"], 21.4)


class CheckMatchesBuildTest(unittest.TestCase):
    """Whatever check passes, the mapper draws without a missing par or a malformed round."""

    def test_generated_variants(self):
        import random
        from season_sketch.check import check
        rng = random.Random(11)
        fix = sorted((ROOT / "tests/fixtures/rounds/valid").glob("*.json"))
        n = 0
        for p in fix:
            doc = json.loads(p.read_text())
            for _ in range(150):
                d = copy.deepcopy(doc)
                r = rng.choice(d["rounds"])
                op = rng.randrange(5)
                holes = r["holes"]
                if op == 0 and len(holes) > 1:
                    del holes[rng.randrange(len(holes))]
                elif op == 1:
                    holes[0]["number"] = rng.choice([1, 2, 5, 10, 12])
                elif op == 2:
                    rng.choice(holes).pop("par", None)
                elif op == 3:
                    holes.extend(copy.deepcopy(holes[: rng.randrange(1, 5)]))
                    for h in holes:
                        h.pop("number", None)
                    holes[:] = holes[:18]
                elif op == 4 and isinstance(r["course"], dict):
                    r["course"].pop("holes", None)
                if check(d, now=NOW)["errors"]:
                    continue
                n += 1
                rounds, pl, hc, _ = parse(d)
                try:
                    g = map_rounds(rounds, player=pl, handicap=hc, now=NOW)
                except ValueError as e:
                    self.assertIn("no rounds to draw", str(e))
                    self.assertNotIn("par", str(e))
                    continue
                self.assertFalse({"no par", "malformed"} & set(g.get("_dropped", {})), json.dumps(d)[:300])
        self.assertGreater(n, 200)

    def test_longest_drive_par_4_and_5_only(self):
        d = example("rounds.json")
        d["rounds"][0]["holes"][1]["shots"] = [{"n": 1, "distance_m": 180}]  # hole 2 is a par 3
        d["rounds"][0]["holes"][0]["shots"] = [{"n": 1, "distance_m": 150}]
        self.assertEqual(mapped(d)["rounds"][0]["longestDrive"], {"yards": 164, "hole": 1})

    def test_build_summary_uses_local_dates(self):
        import tempfile
        from season_sketch.cli import _summary
        d = example("rounds.json")
        d["rounds"][0].update(start="2026-05-24T03:00:00Z", time_zone="America/Los_Angeles")
        with tempfile.TemporaryDirectory() as t:
            f = Path(t) / "rounds.json"
            f.write_text(json.dumps(d))
            out = _summary(f)
        self.assertIn("2026-05-23 to 2026-05-23", out)


if __name__ == "__main__":
    unittest.main()
