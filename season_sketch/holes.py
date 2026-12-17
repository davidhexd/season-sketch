"""Rules shared by check.py and mapper.py, so the checker accepts exactly what `build` can draw.

- course_key: rounds join into one course by the slug of its short name;
- hole_numbers: R1's numbering (a given number, else one more than the hole before; the first: 1);
- drawn_holes: the holes a round is drawn with: 1-9 when every listed hole is 1-9, else 1-18
  (the unlisted ones unscored). Each of them needs a par from the merged course card (R2).
"""
from __future__ import annotations

import re

SUFFIXES = re.compile(r"\b(golf|country|club|course|links|resort|municipal|and)\b", re.I)


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "course"


def short_name(name: str) -> str:
    s = re.sub(r"\s+", " ", SUFFIXES.sub("", name)).strip(" -–")
    return s or name


def course_key(name: str, short: str | None = None) -> str:
    return slugify(short or short_name(name))


def hole_numbers(holes) -> list[int]:
    out, prev = [], 0
    for h in holes:
        n = h.get("number") if isinstance(h, dict) else getattr(h, "number", None)
        n = n if isinstance(n, int) and not isinstance(n, bool) else prev + 1
        out.append(n)
        prev = n
    return out


def drawn_holes(numbers) -> range:
    return range(1, (9 if numbers and max(numbers) <= 9 else 18) + 1)


def missing_pars(numbers, pars: dict) -> list[int]:
    """The drawn holes with no par in the merged course card (hole number -> par)."""
    return [n for n in drawn_holes(numbers) if pars.get(n) is None]


def span(ns: list[int]) -> str:
    """1, 2, 3, 5 -> '1-3, 5'."""
    out, i = [], 0
    while i < len(ns):
        j = i
        while j + 1 < len(ns) and ns[j + 1] == ns[j] + 1:
            j += 1
        out.append(str(ns[i]) if i == j else f"{ns[i]}-{ns[j]}")
        i = j + 1
    return ", ".join(out)
