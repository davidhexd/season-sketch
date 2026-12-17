#!/bin/sh
# Install the engine's npm packages into the cache, once per lockfile. `npm install` at the repo
# root runs this (postinstall); engine/build.sh sources it, so a build installs them if needed.
#
#   sh engine/install.sh        # standalone: also checks Node, Python and the optional 3D tools
#
# The tooling runs from a copy under $GOLF_CACHE (default ~/.local/share/season-sketch, or
# $SEASON_SKETCH_HOME), never from the checkout.
set -eu
here=${here:-$(cd "$(dirname "$0")" && pwd)}
cache=${GOLF_CACHE:-${SEASON_SKETCH_HOME:-$HOME/.local/share/season-sketch}}
export GOLF_CACHE="$cache"
npm=${NPM:-npm}
tool="$cache/tool"
mkdir -p "$tool"
rsync -a --delete --exclude node_modules --exclude .DS_Store "$here/" "$tool/src/"
lock=$(shasum "$here/package-lock.json" | cut -c1-12)
if [ ! -f "$tool/deps-$lock" ]; then
  rm -rf "$tool/node_modules" "$tool"/deps-*
  cp "$here/package.json" "$here/package-lock.json" "$tool/"
  echo "installing the engine's npm packages (first run or after an update, about 40 MB)" >&2
  (cd "$tool" && "$npm" ci --silent --no-audit --no-fund)
  touch "$tool/deps-$lock"
fi
ln -sfn "$tool/node_modules" "$tool/src/node_modules"

if [ -z "${SEASON_SKETCH_SOURCED:-}" ]; then
  # Standalone (npm install): say what's ready and what's optional, one line each.
  node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' \
    || { echo "season-sketch needs Node 22+; this is $(node --version)" >&2; exit 1; }
  python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null \
    || { echo "season-sketch needs Python 3.10+ (python3)" >&2; exit 1; }
  missing=""
  for t in avifenc cwebp; do command -v "$t" >/dev/null 2>&1 || missing="$missing $t"; done
  # The same search as lib/tmpdir.mjs chromePath: GOLF_CHROME, macOS Google Chrome, then PATH.
  chrome=${GOLF_CHROME:-}
  [ -n "$chrome" ] || { [ -x "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ] && chrome=found; }
  for c in google-chrome google-chrome-stable chromium chromium-browser; do [ -n "$chrome" ] || ! command -v "$c" >/dev/null 2>&1 || chrome=found; done
  [ -n "$chrome" ] || missing="$missing chrome"
  echo "season-sketch: ready. Next: ./season-sketch build rounds.json --open" >&2
  if [ -n "$missing" ]; then
    case "$missing" in *avifenc*|*cwebp*) fix="brew install libavif webp (Debian/Ubuntu: apt install libavif-bin webp)";; *) fix="";; esac
    case "$missing" in *chrome*) fix="${fix:+$fix; }install Google Chrome or Chromium";; esac
    echo "optional, for 3D holes:$missing missing: $fix" >&2
  fi
fi
