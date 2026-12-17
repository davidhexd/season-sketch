"""Providers: where a golfer's rounds come from. See base.py for the protocol."""
from __future__ import annotations

from .base import Provider


def registry() -> dict[str, Provider]:
    from .fixture import FixtureProvider
    from .garmin import GarminProvider
    from .golfjson import GolfJsonProvider
    from .rounds import RoundsFileProvider
    from .stubs import STUBS
    ps: list[Provider] = [FixtureProvider(), GolfJsonProvider(), RoundsFileProvider(), GarminProvider(), *STUBS]
    return {p.id: p for p in ps}
