"""The bundled demos: python3 -m unittest discover -s tests"""
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from season_sketch.providers.fixture import DEFAULT, DEMOS, FixtureProvider  # noqa: E402


class FixtureTest(unittest.TestCase):
    def test_default_is_pebble(self):
        self.assertEqual(DEFAULT, "pebble-beach")
        self.assertEqual(FixtureProvider().golf_json()["player"]["homeCourse"], "pebble-beach")

    def test_pebble_round_is_the_public_card(self):
        g = FixtureProvider("pebble-beach").golf_json()
        self.assertEqual(g["player"]["name"], "The champion")
        self.assertNotIn("handicap", g)
        self.assertNotIn("placeholder", g)
        (r,) = g["rounds"]
        pars = [h["par"] for h in g["courses"]["pebble-beach"]["holes"]]
        strokes = [h["strokes"] for h in r["holes"]]
        self.assertEqual(sum(pars), 71)
        self.assertEqual(strokes, [4, 4, 4, 4, 3, 5, 3, 4, 4, 3, 4, 2, 3, 4, 4, 4, 3, 5])
        self.assertEqual(r["source"], "reconstructed")
        self.assertIn("illustrative", r["credit"])
        # One drawn shot per stroke, holed out on every hole; no invented putting or club stats.
        for n, s in enumerate(strokes, 1):
            shots = [x for x in r["shots"] if x["hole"] == n]
            self.assertEqual(len(shots), s, n)
            self.assertEqual(shots[-1]["lie"], "hole", n)
        self.assertFalse(any("putts" in h for h in r["holes"]))
        self.assertFalse(any("club" in x for x in r["shots"]))
        for k in ("clubs", "distanceKm", "longestDrive"):
            self.assertNotIn(k, r)

    def test_harding_park_is_the_invented_golfer(self):
        g = FixtureProvider("harding-park").golf_json()
        self.assertTrue(g["placeholder"])
        self.assertEqual(g["player"]["name"], "Sam Sample")

    def test_unknown_course(self):
        with self.assertRaises(ValueError):
            FixtureProvider("augusta")
        self.assertEqual(set(DEMOS), {"pebble-beach", "harding-park"})


if __name__ == "__main__":
    unittest.main()
