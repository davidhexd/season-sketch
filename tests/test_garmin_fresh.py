"""A just-finished Garmin round publishes at once, and later edits still reach it (2026-12-21:
no settle wait). The pull runs against a fake Garmin client; no network, no garminconnect needed.

    python3 -m unittest discover -s tests
"""
import sys
import tempfile
import time
import types
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.modules.setdefault("garminconnect", types.SimpleNamespace(Garmin=object))

from season_sketch.providers.garmin import mapper as GM  # noqa: E402
from season_sketch.providers.garmin import pull as GP  # noqa: E402

PARS = "434543445435344535"


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


class FakeGarmin:
    """One round: summary row, scorecard and shots, editable between pulls."""

    def __init__(self, start, end, in_progress=False):
        self.summary = {"id": 7, "roundType": "ALL", "startTime": iso(start), "endTime": iso(end),
                        "roundInProgress": in_progress, "strokes": 90}
        self.card = {"id": 7, "startTime": iso(start), "endTime": iso(end), "teeBox": "White",
                     "inProgress": in_progress,
                     "holes": [{"number": n, "strokes": 5, "putts": 2} for n in range(1, 19)]}
        self.calls = []

    def get_golf_summary(self, start, n):
        return {"scorecardSummaries": [dict(self.summary)], "totalRows": 1}

    def get_golf_scorecard(self, sid):
        self.calls.append(("scorecard", sid))
        return {"scorecardDetails": [{"scorecard": dict(self.card, holes=[dict(h) for h in self.card["holes"]])}],
                "courseSnapshots": [{"name": "Sample Links", "holePars": PARS, "lat": 37712345, "lon": -122456789,
                                     "courseGlobalId": 9001}]}

    def get_golf_shot_data(self, sid):
        self.calls.append(("shots", sid))
        return {"holeShots": []}

    def get_golf_club_stats(self):
        return []

    def get_golf_user_stats(self):
        return {}

    def connectapi(self, path):
        return []


class FreshRoundTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        cache = Path(self.tmp.name)
        for p in (mock.patch.object(GP, "CACHE", cache), mock.patch.object(GM, "CACHE", cache),
                  mock.patch.object(GP, "REQUEST_GAP", 0.0), mock.patch.object(GP, "REVALIDATE_PER_RUN", 0),
                  mock.patch.object(GP, "open_archive", lambda: None), mock.patch.object(GP, "tokens_changed", lambda: None),
                  mock.patch.object(GM, "warn", lambda *a: None)):
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.tmp.cleanup)
        self.cache = cache

    def pull(self, g):
        with mock.patch.object(GP, "login", lambda: g):
            return GP.pull()

    def mapped(self, now):
        summ = GP.read_json(self.cache / "summary.json", {})["scorecardSummaries"][0]
        d = GP.read_json(self.cache / "scorecard" / "7.json", {})
        return GM.map_round(7, summ, d, {}, now, {}, {18: 4.5})[0]

    def test_finished_ten_minutes_ago_publishes(self):
        now = time.time()
        g = FakeGarmin(now - 4.5 * 3600, now - 600)
        self.assertEqual(self.pull(g)["why"], {"7": "new"})
        r = self.mapped(now)
        self.assertEqual(len(r["holes"]), 18)
        self.assertEqual(r["holes"][0]["putts"], 2)

    def test_in_progress_is_skipped(self):
        now = time.time()
        for summ_flag, card_flag in ((True, False), (False, True)):
            g = FakeGarmin(now - 2 * 3600, now - 60)
            g.summary["roundInProgress"], g.card["inProgress"] = summ_flag, card_flag
            self.pull(g)
            with self.assertRaises(GM.Skip) as e:
                self.mapped(now)
            self.assertEqual(str(e.exception), "in_progress")

    def test_edit_after_publish_is_picked_up(self):
        """Garmin Golf edits putts without touching the summary row: the pull fetches a recent round
        again each run, and the mapper redraws it from the new scorecard."""
        now = time.time()
        g = FakeGarmin(now - 4.5 * 3600, now - 600)
        self.pull(g)
        self.assertEqual(self.mapped(now)["holes"][3]["putts"], 2)
        g.card["holes"][3]["putts"] = 3
        g.calls.clear()
        self.assertEqual(self.pull(g)["why"], {"7": "recent"})
        self.assertIn(("scorecard", 7), g.calls)
        self.assertEqual(self.mapped(now)["holes"][3]["putts"], 3)

    def test_resave_of_an_old_round_is_picked_up(self):
        """Past RECENT_DAYS, a re-save that changes the summary row is fetched again."""
        now = time.time()
        g = FakeGarmin(now - 10 * 86400, now - 10 * 86400 + 4 * 3600)
        self.pull(g)
        self.assertEqual(self.pull(g)["why"], {})   # unchanged: not fetched again
        g.summary["strokes"], g.card["holes"][0]["strokes"] = 91, 6
        self.assertEqual(self.pull(g)["why"], {"7": "changed"})
        self.assertEqual(self.mapped(now)["holes"][0]["strokes"], 6)


if __name__ == "__main__":
    unittest.main()
