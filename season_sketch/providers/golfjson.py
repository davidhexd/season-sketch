"""A golf.json (schema 2) you wrote or exported yourself; see docs/golf-json.md."""
from __future__ import annotations

import json
from pathlib import Path

from .base import Provider


class GolfJsonProvider(Provider):
    def __init__(self):
        super().__init__(id="golf-json", name="golf.json file", auth="file",
                         summary="Any golf.json (schema 2); the engine validates it against engine/golf.schema.json.",
                         capabilities=frozenset({"scores", "putts", "penalties", "shots", "shot_gps", "handicap", "course_holes", "clubs", "distance"}))

    def golf_json(self, source: Path | None, player=None, handicap=None) -> dict:
        if not source:
            raise ValueError("golf-json needs a file: season-sketch build <golf.json>")
        return json.loads(Path(source).read_text())
