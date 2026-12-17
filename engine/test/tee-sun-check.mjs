#!/usr/bin/env node
// The Earliest tee sun (2026-12-14): elevation() against NOAA's solar calculator algorithm, and
// the tile's placement and twilight. No browser.   node engine/test/tee-sun-check.mjs
// References: NOAA's spreadsheet algorithm (Meeus, with its refraction), run independently in
// Python for three invented early tee times at the demo course (37.72, -122.49).
import { elevation } from '../lib/sun.mjs';
import { sunPlace } from '../lib/charts.mjs';
let bad = 0;
const ok = (cond, msg) => { if (!cond) { bad++; console.log('FAIL', msg); } };
for (const [iso, lat, lon, noaa] of [
  ['2026-06-20T06:05:00-07:00', 37.72, -122.49, 2.31],
  ['2026-01-10T07:40:00-08:00', 37.72, -122.49, 2.04],
  ['2026-07-04T05:58:00-07:00', 37.72, -122.49, 0.43],
  ['2026-03-14T08:10:00-07:00', 37.72, -122.49, 8.67],
]) { const e = elevation(Date.parse(iso), lat, lon); ok(Math.abs(e - noaa) < .3, `${iso}: ${e.toFixed(2)} against NOAA ${noaa}`); }
// placement: the sprite's sun (centre 18 of 52 units up) moved to the elevation, clamped
const up = e => 18 - sunPlace(e).y / 100 * 52;
ok(Math.abs(up(0)) < .1, 'horizon at 0 degrees');
ok(Math.abs(up(35) - 30) < .1 && Math.abs(up(60) - 30) < .1, 'top at 35 degrees, clamped above');
ok(up(10) > up(5) && up(5) > up(1), 'rises with the sun');
ok(up(-5) < 0 && sunPlace(-5).o4 === 0 && sunPlace(-5).o1 === 1, 'below the horizon: no rays, twilight');
ok(sunPlace(2).o4 === 1 && sunPlace(2).o0 === 0, 'up: rays, no night');
console.log(bad ? `tee-sun-check: ${bad} failed` : 'tee-sun-check: ok');
process.exit(bad ? 1 : 0);
