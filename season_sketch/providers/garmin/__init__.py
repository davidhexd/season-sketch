"""Garmin Connect, live. UNOFFICIAL: python-garminconnect, not a Garmin API.

Garmin's own golf API is partner-only. This provider signs in the way Garmin's
mobile app does, with your own email, password and MFA, on your own machine.
Garmin's Terms of Use bar automated access through means it doesn't offer, so
using it may break those terms and could get your account throttled or
blocked. Use it for your own account only, at your own risk. The Garmin account
export (importer coming) will be the recommended route.
"""
from __future__ import annotations

import os
from pathlib import Path

from ..base import Provider

RISK = ("UNOFFICIAL. This signs in to Garmin Connect with python-garminconnect, which is not a Garmin API.\n"
        "Garmin's Terms of Use bar automated access through means it doesn't offer: using this may break\n"
        "them and could get your account throttled or blocked. Your own account only, at your own risk.\n"
        "Your password is used once and never stored; tokens stay on this machine (0600).\n"
        "Not affiliated with or endorsed by Garmin.")


class GarminProvider(Provider):
    def __init__(self):
        super().__init__(id="garmin", name="Garmin Connect (unofficial)", status="unofficial", auth="interactive",
                         summary="Live sync from your own Garmin Golf account, via python-garminconnect.",
                         risk_note=RISK,
                         capabilities=frozenset({"scores", "putts", "penalties", "fairways", "shots", "shot_gps", "pins",
                                                 "clubs", "handicap", "course_holes", "incremental"}),
                         links=("https://github.com/cyberjunky/python-garminconnect",
                                "https://www.garmin.com/en-US/legal/terms-of-use/"))

    @staticmethod
    def tokens() -> Path:
        return Path(os.environ.get("GOLF_GARMIN_TOKENS", Path.home() / ".config/season-sketch/garmin"))

    @staticmethod
    def _needs():
        import sys
        if sys.version_info < (3, 12):
            raise SystemExit("live Garmin sync needs Python 3.12 or newer (garminconnect 0.3.22); "
                             f"this is {sys.version.split()[0]}")
        try:
            import garminconnect  # noqa: F401
        except ImportError:
            raise SystemExit("live Garmin sync needs its extra: pip install 'season-sketch[garmin]' "
                             "(or pip install -r season_sketch/providers/garmin/requirements.txt)")

    def auth_state(self) -> str:
        t = self.tokens()
        f = t / "garmin_tokens.json" if t.suffix != ".json" else t
        return "ok" if f.exists() else "needs_sign_in"

    def login(self) -> int:
        self._needs()
        from . import login
        return login.interactive()

    def pull(self, full: bool = False) -> dict:
        self._needs()
        from . import pull
        return pull.pull(full=full)

    def golf_json(self, source=None, player=None, handicap=None) -> dict:
        from . import mapper
        if source:
            mapper.CACHE = Path(source)
        if player:
            mapper.PLAYER = {"name": player.name, "hand": player.hand}
        return mapper.build()
