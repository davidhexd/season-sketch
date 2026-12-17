"""The copyable agent prompts, built from prompts/providers.json.

tools/render-prompts.py writes them to docs/prompts/<app>.txt; `season-sketch import <app>` prints
the same text and copies it to the clipboard.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

MANIFEST = Path(__file__).resolve().parents[1] / "prompts" / "providers.json"

# One line each for `season-sketch import` with no app.
SUMMARIES = {
    "garmin": "Garmin Golf rounds, through Garmin Connect's sign-in (unofficial)",
    "arccos": "Arccos rounds, through the Arccos app's sign-in (unofficial)",
    "other": "any other golf app or file: the agent looks for a way to export it",
}

# Tried in order; the first that is installed and succeeds wins.
CLIPBOARD_TOOLS = (("pbcopy",), ("wl-copy",), ("xclip", "-selection", "clipboard"), ("clip",))


def manifest() -> dict:
    return json.loads(MANIFEST.read_text())


def local_prompt(m: dict, provider: dict) -> str:
    """The full prompt for one provider, exactly as docs/prompts/<id>.txt holds it: the intro, four
    steps (library, fetch, convert, build) and the shared rules."""
    c = m["common"]
    convert = c["convert"] + ("\n   " + provider["convert"] if provider.get("convert") else "")
    steps = (f"1. Library: {provider['library']}", f"2. Fetch: {provider['fetch']}",
             f"3. Convert: {convert}", f"4. Build: {c['build']}")
    return "\n\n".join((provider["intro"], *steps, c["rules"])) + "\n"


def clipboard_input(tool: str, text: str) -> tuple[bytes, dict | None]:
    """The bytes and environment a clipboard tool needs to keep non-ASCII text ("×", "2³¹") intact:
    Windows clip reads UTF-16 with a byte-order mark; pbcopy reads UTF-8 only under a UTF-8 locale."""
    if tool == "clip":
        return text.encode("utf-16"), None
    if tool == "pbcopy":
        env = {k: v for k, v in os.environ.items() if k != "LC_ALL"}
        return text.encode(), {**env, "LANG": "en_US.UTF-8", "LC_CTYPE": "en_US.UTF-8"}
    return text.encode(), None


def copy_to_clipboard(text: str, which=shutil.which, run=subprocess.run) -> str | None:
    """Copy text with the first clipboard tool that works. Returns its name, or None if none did."""
    for cmd in CLIPBOARD_TOOLS:
        if not which(cmd[0]):
            continue
        data, env = clipboard_input(cmd[0], text)
        try:
            r = run(list(cmd), input=data, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=5)
        except (OSError, subprocess.SubprocessError):
            continue
        if r.returncode == 0:
            return cmd[0]
    return None
