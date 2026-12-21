"""schema/rounds.schema.json, the stdlib validator and rules R1-R9: python3 -m unittest discover -s tests

The fixtures in tests/fixtures/rounds/ are shared with any other implementation: every valid/*.json passes; every invalid/*.json fails with exactly the {path, rule}
pairs in its .expect.json. When the jsonschema package is installed, the validator is also
checked against it (same verdict on every fixture and on generated variants), so the subset it
implements can't drift from the standard.
"""
import copy
import json
import random
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from season_sketch.check import check  # noqa: E402
from season_sketch.schema import Validator, load_schema  # noqa: E402

FIX = ROOT / "tests/fixtures/rounds"
NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
try:
    import jsonschema
except ImportError:
    jsonschema = None


def fixtures(kind):
    return sorted(p for p in (FIX / kind).glob("*.json") if not p.name.endswith(".expect.json"))


class FixturesTest(unittest.TestCase):
    def test_valid(self):
        self.assertGreaterEqual(len(fixtures("valid")), 4)
        for p in fixtures("valid"):
            with self.subTest(p.name):
                r = check(json.loads(p.read_text()), size=p.stat().st_size, now=NOW)
                self.assertEqual(r["errors"], [])

    def test_invalid(self):
        self.assertGreaterEqual(len(fixtures("invalid")), 15)
        for p in fixtures("invalid"):
            with self.subTest(p.name):
                expect = json.loads(p.with_name(p.stem + ".expect.json").read_text())
                got = check(json.loads(p.read_text()), now=NOW)["errors"]
                self.assertEqual(sorted((e["path"], e["rule"]) for e in got), sorted((e["path"], e["rule"]) for e in expect))
                for e in got:
                    self.assertTrue(e["problem"] and "regex" not in e["problem"], e)

    def test_examples_are_fixtures(self):
        for name in ("rounds.json", "rounds.example.json", "rounds-scores.json"):
            self.assertEqual(check(json.loads((ROOT / "examples" / name).read_text()), now=NOW)["errors"], [], name)
        # The generated history runs to 13 December 2026, after NOW: checked as of the day after.
        shots = check(json.loads((ROOT / "examples/rounds-shots.json").read_text()), now=datetime(2026, 12, 14, 12, tzinfo=timezone.utc))
        self.assertEqual(shots["errors"], [])
        self.assertEqual(shots["warnings"], [])


class MessagesTest(unittest.TestCase):
    def problems(self, doc):
        return {e["path"]: e["problem"] for e in check(doc, now=NOW)["errors"]}

    def test_wording(self):
        base = json.loads((ROOT / "examples/rounds.json").read_text())
        d = copy.deepcopy(base)
        d["rounds"][0]["holes"][0]["shots"] = [{"n": 1, "from": [37.7, -122.4]}]
        d["rounds"][0]["holes"][1]["strokes"] = "five"
        d["rounds"][0]["start"] = "2026-05-02T08:10:00"
        d["rounds"][0]["course"]["location"] = [449891000, -1460000000]
        p = self.problems(d)
        self.assertIn("did you mean frm?", p["/rounds/0/holes/0/shots/0/from"])
        self.assertEqual(p["/rounds/0/holes/1/strokes"], 'expected a whole number, got "five"')
        self.assertIn("UTC offset", p["/rounds/0/start"])
        self.assertIn("semicircles", p["/rounds/0/course/location"])

    def test_all_problems_at_once(self):
        d = json.loads((ROOT / "examples/rounds.json").read_text())
        d["rounds"].append(copy.deepcopy(d["rounds"][0]))
        d["rounds"][0]["holes"][2]["strokes"] = 1.5
        d["rounds"][1]["holes"][0]["puts"] = 2
        d["rounds"][1]["holes"][4].update(strokes=1, putts=3)  # R5, checked although round 0 is broken
        # Every independent problem at once: a schema error in round 0, another in round 1's hole 0,
        # and R5 on round 1's hole 4, which is still checked.
        self.assertEqual(set(self.problems(d)), {"/rounds/0/holes/2/strokes", "/rounds/1/holes/0/puts", "/rounds/1/holes/4/strokes"})

    def test_warnings_and_skips(self):
        d = json.loads((ROOT / "tests/fixtures/rounds-shots-one.json").read_text())
        # A course near Greenwich, where a swapped [lon, lat] pair is still in range.
        r0 = d["rounds"][0]
        dlat, dlon = 51.47 - 37.7, -0.01 + 122.4
        r0["course"]["location"] = [51.47, -0.01]
        for hole in r0["holes"]:
            hole.pop("pin", None)
            for s in hole.get("shots", []):
                s["frm"], s["to"] = [s["frm"][0] + dlat, s["frm"][1] + dlon], [s["to"][0] + dlat, s["to"][1] + dlon]
            for p in hole.get("penalty_list", []):
                p["frm"], p["drop"] = [p["frm"][0] + dlat, p["frm"][1] + dlon], [p["drop"][0] + dlat, p["drop"][1] + dlon]
        h = r0["holes"][0]
        h["strokes"] = 6  # R5: 4 shots + 1 penalty = 5
        h["shots"][1]["to"] = [h["shots"][1]["to"][1], h["shots"][1]["to"][0]]  # R8: swapped
        d["rounds"][0]["status"] = "simulator"
        r = check(d, now=NOW)
        self.assertEqual(r["errors"], [])
        self.assertEqual({(w["path"], w["rule"]) for w in r["warnings"]},
                         {("/rounds/0/holes/0/strokes", "R5"), ("/rounds/0/holes/0/shots/1/to", "R8")})
        self.assertEqual([(s["path"], s["rule"]) for s in r["skipped"]], [("/rounds/0", "R9")])

    def test_just_finished_round_is_drawn(self):
        """No settle wait (2026-12-21): a complete round that ended minutes ago is not skipped."""
        d = json.loads((ROOT / "examples/rounds.json").read_text())
        r0 = d["rounds"][0]
        r0["start"], r0["end"] = "2026-11-30T19:00:00Z", "2026-11-30T23:50:00Z"
        r0.pop("time_zone", None)
        r = check(d, now=NOW)
        self.assertEqual(r["errors"], [])
        self.assertEqual(r["skipped"], [])
        r0["status"] = "in_progress"
        self.assertEqual([s["path"] for s in check(d, now=NOW)["skipped"]], ["/rounds/0"])

    def test_size_limit(self):
        d = json.loads((ROOT / "examples/rounds.json").read_text())
        self.assertEqual([e["rule"] for e in check(d, size=6 * 1024 * 1024, now=NOW)["errors"]], ["R6"])


