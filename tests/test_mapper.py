"""The generic mapper and the rounds-file provider: python3 -m unittest discover -s tests"""
import json
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from season_sketch import model as M  # noqa: E402
from season_sketch.mapper import first_putt_ft, map_rounds  # noqa: E402
from season_sketch.providers.rounds import RoundsError, RoundsFileProvider, parse  # noqa: E402

NOW = datetime(2026, 12, 1, tzinfo=timezone.utc)
COURSE = M.CourseRef(name="Example Golf Club", location=(37.7, -122.4),
                     holes=[M.CourseHole(number=i + 1, par=4, stroke_index=i + 1) for i in range(9)])


def rnd(start, strokes, status="complete", shots=None):
    holes = [M.Hole(number=i + 1, par=4, strokes=s, putts=2 if s else None) for i, s in enumerate(strokes)]
    if shots:
        holes[0].shots = shots
    return M.Round(id=f"t:{start}", provider="t", start=start, end=start, course=COURSE, holes=holes, status=status)


class MapperTest(unittest.TestCase):
    def map(self, rounds):
        return map_rounds(rounds, player=M.Player("Sam Sample"), handicap=M.Handicap(20.1, [("2026-05-01", 20.1)]), now=NOW)

    def test_basic_round(self):
        g = self.map([rnd("2026-05-01T08:00:00-07:00", [5] * 9)])
        self.assertEqual(g["schema"], 2)
        self.assertEqual(list(g["courses"]), ["example"])
        r = g["rounds"][0]
        self.assertEqual(r["id"], "2026-05-01-example")
        self.assertEqual(len(r["holes"]), 9)
        self.assertNotIn("partial", r)
        self.assertEqual(g["player"]["homeCourse"], "example")

    def test_skips_and_partials(self):
        g = self.map([
            rnd("2026-05-01T08:00:00-07:00", [5] * 9, status="simulator"),
            rnd("2026-05-02T08:00:00-07:00", [5, 5, 5, 5, 5, None, None, None, None]),
            rnd("2026-05-03T08:00:00-07:00", [5, 5, None, None, None, None, None, None, None]),
            rnd("2026-11-30T23:30:00+00:00", [5] * 9, status="in_progress"),
            rnd("2026-11-30T23:50:00+00:00", [5] * 9),  # finished 10 minutes before NOW: drawn
            rnd("2026-05-04T08:00:00-07:00", [5] * 9),
        ])
        self.assertEqual([r["id"] for r in g["rounds"]], ["2026-05-02-example", "2026-05-04-example", "2026-11-30-example"])
        self.assertTrue(g["rounds"][0]["partial"])
        self.assertIsNone(g["rounds"][0]["holes"][5])
        self.assertEqual(g["_dropped"], {"simulator": 1, "too few holes": 1, "in_progress": 1})

    def test_shots_and_bounds(self):
        near, far = (37.7001, -122.4001), (37.9, -122.4)
        shots = [M.Shot(1, "tee", frm=(37.7, -122.4), to=near, club="Driver", lie_after="fairway"),
                 M.Shot(2, "approach", frm=near, to=(37.7002, -122.4002)),
                 M.Shot(3, "approach", frm=near, to=far)]
        g = self.map([rnd("2026-05-01T08:00:00-07:00", [5] * 9, shots=shots)])
        s = g["rounds"][0]["shots"]
        self.assertEqual([x["type"] for x in s], ["tee", "approach"])
        self.assertEqual(s[0]["lie"], "fairway")

    def test_second_round_same_day(self):
        g = self.map([rnd("2026-05-01T08:00:00-07:00", [5] * 9), rnd("2026-05-01T14:00:00-07:00", [4] * 9)])
        self.assertEqual([r["id"] for r in g["rounds"]], ["2026-05-01-example", "2026-05-01-example-2"])

    def test_handicap_optional(self):
        g = map_rounds([rnd("2026-05-01T08:00:00-07:00", [5] * 9)], now=NOW)
        self.assertNotIn("handicap", g)


