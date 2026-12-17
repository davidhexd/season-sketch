# Contributing

Issues and pull requests are welcome.

## Layout

- `season_sketch/`: the Python CLI, the sources (providers), the normalised model and the mapper to golf.json.
- `engine/`: the Node page build and the course-renderer (procedural 3D, `engine/course-renderer/`). `engine/build.sh` is its one entry point ([docs/engine.md](docs/engine.md)).
- `engine/fixture/`, `engine/course/`: the sample data the tests build from ([docs/sample-data.md](docs/sample-data.md)).
- `tools/check-clean.sh`: the pre-push scan for personal data and secrets.

## Checks

- Python: `python3 -m unittest discover -s tests`.
- Smoke test of a built page: `node engine/test/disk-check.mjs <out dir | url>`.
- The other engine checks in `engine/test/` are fixture-driven; each file's header says how to run it. Timing checks are in `engine/test/perf/` and run only on an otherwise idle machine.
- Before pushing: `tools/check-clean.sh`. Keep your own patterns (name, home courses, ids) in a file outside the repo, and pass it as `CHECK_CLEAN_EXTRA=/path/to/patterns.txt`.

## Rules

- A source never ships scraping code for a service whose terms forbid it.
- A change to the course-renderer's output code changes `engine/course-renderer/deps.json` (`node engine/course-renderer/deps.mjs` rewrites it; `node engine/course-renderer/check.mjs` fails while it's stale) and re-renders every round for everyone. Say so in the CHANGELOG, with the modules `deps.json` shows changed. Comments, formatting and code the renderer doesn't use re-render nothing.
- Every golf.json field and course file the course-renderer reads is declared in `engine/course-renderer/inputs.mjs`; `check.mjs` fails on an undeclared read.
- `engine/build.sh` keeps its arguments and variables; pipelines that call it depend on them.
