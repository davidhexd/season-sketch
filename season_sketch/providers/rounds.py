"""rounds.json (format 2, schema/rounds.schema.json): your rounds, mapped by mapper.py.

Fields: docs/rounds.md (generated from the schema). The file is checked first (check.py: the
schema, then rules R1-R9); every problem comes back at once, each with its JSON Pointer path, e.g.
`/rounds/0/holes/3/strokes: expected a whole number, got "five" [type]`. Every format-1 file is a
valid format-2 file. Keys follow the schema (`frm`, not `from`).
"""
from __future__ import annotations

import json
import re
from pathlib import Path

from .. import model as M
from ..check import check, course_name, format_lines, hole_numbers
from .base import Provider


class RoundsError(ValueError):
    """A rounds.json problem (one or more lines, each naming its path)."""


def _ll(v):
    return (float(v[0]), float(v[1])) if v is not None else None


def _round(d: dict, i: int, locations: dict, cards: dict) -> M.Round:
    c = d["course"]
    if isinstance(c, str):
        c = {"name": c}
    name = c["name"]
    numbers = hole_numbers(d["holes"])
    course_holes = None
    if c.get("holes"):
        course_holes = [M.CourseHole(number=n, par=h["par"], yards=h.get("yards"), stroke_index=h.get("stroke_index"),
                                     meters=h.get("meters"))
                        for n, h in zip(hole_numbers(c["holes"]), c["holes"])]
    holes = []
    for n, h in zip(numbers, d["holes"]):
        shots = [M.Shot(n=s["n"], kind=s.get("kind"), club=s.get("club"), frm=_ll(s.get("frm")), to=_ll(s.get("to")),
                        lie_after=s.get("lie_after"), auto=s.get("auto"), distance_m=s.get("distance_m"),
                        lie_before=s.get("lie_before"), time=s.get("time"))
                 for s in h.get("shots", [])]
        pens = [M.Penalty(strokes=p.get("strokes", 1), kind=p.get("kind", "other"), frm=_ll(p.get("frm")),
                          drop=_ll(p.get("drop")), after_shot=p.get("after_shot"))
                for p in h.get("penalty_list", [])]
        pin = M.Pin(at=_ll(h["pin"]["at"]), source=h["pin"].get("source", "measured")) if h.get("pin") else None
        par = h.get("par", cards.get(name, {}).get(n))
        holes.append(M.Hole(number=n, par=par, strokes=h.get("strokes"), putts=h.get("putts"), penalties=h.get("penalties"),
                            fairway=h.get("fairway"), gir=h.get("gir"), pin=pin, shots=shots, penalty_list=pens,
                            picked_up=bool(h.get("picked_up")), stroke_index=h.get("stroke_index"), yards=h.get("yards"),
                            meters=h.get("meters")))
    if course_holes is None:
        course_holes = [M.CourseHole(number=h.number, par=h.par, yards=h.yards, stroke_index=h.stroke_index, meters=h.meters)
                        for h in holes]
    loc = c.get("location") or d.get("location") or locations.get(name)
    tees = (d.get("tee") or {}).get("name") or c.get("tees")
    course = M.CourseRef(name=name, holes=course_holes, short=c.get("short"), location=_ll(loc), tees=tees,
                         provider_course_id=c.get("provider_course_id"))
    return M.Round(id=d.get("id") or f"manual:{d['start']}", provider=d.get("provider", "manual"), start=d["start"],
                   course=course, holes=holes, end=d.get("end"), status=d.get("status", "complete"),
                   distance_km=d.get("distance_km"), clubs=d.get("clubs") or {}, device=d.get("device"),
                   time_zone=d.get("time_zone"), tee=d.get("tee"), handicap=d.get("handicap"), label=f"/rounds/{i}")


def load(source: Path) -> dict:
    """The parsed file, or RoundsError / FileNotFoundError with a one-line reason."""
    text = Path(source).read_text(encoding="utf-8")
    try:
        d = json.loads(text)
    except json.JSONDecodeError as e:
        raise RoundsError(f"line {e.lineno}, column {e.colno}: not valid JSON ({e.msg})") from None
    if not isinstance(d, dict):
        raise RoundsError("(file): expected an object {\"rounds\": [...]}")
    return d


SITE_KEYS = ("title", "description", "url", "licensesHeader", "roundsCredit", "favicon", "repoLink")


def _repo_link(v, pre: str) -> None:
    """site.repoLink: {"url": "https://...", "label": optional text}, the footer's GitHub icon link."""
    if not isinstance(v, dict):
        raise RoundsError(f"{pre}site.repoLink: expected an object {{\"url\": ..., \"label\": ...}}, got {json.dumps(v)[:40]}")
    for k in v:
        if k not in ("url", "label"):
            raise RoundsError(f"{pre}site.repoLink.{k}: unknown setting; expected url or label")
    url = v.get("url")
    if not isinstance(url, str) or not re.fullmatch(r"https?://\S+", url.strip(), re.I):
        raise RoundsError(f"{pre}site.repoLink.url: expected an http(s) URL, got {json.dumps(url)[:40]}")
    if "label" in v and not isinstance(v["label"], str):
        raise RoundsError(f"{pre}site.repoLink.label: expected text, got {json.dumps(v['label'])[:40]}")


