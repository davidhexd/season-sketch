"""Refresh the README sourcing block and its copyable local prompts."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from season_sketch.prompts import local_prompt, manifest as read_manifest  # noqa: E402

manifest = read_manifest()
folder = ROOT / "docs/prompts"
folder.mkdir(exist_ok=True)
links = []
for provider in manifest["providers"]:
    path = folder / (provider["id"] + ".txt")
    path.write_text(local_prompt(manifest, provider))
    links.append(f"[{provider['label']}]({path.relative_to(ROOT)})")

export = manifest["officialGarminExport"]
disclaimer = manifest["disclaimer"]
block = f"""### Import your golf data

Season Sketch provides prompts that AI coding agents can use to export your data from popular golf apps, such as Garmin and Arccos, with unofficial libraries. The export runs on your computer, so your sign-in and your rounds never pass through a Season Sketch server. That is safer and more private than a hosted service that pulls your data through its own backend.

The agent writes one file, `rounds.json`, in [this format](docs/rounds.md): your scores, plus your shots if you have them. Your page is built from that file. Pick a prompt, paste its full text into Claude Code, Codex or another local coding agent, and it will help you write `rounds.json` in this checkout.

{' · '.join(links)}

Or run `./season-sketch import garmin` (or `arccos`, `other`) to print a prompt and copy it to your clipboard.

**Garmin export.** {export['instructions']} {export['local']}

<details>
<summary>About the unofficial sign-in</summary>

{disclaimer['shared']} {disclaimer['local']}

</details>"""

readme = ROOT / "README.md"
start, rest = readme.read_text().split("<!-- provider-sources -->")
_, end = rest.split("<!-- /provider-sources -->")
readme.write_text(start + "<!-- provider-sources -->\n" + block + "\n<!-- /provider-sources -->" + end)
