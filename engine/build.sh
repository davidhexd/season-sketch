#!/bin/sh
# Build the page from a golf.json: the engine's one entry point (the CLI and any host call it).
#
#   engine/build.sh <golf.json> <out dir>
#
# Writes the page into <out dir> (index.html, golf.json, and content-hashed assets),
# rendering the featured round's best and worst holes in 3D if they aren't cached (the
# course-renderer). Never writes inside
# the checkout: the tooling runs from a copy under $GOLF_CACHE (default
# ~/.local/share/season-sketch), and course data and rendered holes are cached there too.
# A failed render is not fatal (the page draws 2D sketches, and one "render failed: ..." line goes
# to stderr); a failed page build exits nonzero and leaves <out dir> as it was. The course-renderer
# needs avifenc, avifdec, cwebp and dwebp on PATH and stops at GOLF_RENDER_DEADLINE seconds
# (default 600). The variables' old names (GOLF_BAKE_DEADLINE, GOLF_PAST_BAKE_BUDGET, GOLF_NO_BAKE)
# are still read.
set -eu
started=$(date +%s)
[ $# -eq 2 ] || { echo "usage: $0 <golf.json> <out dir>" >&2; exit 2; }
here=$(cd "$(dirname "$0")" && pwd)
in=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
mkdir -p "$(dirname "$2")"
out=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
# The tooling, copied out of the checkout; dependencies installed once per lockfile (install.sh).
SEASON_SKETCH_SOURCED=1 . "$here/install.sh"

# The Nemesis tile's course maps: each year's nemesis course's OSM map, fetched once if not
# cached (fetch-nemesis.mjs). Never fatal:
# a tile without its map has no hole sketch.
perl -e 'alarm shift; exec @ARGV' 120 node "$tool/src/fetch-nemesis.mjs" --in "$in" || echo "nemesis course maps: fetch stopped; tiles without a map have no hole sketch" >&2

# The course-renderer. Not fatal: on any failure (missing tools, a failed fetch or hole, the
# deadline) the page still builds with 2D sketches, and one "render failed: ..." line goes to
# stderr for the job.
render_failed() { echo "render failed: $*" >&2; }
no_render=${GOLF_NO_RENDER:-${GOLF_NO_BAKE:-}}
deadline=${GOLF_RENDER_DEADLINE:-${GOLF_BAKE_DEADLINE:-600}}
export GOLF_RENDER_DEADLINE=$deadline
missing=""
for t in avifenc avifdec cwebp dwebp; do command -v "$t" >/dev/null 2>&1 || missing="$missing $t"; done
if [ -n "$no_render" ]; then
  missing=" (GOLF_NO_RENDER)"
  [ "$no_render" = quiet ] || echo "3D skipped (GOLF_NO_RENDER): the holes are 2D sketches" >&2
elif [ -n "$missing" ]; then
  render_failed "not on PATH:$missing (Homebrew: libavif, webp); the holes are 2D sketches"
else
  log=$(mktemp "${TMPDIR:-/tmp}/golf-render.XXXXXX")
  # Remove the log on any exit; a signal is re-raised after, so the exit status stays the same.
  trap 'rm -f "$log"' EXIT
  for sig in HUP INT TERM; do trap "rm -f \"\$log\"; trap - $sig EXIT; kill -$sig \$\$" $sig; done
  status=0
  # A hard stop a minute past the render's own deadline, in case it can't exit cleanly.
  limit=$(( deadline + 60 ))
  echo "rendering the 3D holes (headless Chrome; the first time takes a minute or two)" >&2
  perl -e 'alarm shift; exec @ARGV' "$limit" node "$tool/src/course-renderer/render.mjs" --in "$in" --out "$cache/holes" >"$log" 2>&1 || status=$?
  cat "$log"
  if [ "$status" -ne 0 ]; then
    why=$(grep -E 'failed|deadline|rror' "$log" | head -1)
    render_failed "${why:-exit $status}; the page uses 2D sketches where no earlier render exists"
  fi
  rm -f "$log"
fi
# Past rounds (the round picker): their best and worst holes, without stills, newest first, in
# what's left of the build's time (GOLF_PAST_RENDER_BUDGET s, default 420, 0 to skip; the build as a
# whole stays inside 15 minutes). Never fatal: a round not rendered yet shows its sketch, and the next
# run carries on. The season-sketch CLI sets 0: 3D for the last round only.
if [ -z "$missing" ]; then
  past=${GOLF_PAST_RENDER_BUDGET:-${GOLF_PAST_BAKE_BUDGET:-420}}
  room=$(( 780 - ($(date +%s) - started) - 60 ))   # a 15-minute build: the alarm below adds 60 s, and the page keeps 2 minutes
  [ "$room" -lt "$past" ] && past=$room
  [ "$past" -ge 45 ] && perl -e 'alarm shift; exec @ARGV' $(( past + 60 )) node "$tool/src/course-renderer/render-past.mjs" --in "$in" --out "$cache/holes" --budget "$past" || [ "$past" -lt 45 ] || echo "past rounds render failed; their holes show sketches" >&2
fi
node "$tool/src/build-page.mjs" --in "$in" --out "$out" --holes "$cache/holes"
