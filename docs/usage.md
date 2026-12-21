# Usage

Interfaces may change before 1.0.

## Install

From a clone, `npm install` installs the engine's npm packages (about 40 MB) into `~/.local/share/season-sketch` (`SEASON_SKETCH_HOME` moves it). It checks Node 22+ and Python 3.10+ first (and says how to get them), and says which of the optional 3D tools are missing. If the download fails, it names the npm log and says to check your network or proxy. A build installs the packages itself if you skip this step.

## Commands

| Command | Does |
|---|---|
| `import [app]` | prints the agent prompt for a golf app and copies it (no app: lists the apps) |
| `build [file]` | checks `file` (a rounds.json, default `./rounds.json`, or a golf.json) and builds the page into `./out` |
| `open` | serves `./out` on 127.0.0.1 and opens it in your browser |

### import

`./season-sketch import [app]` prints the agent prompt for a golf app (`garmin`, `arccos` or `other`) and copies it to your clipboard, ready to paste into Claude Code, Codex or another local coding agent. The agent exports your rounds and writes `rounds.json`. The text is the same as [docs/prompts/](prompts/). With no app, it lists the apps. `--no-copy` prints without copying. It copies with `pbcopy` on macOS, `wl-copy` or `xclip` on Linux, or `clip` on Windows. If none of them is installed, it still prints the prompt and tells you nothing was copied.

### build

`./season-sketch build [file]` builds the page into `./out`. `file` defaults to `./rounds.json`.

| Option | Does |
|---|---|
| `--open` | then serves the page on 127.0.0.1 and opens it (a page opened straight from disk shows only its static drawing) |
| `--out DIR` | writes somewhere other than `./out` |
| `--no-3d` | 2D sketches only: faster, and no Chrome needed |
| `--verbose` | also prints the engine's step timings and file sizes |
| `--config FILE` | page settings (`player`, `site`, `out`) kept in a separate file; they can also sit in `rounds.json` ([rounds.md](rounds.md)) |

Before building, it checks a rounds.json against [the schema](../schema/rounds.schema.json) and rules R1–R9. Every problem is reported at once with its path, for example `/rounds/0/holes/3/strokes: expected a whole number, got "five" [type]`, and nothing is built until they're fixed. A round that's skipped is named, with the reason. See [rounds.md](rounds.md).

### open

`./season-sketch open` serves a built page on 127.0.0.1 and opens it; `--out DIR` for another folder, `--no-browser` to only print the address. `build --open` does the same right after a build.

## Sources

| Source | How |
|---|---|
| Garmin, Arccos or another app | `./season-sketch import <app>`: your coding agent exports your rounds into `rounds.json` (unofficial sign-in for Garmin and Arccos; see the prompt) |
| `rounds.json` | typed or converted by you ([rounds.md](rounds.md)) |
| Garmin account export | coming |
| `golf.json` | the engine's own format, for tools that write it ([golf-json.md](golf-json.md)) |

## 3D holes

The last round's best and worst holes are rendered in 3D when the round has shot GPS and its course is mapped in OpenStreetMap, in the US (the course-renderer uses USGS elevation and USDA imagery). The course-renderer needs Google Chrome or Chromium, plus `avifenc` and `cwebp`:
- macOS: `brew install libavif webp`
- Debian/Ubuntu: `apt install chromium libavif-bin webp`

Without them, or with `--no-3d`, those holes are 2D sketches, and the build says which tools to install. Earlier rounds keep their 2D sketches. `examples/rounds-shots.json` shows 3D: its last round is at a course whose map, elevation and imagery are bundled. `examples/rounds-scores.json` has no shots, so it has no 3D holes.

## What a page reveals

- **Shown:** your name, course names, round dates and tee times, scores, and the GPS positions of the last round's shots on its best and worst holes.
- **Left out:** rounds in progress; and shot points more than 2.5 km from the course. A finished round is drawn on the next build, with no wait.
- **Your data:** Season Sketch never receives your sign-in or your rounds. Your coding agent's provider sees what the agent reads, as with any agent task.
- **Network:** the first build downloads the engine's npm packages from the npm registry. After that, the only network calls are to your data source and, for 3D holes, to the public map, elevation and imagery services named in the page footer.

The page is a folder of static files (`out/`). To run the engine from your own pipeline, see [engine.md](engine.md).