def settings(d: dict, where: str = "") -> dict:
    """The page settings in a rounds.json or a --config file (site, out, player), checked.
    `where` prefixes the paths in errors (the config file's name)."""
    pre = f"{where}: " if where else ""
    out: dict = {}
    if "site" in d:
        site = d["site"]
        if not isinstance(site, dict):
            raise RoundsError(f"{pre}site: expected an object {{\"title\": ..., \"url\": ...}}, got {json.dumps(site)[:40]}")
        for k, v in site.items():
            if k not in SITE_KEYS:
                raise RoundsError(f"{pre}site.{k}: unknown setting; expected one of {', '.join(SITE_KEYS)}")
            if k == "repoLink":
                _repo_link(v, pre)
            elif not isinstance(v, str):
                raise RoundsError(f"{pre}site.{k}: expected text, got {json.dumps(v)[:40]}")
        out["site"] = site
    if "out" in d:
        if not isinstance(d["out"], str) or not d["out"].strip():
            raise RoundsError(f"{pre}out: expected a folder name, got {json.dumps(d['out'])[:40]}")
        out["out"] = d["out"]
    if "player" in d:
        p = d["player"]
        if not isinstance(p, dict):
            raise RoundsError(f"{pre}player: expected an object {{\"name\": ..., \"hand\": ...}}, got {json.dumps(p)[:40]}")
        for k in p:
            if k not in ("name", "hand"):
                raise RoundsError(f"{pre}player.{k}: unknown setting; expected name or hand")
        if "name" in p and (not isinstance(p["name"], str) or not p["name"].strip()):
            raise RoundsError(f"{pre}player.name: expected text, got {json.dumps(p['name'])[:40]}")
        if p.get("hand", "right") not in ("right", "left"):
            raise RoundsError(f"{pre}player.hand: expected \"right\" or \"left\", got {json.dumps(p['hand'])}")
        out["player"] = p
    return out


def parse(d: dict, size: int | None = None) -> tuple[list[M.Round], M.Player, M.Handicap | None, dict]:
    """The rounds, player and handicap of a checked file, and the check report. RoundsError lists
    every blocking problem."""
    report = check(d, size=size)
    if not report["errors"]:
        try:
            settings(d)
        except RoundsError as e:
            report["errors"].append({"path": "", "rule": "settings", "problem": str(e)})
    if report["errors"]:
        e = RoundsError("\n".join(format_lines({"errors": report["errors"], "warnings": [], "skipped": []})))
        e.report = report  # the warnings and skipped rounds too, for the CLI to list with the errors
        raise e
    locations, cards = {}, {}
    for r in d["rounds"]:
        name, c = course_name(r), r["course"]
        loc = (c.get("location") if isinstance(c, dict) else None) or r.get("location")
        if loc and name not in locations:
            locations[name] = loc
        if isinstance(c, dict) and c.get("holes"):
            for n, ch in zip(hole_numbers(c["holes"]), c["holes"]):
                cards.setdefault(name, {}).setdefault(n, ch["par"])
    rounds = [_round(r, i, locations, cards) for i, r in enumerate(d["rounds"])]
    p = d.get("player") or {}
    player = M.Player(name=p.get("name", "Golfer"), hand=p.get("hand", "right"))
    handicap = None
    if d.get("handicap") is not None:
        h = d["handicap"]
        handicap = M.Handicap(index=h.get("index"), history=[(x[0], x[1]) for x in h.get("history", [])])
    return rounds, player, handicap, report


class RoundsFileProvider(Provider):
    def __init__(self):
        super().__init__(id="rounds", name="rounds.json", auth="file",
                         summary="Your rounds in rounds.json (docs/rounds.md); mapped like every provider.",
                         capabilities=frozenset({"scores", "putts", "penalties", "shots", "shot_gps", "handicap", "course_holes", "clubs", "distance"}))

    def normalise(self, source):
        return parse(load(source), size=Path(source).stat().st_size)[0]

    def golf_json(self, source, player=None, handicap=None) -> dict:
        from ..mapper import map_rounds
        if not source:
            raise RoundsError("no rounds file given")
        rounds, p, h, report = parse(load(source), size=Path(source).stat().st_size)
        g = map_rounds(rounds, player=player or p, handicap=handicap if handicap is not None else h)
        if report["warnings"]:
            g["_warnings"] = [f"{w['path']}: {w['problem']} [{w['rule']}]" for w in report["warnings"]]
        return g
