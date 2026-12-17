# Season Sketch

Make a "hand-drawn" page of your own golf season, on your own computer: a pencil scorecard, stat tiles, the year at a glance, and 3D flyovers of your best and worst holes.

An example page, live at [golf.daviddhe.com](https://golf.daviddhe.com/):

<a href="https://golf.daviddhe.com/"><img src="docs/screenshot.webp" alt="An example Season Sketch page (opens the live site)" width="830"></a>

## Setup

It takes three steps, all on your computer. You need Node 22+ and Python 3.10+.

### Install

```sh
git clone https://github.com/davidhexd/season-sketch.git && cd season-sketch
npm install
```

<!-- provider-sources -->
### Import your golf data

Season Sketch provides prompts that AI coding agents can use to export your data from popular golf apps, such as Garmin and Arccos, with unofficial libraries. The export runs on your computer, so your sign-in and your rounds never pass through a Season Sketch server. That is safer and more private than a hosted service that pulls your data through its own backend.

The agent writes one file, `rounds.json`, in [this format](docs/rounds.md): your scores, plus your shots if you have them. Your page is built from that file. Pick a prompt, paste its full text into Claude Code, Codex or another local coding agent, and it will help you write `rounds.json` in this checkout.

[Garmin](docs/prompts/garmin.txt) · [Arccos](docs/prompts/arccos.txt) · [Something else](docs/prompts/other.txt)

Or run `./season-sketch import garmin` (or `arccos`, `other`) to print a prompt and copy it to your clipboard.

**Garmin export.** Request your official export at garmin.com under Account → Data Management. Garmin emails the ZIP, sometimes days later. Direct ZIP import is planned.

<details>
<summary>About the unofficial sign-in</summary>

Season Sketch isn't affiliated with or endorsed by Garmin or Arccos. The Garmin and Arccos prompts use those apps' own sign-in, which isn't an official way in: it may stop working or go against their terms. Your email and password go only to Garmin or Arccos during that sign-in, never to Season Sketch. Season Sketch never receives your rounds either. Your coding agent's provider sees what the agent reads, as with any agent task. Your built page stays on your computer until you choose to share it.

</details>
<!-- /provider-sources -->

You can also skip the agent and write `rounds.json` yourself, starting from an example ([scores only](examples/rounds-scores.json), [with shots](examples/rounds-shots.json)).

### Build your page

```sh
./season-sketch build rounds.json --open
```

The build checks `rounds.json` first and lists every problem before it builds anything. It writes your page to `out/` as a folder of static files; `./season-sketch open` shows it again later. Run the build again when you have new rounds.

To see a whole page first, run `./season-sketch build examples/rounds-shots.json --open`. It's three made-up seasons of a fictional golfer on five real courses, with year tabs, charts and the last round's best and worst holes in 3D. The course maps it needs are bundled, so it downloads no map data.

## What you get

- **From scores alone:** the scorecard, the stat tiles and the year charts.
- **With shot GPS on a US course mapped in OpenStreetMap:** your last round's best and worst holes in 3D as well. 3D needs Google Chrome plus `brew install libavif webp`. `npm install` tells you if any of them are missing.

Every command and option is in [docs/usage.md](docs/usage.md).

## Privacy

The page shows your name, courses, dates, scores, and the shot GPS of your last round's best and worst holes. Season Sketch never receives your sign-in or your rounds; the tool itself only downloads the npm packages and, for 3D, public map data. Your coding agent's provider sees what the agent reads, as with any agent task.

## Licence

MIT © David He. Credits for the fonts and map data are in [THIRD_PARTY.md](THIRD_PARTY.md). For development, see [CONTRIBUTING.md](CONTRIBUTING.md).