class RoundsFileTest(unittest.TestCase):
    def test_example_validates(self):
        g = RoundsFileProvider().golf_json(ROOT / "examples/rounds.example.json")
        self.assertEqual(g["player"]["name"], "Sam Sample")
        self.assertEqual(g["handicap"]["index"], 21.4)
        self.assertEqual(g["rounds"][0]["holes"][2], {"strokes": 7, "putts": 3, "penalties": 1})


class ShortFormTest(unittest.TestCase):
    """The short rounds.json fixture and the lenient fields."""

    def test_scores_only_example(self):
        g = RoundsFileProvider().golf_json(ROOT / "examples/rounds.json")
        self.assertEqual(g["player"]["name"], "Sam Sample")
        self.assertNotIn("handicap", g)
        (r,) = g["rounds"]
        self.assertEqual(len(r["holes"]), 9)
        self.assertEqual([h["par"] for h in g["courses"]["example-muni"]["holes"]], [4, 3, 5, 4, 4, 3, 4, 5, 4])

    def test_course_as_a_name_shares_location(self):
        holes = [{"par": 4, "strokes": 5}] * 9
        rounds, _, _, _ = parse({"rounds": [
            {"start": "2026-05-01T08:00:00-07:00", "course": {"name": "Muni", "location": [37.7, -122.4]}, "holes": holes},
            {"start": "2026-05-08T08:00:00-07:00", "course": "Muni", "holes": holes}]})
        self.assertEqual(rounds[1].course.location, (37.7, -122.4))
        self.assertEqual([h.number for h in rounds[1].holes], list(range(1, 10)))
        self.assertTrue(rounds[1].id)

    def test_pars_from_course_holes(self):
        rounds, _, _, _ = parse({"rounds": [{"start": "2026-05-01T08:00:00-07:00", "course": {"name": "Muni", "location": [37.7, -122.4],
                              "holes": [{"par": 3}] * 9}, "holes": [{"strokes": 3}] * 9}]})
        self.assertEqual({h.par for h in rounds[0].holes}, {3})

    def test_errors_name_the_field(self):
        ok = {"start": "2026-05-01T08:00:00-07:00", "course": {"name": "Muni", "location": [37.7, -122.4]},
              "holes": [{"par": 4, "strokes": 5}] * 9}
        cases = [
            ({"holes": [{"par": 4, "strokes": 5}] * 8 + [{"par": 4, "strokes": "5"}]}, "/rounds/0/holes/8/strokes: expected a whole number"),
            ({"holes": [{"par": 4, "strokes": 5}] * 19}, "/rounds/0/holes: has 19 entries; at most 18"),
            ({"holes": [{"strokes": 5}] * 9}, "/rounds/0/holes/0/par: missing"),
            ({"start": "2026-05-01T08:00"}, "/rounds/0/start: needs a date (YYYY-MM-DD) or a date and time with a UTC offset"),
            ({"course": {"name": "Muni", "location": [137, 0]}}, "/rounds/0/course/location: expected [latitude, longitude]"),
        ]
        for patch, msg in cases:
            with self.subTest(msg=msg):
                with self.assertRaises(RoundsError) as e:
                    parse({"rounds": [{**ok, **patch}]})
                self.assertIn(msg, str(e.exception))
        with self.assertRaises(RoundsError) as e:
            parse({"player": {"hand": "both"}, "rounds": [ok]})
        self.assertIn("/player/hand", str(e.exception))


OK_ROUND = {"start": "2026-05-01T08:00:00-07:00", "course": {"name": "Muni", "location": [37.7, -122.4]},
            "holes": [{"par": 4, "strokes": 5}] * 9}


