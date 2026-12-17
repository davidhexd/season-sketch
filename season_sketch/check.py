"""The rounds.json checker that `season-sketch build` runs first: a rounds.json against schema/rounds.schema.json, then rules R1-R9.

    report = check(doc, size=len(raw_bytes))
    report["errors"], report["warnings"], report["skipped"]   # lists of {path, rule, problem}

The rules (docs/rounds.md lists them; each problem names its rule):
  R1 hole numbers are unique in a round; an unnumbered hole follows the one before (the first: 1).
  R2 every hole has a par, from the hole or from its course's holes.
  R3 every course has a location on at least one round, or shots to take one from.
  R4 shot points more than 2.5 km from the course are dropped (a warning).
  R5 strokes >= putts + penalties (an error); with shots, strokes = shots + penalties (a warning).
  R6 at most 400 shots a round and 5 MB a file (2,000 rounds is in the schema).
  R7 dates from 1990 to tomorrow; time_zone is a known IANA zone; a UTC start without time_zone
     gives the UTC date (a warning).
  R8 coordinates are degrees (out of range is a schema error); a shot whose [lon, lat] reading lies
     nearer the course than its [lat, lon] reading is probably swapped (a warning).
  R9 rounds that won't be drawn aren't errors: they're listed in "skipped" with the reason
     (status not complete, finished less than 2 hours ago, fewer than half the holes scored).

Every independent part is checked even when another fails; a rule whose input is broken is skipped.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone

from .holes import course_key, drawn_holes, hole_numbers, missing_pars, span
from .schema import Validator, pointer

MAX_BYTES = 5 * 1024 * 1024
MAX_SHOTS = 400
SHOT_BOUNDS_KM = 2.5
SETTLE_HOURS = 2
EARLIEST = date(1990, 1, 1)


def km(a, b) -> float:
    la = math.radians((a[0] + b[0]) / 2)
    return math.hypot((a[0] - b[0]) * 110.54, (a[1] - b[1]) * 111.32 * math.cos(la))


def course_name(r) -> str | None:
    c = r.get("course") if isinstance(r, dict) else None
    return c if isinstance(c, str) else c.get("name") if isinstance(c, dict) and isinstance(c.get("name"), str) else None


def round_length(numbers) -> int:
    """How many holes the drawn round has: 9 when every listed hole is 1-9, else 18."""
    return len(drawn_holes(numbers))


def course_of(r) -> str | None:
    """The key rounds join into one course by (holes.course_key), or None."""
    name = course_name(r)
    if not name:
        return None
    c = r.get("course")
    short = c.get("short") if isinstance(c, dict) and isinstance(c.get("short"), str) else None
    return course_key(name, short)


def parse_when(s: str) -> tuple[datetime | None, date]:
    """(datetime or None for a date-only value, its date as written)."""
    if len(s) == 10:
        return None, date.fromisoformat(s)
    t = datetime.fromisoformat(s.replace("Z", "+00:00"))
    return t, t.date()


def local_date(s: str, tz: str | None) -> date:
    t, d = parse_when(s)
    if t is None:
        return d
    if tz:
        try:
            from zoneinfo import ZoneInfo
            return t.astimezone(ZoneInfo(tz)).date()
        except Exception:  # an unknown zone is R7's error; fall back to the written date
            pass
    return d


def skip_reason(r: dict, numbers: list[int], now: datetime) -> str | None:
    """R9: why a (schema-valid) round won't be drawn, or None."""
    status = r.get("status", "complete")
    if status != "complete":
        return f"status is {status}; only complete rounds are drawn"
    when = r.get("end") or r["start"]
    t, d = parse_when(when)
    if t is None:
        t = datetime(d.year, d.month, d.day, 23, 59, tzinfo=timezone.utc)
    if now - t < timedelta(hours=SETTLE_HOURS):
        return f"finished less than {SETTLE_HOURS} hours ago (or not yet)"
    n = 9 if numbers and (max(numbers) <= 9 or min(numbers) >= 10) else 18  # a front or back nine counts as 9
    scored = sum(1 for h in r["holes"] if h.get("strokes") and not h.get("picked_up"))
    if scored * 2 < n:
        return f"{scored} of {n} holes scored; at least half are needed"
    return None


