#!/bin/sh
# Fails if the repository's tracked files hold anything that looks personal or secret: home paths,
# tokens, cookies, e-mail addresses, or a golf.json other than the sample fixtures. Keep personal
# patterns (your name, home courses, ids) in the CHECK_CLEAN_EXTRA file, outside the repository.
# Extra patterns (one extended regex per line, case-insensitive) can come from a file kept
# outside the repository:  CHECK_CLEAN_EXTRA=/path/to/patterns.txt tools/check-clean.sh
set -u
cd "$(dirname "$0")/.."
bad=0
# Token-shaped JSON keys and long token-like values, cookies, e-mail addresses (any case).
pattern='"(oauth1?_token|oauth2?_token|di_token|di_refresh_token|refresh_token|access_token)" *:|set-cookie|eyJ[A-Za-z0-9_-]{20,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.(com|net|org|io)'
if [ -n "${CHECK_CLEAN_EXTRA:-}" ]; then
  extra=$(grep -v '^[[:space:]]*$' "$CHECK_CLEAN_EXTRA" | paste -sd'|' -)
  [ -n "$extra" ] && pattern="$pattern|$extra"
fi
# grep -E can't read Perl syntax such as lookaheads. A bad pattern must fail the check, not pass it silently.
echo | grep -i -E "$pattern" >/dev/null 2>&1; [ $? -eq 2 ] && { echo "check-clean: a pattern isn't a valid extended regex (grep -E); no lookaheads" >&2; exit 2; }
# The fonts' licence texts are kept verbatim (OFL), foundry address included, so they're not scanned.
hits=$(git ls-files -z | grep -z -v -E '^tools/check-clean\.sh$|^engine/fonts/OFL-[A-Za-z]+\.txt$' | xargs -0 grep -n -i -I -E "$pattern" -- 2>/dev/null)
if [ -n "$hits" ]; then
  printf '%s\n' "$hits"; echo "check-clean: personal or secret-looking strings above" >&2; bad=1
fi
# Home paths, case-sensitive: macOS /Users/<name>/ and Linux /home/<name>/. Lowercase "/users/"
# is an ordinary URL path segment (the Arccos API in prompts/), not a home folder.
homes=$(git ls-files -z | grep -z -v '^tools/check-clean.sh$' | xargs -0 grep -n -I -E '/Users/|/home/[a-z]' -- 2>/dev/null)
if [ -n "$homes" ]; then
  printf '%s\n' "$homes"; echo "check-clean: home-folder paths above" >&2; bad=1
fi
others=$(git ls-files | grep -E '(^|/)golf\.json$' | grep -v '^engine/fixture/golf\.json$')
if [ -n "$others" ]; then echo "check-clean: unexpected golf.json: $others" >&2; bad=1; fi
if ! grep -q '"placeholder":true' engine/fixture/golf.json || ! grep -q '"name":"Sam Sample"' engine/fixture/golf.json; then
  echo "check-clean: the fixture isn't the invented placeholder golfer" >&2; bad=1
fi
# The Pebble Beach sample fixture: real scores, an unnamed player, every round marked reconstructed and credited.
pro=engine/fixture/pebble-beach.json
if ! grep -q '"name":"The champion"' $pro || grep -q '"source":"garmin"\|"source":"manual"' $pro || [ "$(grep -o '"source":"reconstructed"' $pro | wc -l)" -ne "$(grep -o '"credit":' $pro | wc -l)" ]; then
  echo "check-clean: the Pebble Beach sample isn't the unnamed, reconstructed and credited round" >&2; bad=1
fi
# Images: only these. The engine's sky sprites and paper tiles (generated: make-sky.mjs, make-paper.mjs) and the sample courses' NAIP imagery (public domain),
# the example history's home course NAIP imagery (public domain), and the README's screenshot, which shows the author's live page by his choice. Any other
# image could be a personal one, so it fails until it's added here on purpose.
allowed_imgs='docs/screenshot.webp
engine/course/chambers-bay/naip-h15w1287539754-cir.png
engine/course/chambers-bay/naip-h15w1287539754-rgb.png
engine/course/chambers-bay/naip-h18w1287539757-cir.png
engine/course/chambers-bay/naip-h18w1287539757-rgb.png
engine/assets/paper-dark.webp
engine/assets/paper-light.webp
engine/assets/sky-dark.webp
engine/assets/sky-light.webp
engine/course/harding-park/naip-h12w685541528-cir.png
engine/course/harding-park/naip-h12w685541528-rgb.png
engine/course/harding-park/naip-h18w685545912-cir.png
engine/course/harding-park/naip-h18w685545912-rgb.png
engine/course/pebble-beach/naip-h14w697017027-cir.png
engine/course/pebble-beach/naip-h14w697017027-rgb.png
engine/course/pebble-beach/naip-h18w671717507-cir.png
engine/course/pebble-beach/naip-h18w671717507-rgb.png'
imgs=$(git ls-files | grep -i -E '\.(png|jpe?g|webp|avif|gif|heic|tiff?|bmp)$' | grep -v -x -F "$allowed_imgs")
if [ -n "$imgs" ]; then echo "check-clean: images outside the allowed list: $imgs" >&2; bad=1; fi
big=$(git ls-files -z | xargs -0 du -k 2>/dev/null | awk '$1 > 2048 {print $2}')
if [ -n "$big" ]; then echo "check-clean: files over 2 MB: $big" >&2; bad=1; fi
[ $bad -eq 0 ] && echo "check-clean: ok ($(git ls-files | wc -l | tr -d ' ') files)"
exit $bad