@unittest.skipIf(jsonschema is None, "jsonschema not installed (tests only; the library itself has no dependencies)")
class AgreesWithJsonschemaTest(unittest.TestCase):
    def setUp(self):
        self.schema = load_schema()
        self.ref = jsonschema.Draft202012Validator(self.schema)
        self.ours = Validator(self.schema)

    def verdicts(self, doc):
        return (not list(self.ref.iter_errors(doc)), not self.ours.errors(doc))

    def test_fixtures(self):
        self.ref.check_schema(self.schema)
        for p in fixtures("valid") + fixtures("invalid"):
            with self.subTest(p.name):
                a, b = self.verdicts(json.loads(p.read_text()))
                self.assertEqual(a, b)

    def test_generated_variants(self):
        rng = random.Random(7)
        docs = [json.loads(p.read_text()) for p in fixtures("valid")]
        junk = ["x", "", 0, -1, 1.5, 3, 7, 19, 100, 1e9, True, None, [], [1], [91, 0], {}, {"a": 1}, "2026-05-02",
                "2026-05-02T08:10:00Z", "garmin", "tee", "hit", "America/Los_Angeles", "_x"]

        def paths(v, p=()):
            yield p
            if isinstance(v, dict):
                for k, x in v.items():
                    yield from paths(x, p + (k,))
            elif isinstance(v, list):
                for i, x in enumerate(v):
                    yield from paths(x, p + (i,))

        n = 0
        for doc in docs:
            ps = [p for p in paths(doc) if p]
            for _ in range(250):
                d = copy.deepcopy(doc)
                p = rng.choice(ps)
                parent = d
                for k in p[:-1]:
                    parent = parent[k]
                op = rng.random()
                if op < 0.6:
                    parent[p[-1]] = copy.deepcopy(rng.choice(junk))
                elif op < 0.8 and isinstance(parent, dict):
                    parent.pop(p[-1])
                elif isinstance(parent, dict):
                    parent[rng.choice(["puts", "from", "_note", "tee", "picked_up", "meters", "kind"])] = copy.deepcopy(rng.choice(junk))
                a, b = self.verdicts(d)
                self.assertEqual(a, b, json.dumps(d)[:400])
                n += 1
        self.assertGreater(n, 900)


if __name__ == "__main__":
    unittest.main()


class DocsAndCliTest(unittest.TestCase):
    def test_docs_tables_in_sync(self):
        import subprocess
        r = subprocess.run([sys.executable, str(ROOT / "tools/schema-docs.py"), "--check"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)

    def test_build_reports_like_the_checker(self):
        """build runs the checker first: every error with its path and rule, and nothing built."""
        import subprocess
        import tempfile
        cli = str(ROOT / "season-sketch")
        bad = FIX / "invalid/type-strokes.json"
        with tempfile.TemporaryDirectory() as d:
            r = subprocess.run([cli, "build", str(bad), "--no-3d", "--out", d], capture_output=True, text=True)
        self.assertEqual(r.returncode, 1)
        self.assertIn('/rounds/0/holes/3/strokes: expected a whole number, got "five" [type]', r.stderr)
