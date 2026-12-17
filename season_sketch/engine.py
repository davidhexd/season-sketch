"""The Python -> Node boundary: golf.json (+ site config) on disk, then engine/build.sh."""
from __future__ import annotations

import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from .config import HOME

ENGINE = Path(__file__).resolve().parents[1] / "engine"


NODE_MAJOR = 22
MAC = platform.system() == "Darwin"
NODE_FIX = "on macOS: brew install node (Homebrew: https://brew.sh)" if MAC else "https://nodejs.org/"


def check_node() -> None:
    """One clear line when Node is missing or too old (engine/package.json `engines`)."""
    try:
        v = subprocess.run(["node", "--version"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit(f"Node {NODE_MAJOR}+ is needed to build the page, and `node` wasn't found; {NODE_FIX}")
    try:
        major = int(v.lstrip("v").split(".")[0])
    except ValueError:
        return
    if major < NODE_MAJOR:
        raise SystemExit(f"Node {NODE_MAJOR}+ is needed to build the page; found {v} ({shutil.which('node')}); {NODE_FIX}")


# The 3D holes need Chrome or Chromium and the image tools (engine/build.sh, engine/install.sh).
IMAGE_TOOLS = ("avifenc", "avifdec", "cwebp", "dwebp")
MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def _chrome() -> bool:
    """The same search as engine/lib/tmpdir.mjs chromePath: GOLF_CHROME, macOS Google Chrome, PATH."""
    if os.environ.get("GOLF_CHROME"):
        return True
    if os.path.exists(MAC_CHROME):
        return True
    return any(shutil.which(c) for c in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser"))


def missing_3d(mac: bool = MAC) -> str | None:
    """None when the 3D tools are all there; otherwise how to get them, as one phrase."""
    chrome = _chrome()
    images = [t for t in IMAGE_TOOLS if not shutil.which(t)]
    if chrome and not images:
        return None
    parts = [] if chrome else ["install Google Chrome" if mac else "install Chrome or Chromium"]
    if images:
        parts.append("run `brew install libavif webp`" if mac
                     else "install libavif and webp (Debian/Ubuntu: `apt install libavif-bin webp`)")
    return " and ".join(parts)


# The engine's progress lines a user doesn't need (a host reads them: scripts call engine/build.sh
# directly). `build --verbose` shows them.
_DEV_LINE = re.compile(r"^build-page: (timing: |link previews: |.* assets checked$)")


def build(golf: dict, out: Path, site: dict | None = None, render3d: bool = True, verbose: bool = False) -> int:
    """Build the page into `out` with engine/build.sh. For a user's own build: 3D for the last
    round only (earlier rounds keep their 2D sketches) and no host-only files. A host that wants
    those calls engine/build.sh itself (docs/engine.md)."""
    check_node()
    golf = {k: v for k, v in golf.items() if not k.startswith("_")}
    out = Path(out).resolve()
    env = dict(os.environ)
    env.setdefault("GOLF_CACHE", str(HOME))
    if "GOLF_PAST_BAKE_BUDGET" not in env:  # the old name still counts (engine/build.sh)
        env.setdefault("GOLF_PAST_RENDER_BUDGET", "0")
    env.setdefault("GOLF_NO_HOST_FILES", "1")
    if not any(r.get("shots") for r in golf.get("rounds", [])):
        render3d = False  # nothing to draw in 3D, so no map downloads and no Chrome
    if not render3d:
        env["GOLF_NO_RENDER"] = "quiet"  # the CLI has already said why
    with tempfile.TemporaryDirectory(prefix="gss-") as tmp:
        src = Path(tmp) / "golf.json"
        src.write_text(json.dumps(golf, ensure_ascii=False, separators=(",", ":")))
        if site:
            cfg = Path(tmp) / "site.json"
            cfg.write_text(json.dumps(site))
            env["GOLF_SITE_CONFIG"] = str(cfg)
        cmd = ["sh", str(ENGINE / "build.sh"), str(src), str(out)]
        if verbose:
            return subprocess.call(cmd, env=env)
        with subprocess.Popen(cmd, env=env, stdout=subprocess.PIPE, text=True, errors="replace") as p:
            for line in p.stdout:
                if not _DEV_LINE.match(line.rstrip("\n")):
                    sys.stdout.write(line)
                    sys.stdout.flush()
        return p.returncode
