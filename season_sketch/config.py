"""Page settings kept outside the rounds file (optional): `build --config FILE`.

    {
      "player": {"name": "Sam Sample", "hand": "right"},
      "site": {"title": "{first}'s Golf Season", "url": "https://golf.example.com/"},
      "out": "out"
    }

The same keys can sit in rounds.json itself; this file wins over them. engine/site.example.json
lists the `site` fields. A ./season-sketch.json is still read when present (the 0.1.0-rc.6 default).
"""
from __future__ import annotations

import json
import os
from pathlib import Path

NAME = "season-sketch.json"
HOME = Path(os.environ.get("SEASON_SKETCH_HOME") or Path.home() / ".local/share/season-sketch")


def load(path: str | None = None) -> dict:
    p = Path(path) if path else Path.cwd() / NAME
    if not p.exists():
        if path:
            raise SystemExit(f"{p}: no such file")
        return {}
    try:
        d = json.loads(p.read_text())
    except json.JSONDecodeError as e:
        raise SystemExit(f"{p}: line {e.lineno}, column {e.colno}: not valid JSON ({e.msg})")
    if not isinstance(d, dict):
        raise SystemExit(f"{p}: expected an object {{...}}")
    return d
