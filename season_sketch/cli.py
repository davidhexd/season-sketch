"""season-sketch: build a sketched season page from your golf rounds.

    season-sketch import [APP]       print an app's agent prompt and copy it (no APP: list the apps)
    season-sketch build [FILE]       build the page into ./out from rounds.json (default) or golf.json
    season-sketch open               serve ./out on 127.0.0.1 and open it

FILE is a rounds.json (fields in docs/rounds.md) or a golf.json (the engine's own format,
docs/golf-json.md). The Garmin pull, login and mapper modules (season_sketch.providers.garmin) stay
in the library for programs that import them; the CLI reaches every app through `import`.
"""
from __future__ import annotations

import argparse
import json
import os
import shlex
import sys
import webbrowser
from pathlib import Path

from . import __version__, config, engine, prompts
from .model import Player
from .providers import registry
from .providers.rounds import RoundsError
from .providers.rounds import settings as check_settings

README_HINT = "no rounds.json here: see “Import your golf data” in the README, or docs/rounds.md"


def _say(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


def _app_ids() -> list[str]:
    return [p["id"] for p in prompts.manifest()["providers"]]


def _detect(source: str | None) -> tuple[str, Path]:
    """(provider id, file) for a build: a rounds.json or a golf.json, told apart by their contents."""
    path = Path(source or "rounds.json")
    if source and not path.exists() and source.lower() in _app_ids():
        raise SystemExit(f"build takes a rounds.json or golf.json, not an app. To get your rounds, run "
                         f"`{_prog()} import {source.lower()}` and paste the prompt into your coding agent.")
    if path.suffix.lower() == ".zip":
        raise SystemExit(f"{path}: the Garmin export importer is coming; until then, write a rounds.json (docs/rounds.md)")
    if not path.exists():
        raise SystemExit(README_HINT if not source else f"{path}: no such file")
    try:
        head = json.loads(path.read_text(encoding="utf-8"))
    except UnicodeDecodeError as e:
        raise SystemExit(f"{path}: not UTF-8 text (byte {e.start}); save it as UTF-8. Nothing was built.")
    except json.JSONDecodeError as e:
        raise SystemExit(f"{path}: line {e.lineno}, column {e.colno}: not valid JSON ({e.msg}). Nothing was built.")
    if isinstance(head, dict) and "schema" in head:
        return "golf-json", path
    if isinstance(head, dict) and "rounds" in head:
        return "rounds", path
    raise SystemExit(f"{path}: not a rounds.json (needs \"rounds\") or a golf.json (needs \"schema\"); see docs/rounds.md")


def _summary(path: Path) -> str:
    """One line about a valid rounds.json: rounds, dates, courses."""
    from .check import course_name, local_date
    rounds = json.loads(path.read_text(encoding="utf-8"))["rounds"]
    dates = sorted(str(local_date(r["start"], r.get("time_zone"))) for r in rounds)
    courses = sorted({course_name(r) or "?" for r in rounds})
    n, c = len(rounds), len(courses)
    return (f"{path}: {n} round{'s' if n != 1 else ''}, {dates[0]} to {dates[-1]}, "
            f"{c} course{'s' if c != 1 else ''}: {', '.join(courses)}")


def _settings(cfg: dict, cfg_name: str, pid: str, path: Path | None) -> dict:
    """Page settings (player, site, out): from the rounds file, then the config file on top."""
    s: dict = {}
    if pid == "rounds" and path:
        try:
            s = {k: v for k, v in check_settings(json.loads(path.read_text())).items() if k in ("site", "out")}
        except RoundsError as e:
            raise SystemExit(f"{path}: {e}")
    try:
        theirs = check_settings({k: cfg[k] for k in ("player", "site", "out") if k in cfg}, cfg_name)
    except RoundsError as e:
        raise SystemExit(str(e))
    if cfg_name == config.NAME:  # the rc.6 default file, read without being asked for
        over = [k for k in theirs if k in s]
        if over:
            _say(f"note: ./{config.NAME} overrides {', '.join(over)} from {path}; delete it or move its settings into {path}")
    s.update(theirs)
    return s


def _prog() -> str:
    """How the user ran this (./season-sketch from a clone, or season-sketch installed)."""
    return os.environ.get("SEASON_SKETCH_PROG") or "season-sketch"


def _serve(out: Path, browser: bool = True) -> int:
    """Serve the folder on 127.0.0.1 (a random free port) and open it. Browsers run a page's module
    scripts, font and fetches only over http(s): from file:// it shows the static drawing only."""
    page = out / "index.html"
    if not page.exists():
        raise SystemExit(f"no page at {page}: build first")
    import functools
    import http.server
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(out))
    handler.log_message = lambda *args: None
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as srv:
        url = f"http://127.0.0.1:{srv.server_address[1]}/"
        _say(f"serving {out} at {url} (Ctrl-C to stop)")
        if browser:
            webbrowser.open(url)
        try:
            srv.serve_forever()
        except KeyboardInterrupt:
            pass
    return 0


