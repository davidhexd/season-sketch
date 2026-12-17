"""The Python -> Node boundary: golf.json (+ site config) on disk, then engine/build.sh."""
from __future__ import annotations

import json
import os
import subprocess
import tempfile
from pathlib import Path

from .config import HOME

ENGINE = Path(__file__).resolve().parents[1] / "engine"


NODE_MAJOR = 22


def check_node() -> None:
    """One clear line when Node is missing or too old (engine/package.json `engines`)."""
    try:
        v = subprocess.run(["node", "--version"], capture_output=True, text=True, check=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        raise SystemExit(f"Node {NODE_MAJOR}+ is needed to build the page, and `node` wasn't found: https://nodejs.org/")
    try:
        major = int(v.lstrip("v").split(".")[0])
    except ValueError:
        return
    if major < NODE_MAJOR:
        raise SystemExit(f"Node {NODE_MAJOR}+ is needed to build the page; this is {v}: https://nodejs.org/")


def build(golf: dict, out: Path, site: dict | None = None, render3d: bool = True) -> int:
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
        return subprocess.call(["sh", str(ENGINE / "build.sh"), str(src), str(out)], env=env)