class ReviewFixesTest(unittest.TestCase):
    """Step (a) review: hole numbers, round fields, settings, handicap history, skipped rounds."""

    def err(self, d):
        with self.assertRaises(RoundsError) as e:
            parse(d)
        return str(e.exception)

    def test_repeated_hole_number(self):
        holes = [{"par": 4, "strokes": 5}, {"number": 1, "par": 3, "strokes": 4}] + [{"par": 4, "strokes": 5}] * 7
        self.assertIn("/rounds/0/holes/1/number: hole 1 appears twice (also /rounds/0/holes/0)",
                      self.err({"rounds": [{**OK_ROUND, "holes": holes}]}))

    def test_back_nine_numbers_follow(self):
        holes = [{"number": 10, "par": 4, "strokes": 5}] + [{"par": 4, "strokes": 5}] * 8
        course = {**OK_ROUND["course"], "holes": [{"par": 4}] * 18}  # a back nine is drawn as 1-18: the card gives 1-9
        rounds, _, _, _ = parse({"rounds": [{**OK_ROUND, "course": course, "holes": holes}]})
        self.assertEqual([h.number for h in rounds[0].holes], list(range(10, 19)))

    def test_round_fields(self):
        for patch, msg in [({"distance_km": "x"}, "/rounds/0/distance_km: expected a number"),
                           ({"clubs": "x"}, "/rounds/0/clubs: expected an object"),
                           ({"clubs": [1, 2]}, "/rounds/0/clubs: expected an object"),
                           ({"clubs": {"Driver": "x"}}, "/rounds/0/clubs/Driver: expected a whole number"),
                           ({"status": "weird"}, "/rounds/0/status: expected one of \"complete\""),
                           ({"id": 5}, "/rounds/0/id: expected text")]:
            with self.subTest(msg=msg):
                self.assertIn(msg, self.err({"rounds": [{**OK_ROUND, **patch}]}))

    def test_settings(self):
        for patch, msg in [({"out": 5}, "/out: expected text"),
                           ({"site": "x"}, "site: expected an object"),
                           ({"site": {"titel": "x"}}, "site.titel: unknown setting"),
                           ({"site": {"title": 3}}, "site.title: expected text"),
                           ({"site": {"repoLink": "https://x.test/"}}, "site.repoLink: expected an object"),
                           ({"site": {"repoLink": {"url": "javascript:alert(1)"}}}, "site.repoLink.url: expected an http(s) URL"),
                           ({"site": {"repoLink": {"url": "https://x.test/", "label": 3}}}, "site.repoLink.label: expected text"),
                           ({"site": {"repoLink": {"url": "https://x.test/", "href": "y"}}}, "site.repoLink.href: unknown setting"),
                           ({"player": {"name": "A", "age": 3}}, "/player/age: unknown field 'age'"),
                           ({"colour": "red"}, "/colour: unknown field 'colour'")]:
            with self.subTest(msg=msg):
                self.assertIn(msg, self.err({"rounds": [OK_ROUND], **patch}))
        parse({"$schema": "x", "_note": "ok", "rounds": [OK_ROUND], "site": {"title": "T"}, "out": "site"})
        parse({"rounds": [OK_ROUND], "site": {"repoLink": {"url": "https://example.com/season-sketch", "label": "Season Sketch on GitHub"}}})
        parse({"rounds": [OK_ROUND], "site": {"repoLink": {"url": "https://example.com/"}}})

    def test_handicap_history(self):
        for bad in (["2026-05-01", "x"], ["May 1", 20.1], [20.1]):
            with self.subTest(bad=bad):
                self.assertIn("/handicap/history/0", self.err({"rounds": [OK_ROUND], "handicap": {"index": 20, "history": [bad]}}))

    def test_skipped_rounds_are_named(self):
        holes = [{"par": 4, "strokes": 5}] * 3 + [{"par": 4}] * 6
        rounds, p, h, _ = parse({"rounds": [OK_ROUND, {**OK_ROUND, "start": "2026-05-09T08:00:00-07:00", "holes": holes},
                                         {**OK_ROUND, "start": "2026-05-10T08:00:00-07:00", "status": "simulator"}]})
        g = map_rounds(rounds, player=p, handicap=h, now=NOW)
        self.assertEqual(len(g["rounds"]), 1)
        self.assertIn("/rounds/1 (2026-05-09, Muni): 3 of 9 holes scored", g["_skipped"][0])
        self.assertIn("/rounds/2 (2026-05-10, Muni): status is simulator", g["_skipped"][1])
        with self.assertRaises(ValueError) as e:
            map_rounds(rounds[1:], player=p, handicap=h, now=NOW)
        self.assertIn("/rounds/1 (2026-05-09, Muni)", str(e.exception))