def cmd_build(a) -> int:
    cfg = config.load(a.config)
    pid, path = _detect(a.file)
    s = _settings(cfg, a.config or config.NAME, pid, path)
    pl = s.get("player")
    player = Player(**pl) if pl else None
    try:
        golf = registry()[pid].golf_json(path, player=player)
    except (ValueError, FileNotFoundError) as e:
        report = getattr(e, "report", None)
        if report:
            from .check import format_lines
            for line in format_lines(report):
                _say(line)
            n = len(report["errors"])
            raise SystemExit(f"{path}: {n} error{'s' if n != 1 else ''} to fix (docs/rounds.md). Nothing was built.")
        lines = str(e).splitlines() or [str(e)]
        if len(lines) == 1 and not lines[0].startswith(("/", "(file)")):
            raise SystemExit(f"{path}: {lines[0]}. Nothing was built.")
        for line in lines:
            _say(line)
        raise SystemExit(f"{path}: {len(lines)} error{'s' if len(lines) != 1 else ''} to fix (docs/rounds.md). Nothing was built.")
    if pid == "rounds" and golf.get("rounds"):
        _say(_summary(path))
    for line in golf.get("_warnings") or []:
        _say(f"warning: {line}")
    for line in golf.get("_skipped") or []:
        _say(f"skipped {line}")
    if golf.get("_dropped") and not golf.get("_skipped"):
        _say("skipped rounds: " + ", ".join(f"{v} {k}" for k, v in golf["_dropped"].items()))
    n = len(golf.get("rounds", []))
    out = Path(a.out or s.get("out") or "out")
    shots = any(r.get("shots") for r in golf.get("rounds", []))
    need = engine.missing_3d() if shots and not a.no_3d else None
    three_d = ("2D sketches only (--no-3d)" if a.no_3d
               else "no 3D: no round has shot GPS" if not shots
               else f"3D holes skipped (optional): for them, {need}. Drawing 2D sketches" if need
               else "3D for the last round's best and worst holes")
    _say(f"building {out}/ from {n} round{'s' if n != 1 else ''}; {three_d}")
    rc = engine.build(golf, out, site=s.get("site"), render3d=not a.no_3d and shots and not need,
                      verbose=a.verbose)
    if rc != 0:
        return rc
    if a.open:
        return _serve(out.resolve())
    _say(f"built {out}/index.html. To look at it: {shlex.join([_prog(), 'open', *(['--out', str(out)] if str(out) != 'out' else [])])}")
    return 0


def cmd_open(a) -> int:
    out = Path(a.out or config.load(None).get("out") or "out").resolve()
    return _serve(out, browser=not a.no_browser)


def cmd_import(a) -> int:
    m = prompts.manifest()
    ps = {p["id"]: p for p in m["providers"]}
    if not a.app:
        w = max(len(i) for i in ps)
        for i, p in ps.items():
            print(f"{i:<{w}}  {prompts.SUMMARIES.get(i, p['label'])}")
        print(f"\nRun {_prog()} import <app> to print that prompt and copy it to your clipboard.")
        return 0
    p = ps.get(a.app.lower())
    if not p:
        print(f"unknown app {a.app!r}; choose one of: {', '.join(ps)}", file=sys.stderr)
        return 2
    text = prompts.local_prompt(m, p)
    sys.stdout.write(text)
    sys.stdout.flush()
    if a.no_copy:
        return 0
    if prompts.copy_to_clipboard(text):
        _say(f"Copied the {p['label']} prompt to your clipboard. Paste it into your coding agent.")
    else:
        _say("No clipboard tool found (pbcopy, wl-copy, xclip or clip), so nothing was copied. "
             "Copy the prompt from the output above.")
    return 0


COMMANDS = """commands:
  Get your rounds
    import [APP]   print the prompt for your coding agent and copy it (garmin, arccos, other;
                   no APP lists them)
  Make your page
    build [FILE]   build the page into ./out from rounds.json (default) or a golf.json
    open           serve ./out on 127.0.0.1 and open it in your browser

examples:
  season-sketch import garmin
  season-sketch build --open"""


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog=_prog(), usage="%(prog)s <command> [options]",
                                 description="Make a hand-drawn page of your golf season.",
                                 epilog=COMMANDS, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=__version__)
    sub = ap.add_subparsers(dest="cmd", required=True, metavar="<command>", help=argparse.SUPPRESS)

    s = sub.add_parser("import", prog=f"{_prog()} import", help="print an app's agent prompt and copy it",
                       description="Print the prompt for your coding agent to export your rounds from APP into "
                                   "rounds.json, and copy it to your clipboard. With no APP, list the apps.",
                       epilog="example: season-sketch import garmin")
    s.add_argument("app", nargs="?", metavar="APP", help="garmin, arccos or other")
    s.add_argument("--no-copy", action="store_true", help="print only; leave the clipboard alone")
    s.set_defaults(fn=cmd_import)

    s = sub.add_parser("build", prog=f"{_prog()} build", help="build the page into ./out",
                       description="Check FILE (a rounds.json, default ./rounds.json, or a golf.json) and build "
                                   "the page into ./out. Every problem in the file is listed before anything is built.",
                       epilog="example: season-sketch build rounds.json --open")
    s.add_argument("file", nargs="?", metavar="FILE", help="rounds.json (default) or golf.json")
    s.add_argument("--out", metavar="DIR", help="output folder (default ./out)")
    s.add_argument("--config", metavar="FILE", help="a JSON file with page settings (player, site, out) kept outside the rounds file")
    s.add_argument("--no-3d", action="store_true", help="2D sketches only: faster, and no Chrome needed")
    s.add_argument("--open", action="store_true", help="then serve the page on 127.0.0.1 and open it in your browser")
    s.add_argument("--verbose", action="store_true", help="also print the engine's timings and file sizes")
    s.set_defaults(fn=cmd_build)

    s = sub.add_parser("open", prog=f"{_prog()} open", help="serve ./out and open it",
                       description="Serve a built page on 127.0.0.1 (a free port) and open it in your browser. "
                                   "A page opened straight from disk shows only its static drawing.")
    s.add_argument("--out", metavar="DIR", help="the built folder (default ./out)")
    s.add_argument("--no-browser", action="store_true", help="serve only; print the address")
    s.set_defaults(fn=cmd_open)

    a = ap.parse_args(argv)
    return a.fn(a)


if __name__ == "__main__":
    sys.exit(main())
