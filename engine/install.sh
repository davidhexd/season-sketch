#!/bin/sh
# Install the engine's npm packages into the cache, once per lockfile. `npm install` at the repo
# root runs this (postinstall); engine/build.sh sources it, so a build installs them if needed.
#
#   sh engine/install.sh        # standalone: also checks Node, Python and the optional 3D tools
#
# The tooling runs from a copy under $GOLF_CACHE (default ~/.local/share/season-sketch, or
# $SEASON_SKETCH_HOME), never from the checkout. A failure prints one "season-sketch: ..." line with
# what was found and the fix (a Node or Python version, a failed download and npm's log).
set -eu
here=${here:-$(cd "$(dirname "$0")" && pwd)}
cache=${GOLF_CACHE:-${SEASON_SKETCH_HOME:-$HOME/.local/share/season-sketch}}
export GOLF_CACHE="$cache"
npm=${NPM:-npm}
tool="$cache/tool"
mac=; [ "$(uname -s)" = Darwin ] && mac=1
# One blank line, then the message, so it stands apart from npm's own "command failed" lines after it.
fail() { printf '\nseason-sketch: %s\n\n' "$*" >&2; exit 1; }

if [ -z "${SEASON_SKETCH_SOURCED:-}" ]; then
  # Standalone (npm install): Node and Python first, with the version found and the fix.
  # (A build checks Node itself: season_sketch/engine.py.)
  if [ -n "$mac" ]; then
    node_fix="on macOS: brew install node (Homebrew: https://brew.sh)"
    py_fix="on macOS: brew install python (Homebrew: https://brew.sh), then run npm install again in a new terminal"
  else
    node_fix="install it from https://nodejs.org/ or your package manager"
    py_fix="install it from https://www.python.org/downloads/ or your package manager"
  fi
  node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' \
    || fail "needs Node 22+; found $(node --version) ($(command -v node)). To fix it, $node_fix"
  py=$(command -v python3 || true)
  [ -n "$py" ] || fail "needs Python 3.10+, and there's no python3. To fix it, $py_fix"
  pyv=$(python3 -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])' 2>/dev/null || echo unknown)
  python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null \
    || fail "needs Python 3.10+; found $pyv ($py$([ "$py" = /usr/bin/python3 ] && echo ", the one macOS ships")). To fix it, $py_fix"
fi

mkdir -p "$tool"
rsync -a --delete --exclude node_modules --exclude .DS_Store "$here/" "$tool/src/"
lock=$(shasum "$here/package-lock.json" | cut -c1-12)
if [ ! -f "$tool/deps-$lock" ]; then
  rm -rf "$tool/node_modules" "$tool"/deps-*
  cp "$here/package.json" "$here/package-lock.json" "$tool/"
  echo "installing the engine's npm packages (first run or after an update, about 40 MB; usually under a minute)" >&2
  # Errors show as they happen (not --silent, which hid why a download failed; warn level adds only
  # notes for developers).
  st=$(mktemp "${TMPDIR:-/tmp}/season-sketch-npm.XXXXXX"); log=$(mktemp "${TMPDIR:-/tmp}/season-sketch-npm.XXXXXX")
  { (cd "$tool" && "$npm" ci --loglevel=error --no-progress --no-audit --no-fund) 2>&1 && echo 0 >"$st" || echo $? >"$st"; } | tee "$log" >&2
  rc=$(cat "$st"); npmlog=$(sed -n 's/.*complete log of this run can be found in: *//p' "$log" | tail -1)
  net=$(grep -Eo 'ETIMEDOUT|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|SELF_SIGNED_CERT[A-Z_]*|UNABLE_TO_[A-Z_]*|CERT_[A-Z_]*|407' "$log" | head -1 || true)
  rm -f "$st" "$log"
  if [ "$rc" != 0 ]; then
    why="couldn't download the engine's npm packages"
    [ -n "$net" ] && why="$why (a network error, $net)"
    fail "$why. Check your internet connection, or your proxy (HTTPS_PROXY, npm config get proxy), then try again.${npmlog:+ The npm log: $npmlog}"
  fi
  touch "$tool/deps-$lock"
fi
ln -sfn "$tool/node_modules" "$tool/src/node_modules"

if [ -z "${SEASON_SKETCH_SOURCED:-}" ]; then
  # Standalone (npm install): say what's ready and what's optional, one line each.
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
