"""The bundled demos, one per course:

- pebble-beach (the default): a reconstructed professional round. Real hole scores from the
  2000 U.S. Open's final round, the player unnamed, the shot positions illustrative.
- harding-park: an invented golfer ("Sam Sample") and a season of invented rounds.
"""
from __future__ import annotations

import json
from pathlib import Path

from .base import Provider

FIXTURES = Path(__file__).resolve().parents[2] / "engine/fixture"
DEMOS = {"pebble-beach": FIXTURES / "pebble-beach.json", "harding-park": FIXTURES / "golf.json"}
DEFAULT = "pebble-beach"
# The site copy each demo builds with (the page title and its rounds credit come from the fixture).
SITES = {"pebble-beach": {"title": "A pro's round · 2000 U.S. Open · Pebble Beach"}, "harding-park": None}


class FixtureProvider(Provider):
    def __init__(self, course: str = DEFAULT):
        if course not in DEMOS:
            raise ValueError(f"no demo for {course!r}; demos: {', '.join(DEMOS)}")
        self.course = course
        super().__init__(id="fixture", name="Demo fixture",
                         summary="The demos: a reconstructed pro round at Pebble Beach (default), or an invented golfer at Harding Park.",
                         capabilities=frozenset({"scores", "putts", "penalties", "shots", "shot_gps", "handicap", "course_holes"}))

    def golf_json(self, source=None, player=None, handicap=None) -> dict:
        return json.loads(DEMOS[self.course].read_text())
