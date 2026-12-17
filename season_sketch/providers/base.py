"""The provider protocol (PROTOCOL = 1).

A provider turns one data source into golf.json (schema 2). It declares what it
can feed (capabilities), how it signs in (auth), and whether it can be used at
all (status). The CLI owns the user interface; the provider owns the exchange.

Two ways to produce golf.json:
- normalise() -> list[model.Round], mapped by mapper.py (file providers);
- golf_json() directly (the fixture, a golf.json file, and Garmin in v0.1,
  whose own mapper also derives dispersion and handicap history from
  Garmin-only fields).
Every provider implements golf_json(); the default calls normalise() + mapper.

Rules:
- pull() is the only network step, and pacing is the provider's job;
- golf_json()/normalise() are offline and re-run from the provider's cache;
- tokens live in the provider's token directory (0600), are never logged, and
  passwords are used once at login() and never stored;
- a stub (status "unavailable") never ships scraping code.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

PROTOCOL = 1

Capability = Literal["scores", "putts", "penalties", "fairways", "gir", "shots", "shot_gps", "pins", "clubs",
                     "distance", "handicap", "course_holes", "incremental"]
AuthKind = Literal["none", "file", "interactive", "oauth"]
Status = Literal["supported", "unofficial", "planned", "unavailable"]


@dataclass
class Provider:
    id: str
    name: str
    status: Status = "supported"
    auth: AuthKind = "none"
    capabilities: frozenset = field(default_factory=frozenset)
    protocol: int = PROTOCOL
    summary: str = ""
    risk_note: str | None = None       # shown at login and in `providers show`
    reason: str | None = None          # why it isn't available (stubs)
    links: tuple = ()
    unblock: str | None = None         # what would make it available (stubs)

    @property
    def usable(self) -> bool:
        return self.status in ("supported", "unofficial")

    def login(self) -> int:
        raise NotAvailable(self)

    def auth_state(self) -> str:
        return "not_needed"

    def pull(self, full: bool = False) -> dict:
        return {}

    def normalise(self, source: Path | None):
        raise NotImplementedError

    def golf_json(self, source: Path | None, player=None, handicap=None) -> dict:
        from ..mapper import map_rounds
        return map_rounds(self.normalise(source), player=player, handicap=handicap)


class NotAvailable(RuntimeError):
    def __init__(self, p: Provider):
        lines = [f"{p.name} ({p.id}) is {p.status}."]
        if p.reason:
            lines.append(p.reason)
        if p.unblock:
            lines.append(f"What would change it: {p.unblock}")
        lines += [f"  {u}" for u in p.links]
        super().__init__("\n".join(lines))