class CliTest(unittest.TestCase):
    def run_cli(self, *args, cwd=None):
        return subprocess.run([str(ROOT / "season-sketch"), *args], capture_output=True, text=True, cwd=cwd)

    def test_help_lists_the_three_commands(self):
        out = self.run_cli("--help").stdout
        for cmd in ("import [APP]", "build [FILE]", "open", "Get your rounds", "Make your page"):
            self.assertIn(cmd, out)
        for old in ("check", "prompt", "demo", "login", "pull", "providers"):
            self.assertNotIn(f"\n    {old} ", out)
            self.assertNotIn(f"season-sketch {old}", out)

    def test_removed_commands_are_gone(self):
        for args in (("check", "rounds.json"), ("prompt", "garmin"), ("login", "garmin"), ("pull", "garmin"),
                     ("providers",), ("demo",), ("build", "--provider", "garmin"), ("build", "--no-bake")):
            r = self.run_cli(*args)
            self.assertEqual(r.returncode, 2, args)
            self.assertIn("usage:", r.stderr)

    def test_build_an_app_points_at_import(self):
        with tempfile.TemporaryDirectory() as d:
            for app in ("garmin", "Arccos"):
                r = self.run_cli("build", app, cwd=d)
                self.assertEqual(r.returncode, 1)
                self.assertIn(f"season-sketch import {app.lower()}", r.stderr)
                self.assertNotIn("Traceback", r.stderr)

    def test_build_lists_every_error_then_a_count(self):
        bad = ROOT / "tests/fixtures/rounds/invalid/type-strokes.json"
        with tempfile.TemporaryDirectory() as d:
            r = self.run_cli("build", str(bad), "--no-3d", "--out", d)
            self.assertFalse((Path(d) / "index.html").exists())
        self.assertEqual(r.returncode, 1)
        self.assertIn('/rounds/0/holes/3/strokes: expected a whole number, got "five" [type]', r.stderr)
        self.assertIn("error to fix", r.stderr)
        self.assertIn("Nothing was built.", r.stderr)

    def test_build_errors_come_with_warnings_and_skips(self):
        """One error, four warnings and one skipped round: build lists them all, like the old check."""
        with tempfile.TemporaryDirectory() as d:
            rounds = [dict(OK_ROUND, start=f"2026-05-0{i}T08:00:00-07:00") for i in range(1, 3)]
            rounds[0] = dict(rounds[0], status="simulator")  # skipped
            rounds[1] = dict(rounds[1], holes=[dict(h) for h in OK_ROUND["holes"]])
            rounds[1]["holes"][0]["strokes"] = "five"  # the error
            rounds += [dict(OK_ROUND, start=f"2026-05-0{i}T15:00:00Z") for i in range(3, 7)]  # 4 x R7 warning
            f = Path(d) / "rounds.json"
            f.write_text(json.dumps({"rounds": rounds}))
            r = self.run_cli("build", str(f), "--no-3d", "--out", d)
            from season_sketch.check import check
            report = check(json.loads(f.read_text()))
        self.assertEqual(r.returncode, 1)
        self.assertEqual(len(report["errors"]), 1)
        self.assertEqual(len(report["warnings"]), 4)
        self.assertEqual(len(report["skipped"]), 1)
        for line in report["warnings"]:
            self.assertIn(f"warning: {line['path'] or '(file)'}: {line['problem']}", r.stderr)
        self.assertIn("skipped: /rounds/0", r.stderr)
        self.assertIn('expected a whole number, got "five"', r.stderr)
        self.assertIn("1 error to fix", r.stderr)

    def test_build_non_utf8_file(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rounds.json").write_bytes('{"rounds": [{"course": "Caf\u00e9"}]}'.encode("latin-1"))
            r = self.run_cli("build", cwd=d)
        self.assertEqual(r.returncode, 1)
        self.assertNotIn("Traceback", r.stderr)
        self.assertIn("rounds.json: not UTF-8 text", r.stderr)

    def test_build_bad_json_names_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rounds.json").write_text("{not json")
            r = self.run_cli("build", cwd=d)
        self.assertEqual(r.returncode, 1)
        self.assertIn("rounds.json: line 1, column 2: not valid JSON", r.stderr)
        self.assertIn("Nothing was built.", r.stderr)

    def test_no_rounds_file_points_at_the_readme(self):
        with tempfile.TemporaryDirectory() as d:
            r = self.run_cli("build", cwd=d)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("Import your golf data", r.stderr)

    def test_bad_field_is_one_line(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "rounds.json"
            f.write_text(json.dumps({"rounds": [{"start": "2026-05-01T08:00:00-07:00", "course": "Muni", "holes": [{"par": 4, "strokes": 5}] * 9}]}))
            r = self.run_cli("build", str(f), "--no-3d", cwd=d)
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("Traceback", r.stderr)
        self.assertIn("needs a location", r.stderr)

    def test_settings_errors_are_one_line(self):
        with tempfile.TemporaryDirectory() as d:
            f = Path(d) / "rounds.json"
            f.write_text(json.dumps({"rounds": [OK_ROUND], "out": 5}))
            r = self.run_cli("build", "rounds.json", "--no-3d", cwd=d)
        self.assertNotEqual(r.returncode, 0)
        self.assertNotIn("Traceback", r.stderr)
        self.assertIn("out: expected a folder name", r.stderr)

    def test_config_file_errors_name_the_file(self):
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "rounds.json").write_text(json.dumps({"rounds": [OK_ROUND]}))
            (Path(d) / "cfg.json").write_text(json.dumps({"site": "x"}))
            r = self.run_cli("build", "--config", "cfg.json", "--no-3d", cwd=d)
        self.assertIn("cfg.json: site: expected an object", r.stderr)

    def test_zip_is_coming(self):
        r = self.run_cli("build", "export.zip")
        self.assertIn("coming", r.stderr)

    def test_open_without_a_page(self):
        with tempfile.TemporaryDirectory() as d:
            r = self.run_cli("open", "--out", d, "--no-browser")
        self.assertEqual(r.returncode, 1)
        self.assertIn("build first", r.stderr)



class FirstPuttTest(unittest.TestCase):
    """firstPuttFt from rounds.json: the first putt shot's start to a measured pin, only after another shot."""
    PIN = (37.7, -122.4)

    def hole(self, pin_source="measured", putt_first=False, ft=20.0):
        start = (self.PIN[0] + ft * 0.3048 / 110540, self.PIN[1])
        shots = [] if putt_first else [M.Shot(n=1, frm=(37.701, -122.4), to=start)]
        shots += [M.Shot(n=len(shots) + 1, frm=start, to=self.PIN), M.Shot(n=len(shots) + 2, frm=self.PIN, to=self.PIN)]
        return M.Hole(number=1, par=4, strokes=len(shots), putts=2, shots=shots,
                      pin=M.Pin(at=self.PIN, source=pin_source) if pin_source else None)

    def test_measured_pin(self):
        self.assertAlmostEqual(first_putt_ft(self.hole()), 20.0, delta=0.2)

    def test_none_without_a_measured_pin_or_a_shot_before(self):
        self.assertIsNone(first_putt_ft(self.hole(pin_source="inferred")))
        self.assertIsNone(first_putt_ft(self.hole(pin_source=None)))
        self.assertIsNone(first_putt_ft(self.hole(putt_first=True)))

    def test_far_left_out(self):
        self.assertIsNone(first_putt_ft(self.hole(ft=200)))

    def test_in_golf_json(self):
        r = rnd("2026-11-01T10:00:00-07:00", [5] * 9)
        r.holes[0] = self.hole()
        g = map_rounds([r], now=NOW)
        self.assertAlmostEqual(g["rounds"][0]["holes"][0]["firstPuttFt"], 20.0, delta=0.2)
        self.assertNotIn("firstPuttFt", g["rounds"][0]["holes"][1])

if __name__ == "__main__":
    unittest.main()


class GarminHandicapTeeTest(unittest.TestCase):
    """The Garmin mapper's handicap history when a scorecard's course handicap belongs to another
    tee than the one it names (CH 18 for Blue, recorded on Black: 14.7 against ~18)."""
    TEES = [{"handicapType": "MEN", "name": "Black", "rating": 73.2, "slope": 129},
            {"handicapType": "MEN", "name": "Blue", "rating": 70.7, "slope": 124},
            {"handicapType": "WOMEN", "name": "Red", "rating": 70.6, "slope": 121}]

    def build(self, rounds, current=18.72):
        """rounds: (start, tee, course handicap); bogey golf on Test Links (par 72)."""
        import test_arccos as ta
        from season_sketch.providers.garmin import mapper as gm
        with tempfile.TemporaryDirectory() as t:
            d = Path(t) / "raw"
            (d / "scorecard").mkdir(parents=True)
            (d / "shots").mkdir()
            rows = []
            for sid, (start, tee, ch) in enumerate(rounds, 1):
                summ, sc, sh = ta.garmin(sid, start, {n: p + 1 for n, p in enumerate(ta.PARS18, 1)}, tee_shots=False)
                rated = next(x for x in self.TEES if x["name"] == tee)
                sc["scorecardDetails"][0]["scorecard"].update(
                    teeBox=tee, playerHandicap=ch, teeBoxRating=rated["rating"], teeBoxSlope=rated["slope"], handicapType="MEN")
                sc["courseSnapshots"][0]["tees"] = self.TEES
                rows.append(summ)
                (d / "scorecard" / f"{sid}.json").write_text(json.dumps(sc))
                (d / "shots" / f"{sid}.json").write_text(json.dumps(sh))
            (d / "summary.json").write_text(json.dumps({"scorecardSummaries": rows}))
            (d / "clubtypes.json").write_text(json.dumps([{"value": 1, "name": "Driver"}]))
            (d / "clubs.json").write_text(json.dumps([{"id": 1, "clubTypeId": 1}]))
            (d / "stats.json").write_text(json.dumps({} if current is None else {"handicap": current}))
            out = ta.build(d, Path(t) / "courses")
            return out["handicap"], list(gm.WARNINGS)

    def at(self, h, day):
        return [p["index"] for p in h["history"] if p["date"] == day]

    D1, D2, D3 = (datetime(2026, 11, 25, 17, tzinfo=timezone.utc), datetime(2026, 12, 7, 17, tzinfo=timezone.utc),
                  datetime(2026, 12, 21, 17, tzinfo=timezone.utc))

    def test_ch_of_another_tee(self):
        for current in (18.72, None):   # Garmin's index after the round, or the previous point alone
            with self.subTest(current=current):
                h, warns = self.build([(self.D1, "Blue", 18), (self.D2, "Black", 18)], current)
                first, (second,) = self.at(h, "2026-11-25")[0], self.at(h, "2026-12-07")
                self.assertAlmostEqual(second, first, delta=0.5)          # from the Blue tee, not 14.7
                self.assertNotEqual(h.get("previous"), 14.7)
                self.assertTrue(any("'Black' tee gives index 14.7" in w and "fits the 'Blue' tee" in w for w in warns), warns)

    def test_outlier_between_two_rounds(self):
        # CH 22 is Black's for an ~18 index; recorded on Blue it gives 21.2, between two ~18s
        h, warns = self.build([(self.D1, "Blue", 18), (self.D2, "Blue", 22), (self.D3, "Blue", 18)])
        self.assertEqual(self.at(h, "2026-12-07"), [18.2])
        self.assertTrue(any("fits the 'Black' tee" in w for w in warns), warns)

    def test_no_tee_fits(self):
        h, warns = self.build([(self.D1, "Blue", 18), (self.D2, "Black", 30)])
        self.assertEqual(self.at(h, "2026-12-07"), [])
        self.assertTrue(any("no other tee fits; no history point" in w for w in warns), warns)

    def test_real_change_stays(self):
        # 13.9 -> 17.6, and Garmin's index after agrees: a change of level, not a wrong tee
        h, warns = self.build([(self.D1, "Blue", 14), (self.D2, "Blue", 18)], current=18.0)
        self.assertEqual([p["index"] for p in h["history"]], [13.9, 17.6])
        self.assertFalse([w for w in warns if "handicap:" in w], warns)
