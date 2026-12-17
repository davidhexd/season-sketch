# The engine, for your own pipeline

`season-sketch build` is the way in for most people. A pipeline of your own (fetching rounds on a schedule, say) can call the engine directly. It takes one golf.json ([golf-json.md](golf-json.md)) and writes one folder:

```sh
GOLF_SITE_CONFIG=site.json engine/build.sh <golf.json> <out dir>
```

- **Exit status:** it exits nonzero only when the page itself fails to build, and then it leaves `<out dir>` as it was. A failed render isn't fatal: those holes are 2D sketches, and one `render failed: …` line goes to stderr.
- **Caches:** the tooling runs from a copy under `$GOLF_CACHE`, never from the checkout. `engine/install.sh` makes that copy and installs its npm packages once per lockfile. `build.sh` runs it, and so does `npm install` at the repo root.

By default it builds everything; the CLI turns some of it off:

| Variable | Default | Meaning | CLI |
|---|---|---|---|
| `GOLF_CACHE` | `~/.local/share/season-sketch` | the tool copy, its npm packages, course data and rendered holes | same |
| `GOLF_SITE_CONFIG` | none | a site.json: title, url, licences header, rounds credit, favicon, repository link ([`engine/site.example.json`](../engine/site.example.json)) | from `site` |
| `GOLF_SITE` | none | a URL that overrides `url` for link-preview URLs (per channel) | not set |
| `GOLF_NO_RENDER` (or `GOLF_NO_BAKE`) | unset | `1`: no 3D, 2D sketches only | `--no-3d`, or when no round has shots |
| `GOLF_PAST_RENDER_BUDGET` (or `GOLF_PAST_BAKE_BUDGET`) | `420` | seconds for rendering earlier rounds' holes after the last round's; `0` skips them | `0` |
| `GOLF_NO_HOST_FILES` | unset | `1`: leave out `h.json`, the list of content-addressed `h/` files, for keeping them across builds and pruning old ones | `1` |
| `GOLF_COURSE_SEED` | `engine/course` | a directory of committed course seeds (`<dir>/<slug>/`), read after the course cache; set it to your own so a real round at a demo course never reads the demo's | not set |
| `GOLF_RENDER_DEADLINE` (or `GOLF_BAKE_DEADLINE`) | `600` | seconds before the last round's render gives up | same |
| `GOLF_CHROME` | Google Chrome, else Chromium on PATH | the browser the course-renderer uses | same |

The engine never sees credentials or raw provider data. Its checks run from fixtures: `engine/test/`, plus the timing checks in `engine/test/perf/`, which run only on demand.

## The course-renderer: when a round is rendered again

The 3D holes come from the course-renderer (`engine/course-renderer/`). It renders a round's holes once and keeps them in `$GOLF_CACHE/holes`. It renders a round again only when something that round's renders are made from changes:

- **Its declared inputs** (`inputs.mjs`): the golf.json fields the renders read (for example a round's start and end time, its scores and putts, its shots; the course's location, pars and stroke indexes; the player's hand) and the course files they read (OSM map, trees, buildings, water, species prior, and each hole's elevation and imagery). The renderer is given only these. Other fields, such as `firstPuttFt` or a round's club list, never cause a re-render.
- **Its course files**: the sha256 of every declared course file it reads, so an edited course seed or a refetched map re-renders the rounds on that course, and only those. A host that restores only some courses' files before a build can pass the others' hashes in `GOLF_COURSE_HASHES` (a JSON file `{<slug>: {<name>: sha256}}`).
- **Its Chrome settings** (`chrome.mjs`): the browser flags (SwiftShader, sRGB) and the card's capture (light, device scale 1). These are in the hole and card keys.
- **Its output code** (`deps.json`): the code that decides a render's bytes (`prepare.mjs`, `browser.js`, `outputs.mjs` and what they use from `src/` and `lib/`), found from their imports by esbuild and hashed per module after removing comments and formatting and dropping code they never call. It also covers the npm package versions they import, the hand-font files and the esbuild version. A comment (esbuild keeps a few, such as those in object literals and the GLSL comments in shader strings; `normHash` hashes the code without whole-line `//` comments, and `codeHash` stays while it is unchanged), a reformat, a page-only change or a change to orchestration (`render.mjs`, `render-past.mjs`) re-renders nothing. A real change to the output code re-renders every round. `deps.json` shows which modules changed, so a review can see it.

Commands:

- `node engine/course-renderer/deps.mjs`: rewrite `deps.json` after changing output code. `render.mjs` refuses to run with a stale one.
- `node engine/course-renderer/check.mjs [--in <golf.json>]`: `deps.json` is current, and the renders read nothing undeclared. It runs the Node half of every round with undeclared fields and files trapped, and checks that the result equals the result from the full golf.json. Light: no Chrome, no network. With `--in`, set `GOLF_CACHE` to the cache holding that file's courses.
- `node engine/course-renderer/render-past.mjs --in <golf.json> --out <holes dir> --plan`: which past rounds a build would render, and why, without rendering or writing anything.

For a host, `course-renderer/key.mjs` exports `codeHash()`, `roundKey(golf, round, code, files)`, `courseInputs(golf, round, hashOf)` and `isRendered(manifest, golf, round, code, hashOf)`. They need golf.json, `deps.json` and each course's OSM map (to find its holes), not esbuild. The other course files are needed only as hashes, through `hashOf(slug, name)` or `GOLF_COURSE_HASHES`.

Not keyed: the environment, meaning the Chrome/SwiftShader, encoder and Node builds. A new container image can change new renders' bytes without re-rendering old ones, as before.

Each manifest hole entry also carries its files' fingerprints (`fp`: the `h/` name hash and size of every file) and what the page build reads from them (`page`: the callouts and vertical factor from `hole.json`, the clip's size). They are written by `render.mjs`, and added by `render-past.mjs` to rendered rounds that lack them. `build-page.mjs` uses them for past rounds' files that aren't in the holes directory: it names their `h/` files from the fingerprints, and they are only named, because a host that keeps `h/` across releases already has them, and `h.json` lists them. A file that is in the holes directory is read and named from its own content, as before. If that disagrees with its fingerprint, the page build warns and the file wins, so an `h/` name never holds other content. A manifest without fingerprints falls back to reading the files. The page is byte-identical either way (`engine/test/fingerprint-check.mjs`). So a host needs to restore only the manifests of past rounds, not their files.

`build-page.mjs` prints one `build-page: timing:` line per step: engine start, fingerprinting, data, bundles, charts and sketches, fonts, link previews, write. It ends with the total.

