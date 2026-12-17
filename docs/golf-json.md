# golf.json and the build

The page is built from one data file, `golf.json`. `season-sketch build` writes it from a [rounds.json](rounds.md) (or from live Garmin), or a tool writes it directly. Its shape is [`engine/golf.schema.json`](../engine/golf.schema.json) (schema 2). Two test fixtures use it directly ([sample-data.md](sample-data.md)).

Build: `engine/build.sh <golf.json> <out dir>` ([engine.md](engine.md)) renders the featured round's best and worst holes in 3D (the course-renderer), then past rounds' best and worst holes in the time left (`season-sketch build` skips the past rounds), into `$GOLF_CACHE/holes` (default `~/.local/share/season-sketch`), and writes the page to `<out dir>`. The course-renderer needs Chrome or Chromium (`GOLF_CHROME` to pick one), `avifenc`, `avifdec`, `cwebp` and `dwebp` on PATH. It has a deadline (`GOLF_RENDER_DEADLINE`, default 600 s); past it, or on any render failure, the page still builds, the holes fall back to 2D sketches, and one `render failed: …` line goes to stderr. `GOLF_NO_RENDER=1` (the CLI's `--no-3d`) skips it. Licences for the shipped code and fonts are written to `licenses.txt` next to the page, linked from the footer.

Site copy (title, URL, licences header, the footer's rounds credit, favicon, an optional GitHub repository link) comes from a JSON file named by `GOLF_SITE_CONFIG` (the CLI writes it from `site` in rounds.json or `--config`); see [`engine/site.example.json`](../engine/site.example.json). `GOLF_SITE` (a URL) overrides its `url`.

Compare elevation strengths: `GOLF_EX` (vertical factor) and `GOLF_BOOST` (local-detail boost) override the automatic values in `course-renderer/prepare.mjs`; with `GOLF_DEBUG=<dir>` the course-renderer also writes its stills, a green close-up and a side view there.

## golf.json, schema 2

Top level:

| Field | Meaning |
|---|---|
| `schema` | `2`. Adding optional fields keeps it; renaming, removing or redefining a field bumps it. Schema 2 added partial rounds. |
| `placeholder` | `true` only for the invented-golfer fixture. The page shows a "placeholder data" stamp. |
| `updated` | When the file was written (ISO 8601). |
| `player` | `name`, optional `short` (how the scorecard row and the page title name the player; default the first word of `name`), `hand` (`right`/`left`, bends inferred shot shapes), `homeCourse` (a `courses` key). |
| `lastRound` | End of the most recent round, ISO 8601 with offset. The live "Last round" clock counts from it in the browser. |
| `handicap` | Optional: without it the page leaves out the Index column and the handicap chart. `index` now, optional `previous` (drawn erased beside it), and `history`: `[{date, index}]` oldest first. |
| `featured` | Optional. `{round}` sets which round the page opens on (header, clock, scorecard, best and worst holes, link preview); the Garmin mapper picks the most recent round whose best or worst hole has shots. Optional `best` / `worst` hole overrides. |
| `notes` | Hand-lettered annotations the data can't produce, `{chart: "handicap"|"rounds", date, text}`. The build computes milestones such as "first time under 13" and "broke 85" itself. |
| `courses` | Keyed by slug: `name`, `short` (as written on the card), `location` `[lat, lon]`, `tees`, `osm` (geometry cached under `$GOLF_CACHE/courses/<slug>/`), `holes: [{par, yards, handicap}]` (`handicap` is the optional stroke index, 1 = hardest; it breaks best/worst ties). |
| `rounds` | Oldest first. See below. |

A round: `id` (`YYYY-MM-DD-<course>`), `course`, `tees`, optional `teeRating` and `teeSlope` (WHS, from rounds.json `tee`), `source` (the app, from rounds.json `provider`: `garmin`, `arccos`, `golfpad`, `manual`, …, or `reconstructed`: real scores with illustrative shot positions, for which the page shows a "Real scores · illustrative shots" stamp), optional `credit` (where the round's data comes from, printed in the footer), `start` and `end` (local time with offset), `holes: [{strokes, putts, penalties, firstPuttFt}]` in hole order (`strokes` includes penalties; 9 or 18 entries; optional `firstPuttFt`, feet from the first putt's start to the pin, only where the source measures it: Arccos, or a rounds.json hole with a measured pin and putt positions), `partial: true` with `null` for each unscored hole when fewer holes were scored than played, and optional `distanceKm`, `longestDrive {yards, hole}`, `clubs {name: swings}` and `shots`.

A shot: `hole`, `type` (`tee`, `approach`, `layup`, `punch`, `chip`, `bunker`, `putt`, `penalty` or its synonym `drop`), `club`, `from` and `to` as `[lat, lon]` (degrees, 6 decimals; Garmin semicircles × 180/2³¹), `lie` where it finished (`tee`, `fairway`, `rough`, `bunker`, `trees`, `water`, `fringe`, `green`, `hole`, `unknown`), and an optional short `note`. A `penalty` (or `drop`) entry is a drop: `from` is where the ball was, `to` the drop spot, and it counts one stroke. A hole with `penalties` but no drop entry still shows the penalty in its shot list, without a place on the map.

Best and worst holes of the featured round: best is the lowest score against par, then the harder hole (lower `handicap`), then the longest putt holed, then the lowest hole number; worst is the highest against par, then the easier hole, then the same fallbacks reversed. `featured.best` / `featured.worst` override. If both would be the same score against par, the page shows one hole.

What each part of the page needs:

- **Scorecard, year charts and the ten tiles:** `rounds[].holes`, `start`, `course` and `courses[].holes`. The walked, longest-drive and club tiles also use `distanceKm`, `longestDrive` and `clubs`; each hides if no round has it.
- **Best and worst holes:** `shots` on the round, on a course OpenStreetMap has mapped.
- **Shot positions are published for the featured round only.** The mapped file keeps every round's shots so past rounds' holes can be rendered, but the page and the `golf.json` next to it carry only the featured round's. Only on-course positions.
- **Map data:** the course-renderer fetches and caches 3DEP, NAIP and OSM (in `$GOLF_CACHE/courses/<slug>/`) for the courses and holes it renders. Other courses need just `name`, `short` and `location`.

Rounds a provider missed go in by hand: with the Garmin provider, a `manual-rounds.json` named by `GOLF_MANUAL_ROUNDS` (`{rounds, courses, featured, notes}`), with `source: "manual"`.

## Runtime vs build

The page is static: the build renders every chart from `golf.json` into inline SVG. At runtime the page fetches `golf.json` only to read `lastRound` for the clock, so a new round shows in the clock without a rebuild, but the charts and scorecard change only when the page is rebuilt.