def check(doc, size: int | None = None, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    errors = Validator().errors(doc)
    warnings: list[dict] = []
    skipped: list[dict] = []

    def add(lst, path, rule, problem):
        lst.append({"path": pointer(*path), "rule": rule, "problem": problem})

    if size is not None and size > MAX_BYTES:
        add(errors, (), "R6", f"the file is {size / 1048576:.1f} MB; the limit is 5 MB")
    rounds = doc.get("rounds") if isinstance(doc, dict) else None
    if not isinstance(rounds, list):
        return {"errors": errors, "warnings": warnings, "skipped": skipped}
    bad = {e["path"] for e in errors}

    def broken(*parts) -> bool:  # a schema error at or below this path
        p = pointer(*parts)
        return any(b == p or b.startswith(p + "/") for b in bad)

    # Course facts gathered from every round: cards (pars by hole number) and locations.
    cards: dict[str, dict[int, int]] = {}
    located: set[str] = set()
    shot_courses: set[str] = set()
    for i, r in enumerate(rounds):
        name = course_name(r)
        if not name or not isinstance(r, dict):
            continue
        c = r.get("course")
        if isinstance(c, dict):
            if isinstance(c.get("location"), list) and not broken("rounds", i, "course", "location"):
                located.add(name)
            if isinstance(c.get("holes"), list) and not broken("rounds", i, "course", "holes"):
                for n, ch in zip(hole_numbers(c["holes"]), c["holes"]):
                    if isinstance(ch, dict) and isinstance(ch.get("par"), int):
                        cards.setdefault(course_of(r), {}).setdefault(n, ch["par"])
        if isinstance(r.get("location"), list) and not broken("rounds", i, "location"):
            located.add(name)
        holes = r.get("holes") if isinstance(r.get("holes"), list) else []
        # The mapper's card also takes the pars given on any round's holes (mapper.py, the same order).
        if pointer("rounds", i, "holes") not in bad:
            for n, h in zip(hole_numbers(holes), holes):
                if isinstance(h, dict) and isinstance(h.get("par"), int) and not isinstance(h.get("par"), bool):
                    cards.setdefault(course_of(r), {}).setdefault(n, h["par"])
        if any(isinstance(h, dict) and any(isinstance(s, dict) and s.get("frm") for s in h.get("shots") or []) for h in holes):
            shot_courses.add(name)
    locations: dict[str, list] = {}
    for r in rounds:
        name = course_name(r)
        if name and name not in locations and isinstance(r, dict):
            c = r.get("course")
            loc = c.get("location") if isinstance(c, dict) else None
            loc = loc or r.get("location")
            if isinstance(loc, list) and len(loc) == 2 and all(isinstance(x, (int, float)) for x in loc):
                locations[name] = loc

    reported_r3: set[str] = set()
    for i, r in enumerate(rounds):
        if not isinstance(r, dict) or broken("rounds", i, "holes") and not isinstance(r.get("holes"), list):
            continue
        holes = r.get("holes") if isinstance(r.get("holes"), list) else []
        name = course_name(r)
        numbers = hole_numbers(holes)
        if pointer("rounds", i, "holes") in bad:  # the list itself is wrong (empty, too long): R1 and R2 can't apply
            numbers, holes = [], []
        # R1
        r1_errors = len(errors)
        seen: dict[int, int] = {}
        for j, n in enumerate(numbers):
            if n in seen:
                add(errors, ("rounds", i, "holes", j, "number"), "R1",
                    f"hole {n} appears twice (also /rounds/{i}/holes/{seen[n]}); number the first hole of a back nine 10")
            elif n > 18 and not broken("rounds", i, "holes", j, "number"):
                add(errors, ("rounds", i, "holes", j, "number"), "R1",
                    f"follows hole {n - 1}, so it would be hole {n}; a round has at most 18 holes")
            seen.setdefault(n, j)
        # R2: every listed hole, and every hole the round is drawn with, needs a par (holes.missing_pars).
        card = cards.get(course_of(r), {}) if name else {}
        listed_missing = set()
        for j, (n, h) in enumerate(zip(numbers, holes)):
            if isinstance(h, dict) and "par" not in h and card.get(n) is None and not broken("rounds", i, "holes", j):
                listed_missing.add(n)
                add(errors, ("rounds", i, "holes", j, "par"), "R2",
                    f"missing: hole {n} needs a par, on the hole or in its course's holes")
        # R3 (once per course)
        if name and name not in located and name not in shot_courses and name not in reported_r3 and not broken("rounds", i, "course"):
            reported_r3.add(name)
            where = ("rounds", i, "course", "location") if isinstance(r.get("course"), dict) else ("rounds", i, "location")
            add(errors, where, "R3", f"course '{name}' needs a location [latitude, longitude] on at least one of its rounds")
        # R5, R6, R4, R8
        loc = locations.get(name) if name else None
        total_shots = 0
        for j, h in enumerate(holes):
            if not isinstance(h, dict) or broken("rounds", i, "holes", j):
                continue
            shots = h.get("shots") or []
            total_shots += len(shots)
            strokes, putts = h.get("strokes"), h.get("putts") or 0
            pens = h.get("penalties")
            if pens is None and h.get("penalty_list"):
                pens = sum(p.get("strokes", 1) for p in h["penalty_list"])
            pens = pens or 0
            if strokes is not None and strokes < putts + pens:
                add(errors, ("rounds", i, "holes", j, "strokes"), "R5",
                    f"{strokes} strokes is fewer than {putts} putts plus {pens} penalty strokes")
            elif strokes is not None and shots and strokes != len(shots) + pens:
                add(warnings, ("rounds", i, "holes", j, "strokes"), "R5",
                    f"the score is {strokes}, but {len(shots)} recorded shots plus {pens} penalty strokes total {len(shots) + pens}; check the score and the shot list")
            if loc:
                for k, s in enumerate(shots):
                    for key in ("frm", "to"):
                        p = s.get(key)
                        if not isinstance(p, list) or len(p) != 2:
                            continue
                        d = km(p, loc)
                        if abs(p[1]) <= 90 and km((p[1], p[0]), loc) < d and d > SHOT_BOUNDS_KM:
                            add(warnings, ("rounds", i, "holes", j, "shots", k, key), "R8",
                                f"{p} looks like [longitude, latitude]; coordinates are [latitude, longitude]")
                        elif d > SHOT_BOUNDS_KM:
                            add(warnings, ("rounds", i, "holes", j, "shots", k, key), "R4",
                                f"{d:.1f} km from the course; this point will be left out")
        if total_shots > MAX_SHOTS:
            add(errors, ("rounds", i), "R6", f"{total_shots} shots; at most {MAX_SHOTS} a round")
        # R7
        tz = r.get("time_zone")
        if isinstance(tz, str) and not broken("rounds", i, "time_zone"):
            try:
                from zoneinfo import ZoneInfo
                ZoneInfo(tz)
            except Exception:
                add(errors, ("rounds", i, "time_zone"), "R7", f"unknown time zone {tz!r}; use an IANA name like America/Los_Angeles")
                tz = None
        for key in ("start", "end"):
            v = r.get(key)
            if not isinstance(v, str) or broken("rounds", i, key):
                continue
            try:
                d = local_date(v, tz)
            except ValueError:
                add(errors, ("rounds", i, key), "R7", f"not a real date: {v!r}")
                continue
            if d < EARLIEST or d > (now + timedelta(days=1)).date():
                add(errors, ("rounds", i, key), "R7", f"{d} is outside 1990-01-01 to tomorrow")
            elif key == "start" and (v.endswith("Z") or v.endswith("+00:00")) and not tz:
                add(warnings, ("rounds", i, "start"), "R7",
                    "a UTC time without time_zone: the page uses the UTC date and time; give time_zone (e.g. America/Los_Angeles)")
        # R9
        why = None
        if not broken("rounds", i) and isinstance(r.get("start"), str):
            try:
                why = skip_reason(r, numbers, now)
            except ValueError:
                why = None
            if why:
                add(skipped, ("rounds", i), "R9", why)
        # R2, continued: the unlisted holes a drawn round needs (a round R9 skips is never drawn).
        r1_failed = any(e["rule"] == "R1" and e["path"].startswith(pointer("rounds", i, "holes")) for e in errors[r1_errors:])
        if numbers and name and not why and not r1_failed and not broken("rounds", i, "course"):
            unlisted = [n for n in missing_pars(numbers, card) if n not in listed_missing and n not in numbers]
            if unlisted:
                where = ("rounds", i, "course", "holes") if isinstance(r.get("course"), dict) else ("rounds", i, "course")
                n_all = len(drawn_holes(numbers))
                add(errors, where, "R2",
                    f"this round is drawn as holes 1-{n_all}, but no round at this course gives the par of "
                    f"hole{'s' if len(unlisted) > 1 else ''} {span(unlisted)}; give the course's {n_all} holes in course.holes")
    return {"errors": errors, "warnings": warnings, "skipped": skipped}


def format_lines(report: dict) -> list[str]:
    lines = [f"{e['path'] or '(file)'}: {e['problem']} [{e['rule']}]" for e in report["errors"]]
    lines += [f"warning: {w['path'] or '(file)'}: {w['problem']} [{w['rule']}]" for w in report["warnings"]]
    lines += [f"skipped: {s['path']}: {s['problem']}" for s in report["skipped"]]
    return lines
