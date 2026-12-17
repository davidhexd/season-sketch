"""The normalised data model (provider protocol 1).

A provider's normalise() returns Rounds; mapper.py turns them into golf.json
(schema 2). Coordinates are (lat, lon) in degrees; times are ISO 8601 with an
offset. None means unknown, never zero.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal, Optional

LatLon = tuple[float, float]
ShotKind = Literal["tee", "approach", "layup", "punch", "chip", "bunker", "putt"]
Lie = Literal["tee", "fairway", "rough", "bunker", "trees", "water", "fringe", "green", "hole", "unknown"]
Fairway = Literal["hit", "left", "right", "short", "long", "na"]
Status = Literal["complete", "incomplete", "in_progress", "simulator"]


@dataclass
class Pin:
    at: LatLon
    source: Literal["measured", "course_default", "inferred"] = "measured"


@dataclass
class Penalty:
    strokes: int = 1
    kind: Literal["water", "ob", "unplayable", "lost", "other"] = "other"
    frm: Optional[LatLon] = None      # where the ball was
    drop: Optional[LatLon] = None     # the drop spot
    after_shot: Optional[int] = None  # the shot (n) it follows


@dataclass
class Shot:
    n: int
    kind: Optional[ShotKind] = None   # None: inferred by the mapper (first tee, last `putts` putt, else approach)
    club: Optional[str] = None
    frm: Optional[LatLon] = None
    to: Optional[LatLon] = None
    lie_after: Optional[Lie] = None
    auto: Optional[bool] = None
    distance_m: Optional[float] = None   # format 2: shot length, for apps without positions
    lie_before: Optional[Lie] = None
    time: Optional[str] = None


@dataclass
class Hole:
    number: int
    par: int
    strokes: Optional[int]            # includes penalties; None = not scored
    putts: Optional[int] = None
    penalties: Optional[int] = None
    fairway: Optional[Fairway] = None
    gir: Optional[bool] = None
    pin: Optional[Pin] = None
    shots: list[Shot] = field(default_factory=list)
    penalty_list: list[Penalty] = field(default_factory=list)
    picked_up: bool = False           # format 2: no score (Stableford, an X on the card)
    stroke_index: Optional[int] = None  # format 2 conveniences: the course card's values
    yards: Optional[int] = None
    meters: Optional[int] = None


@dataclass
class CourseHole:
    number: int
    par: int
    yards: Optional[int] = None
    stroke_index: Optional[int] = None
    meters: Optional[int] = None


@dataclass
class CourseRef:
    name: str
    holes: list[CourseHole]
    provider_course_id: Optional[str] = None
    short: Optional[str] = None
    location: Optional[LatLon] = None
    tees: Optional[str] = None


@dataclass
class Round:
    id: str                           # "<provider>:<native id>", stable across syncs
    provider: str
    start: str
    course: CourseRef
    holes: list[Hole]
    end: Optional[str] = None
    status: Status = "complete"
    distance_km: Optional[float] = None
    clubs: dict[str, int] = field(default_factory=dict)
    device: Optional[str] = None
    time_zone: Optional[str] = None   # format 2: IANA zone; the local date comes from it
    tee: Optional[dict] = None        # format 2: {name, rating, slope, par, gender}
    handicap: Optional[dict] = None   # format 2: {index, course_handicap, differential} when played
    label: Optional[str] = None       # where the round came from (e.g. "rounds[2]"), for messages


@dataclass
class Player:
    name: str = "Golfer"
    hand: Literal["right", "left"] = "right"


@dataclass
class Handicap:
    index: Optional[float] = None
    history: list[tuple[str, float]] = field(default_factory=list)  # (YYYY-MM-DD, index)
