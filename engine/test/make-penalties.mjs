#!/usr/bin/env node
// Test fixture for penalty drawing (not the page's data): fixture/golf.json with the featured
// round changed so that
//   No. 18: a hook into the lake, a drop on the left (logged penalty; Garmin ends the
//           penalised shot at the drop), then a wedge on and two putts.
//   No. 4:  a hook out of bounds, dropped on the left near where it went out, note OUT_OF_BOUNDS.
//   No. 12: the slice into the trees with a drop on the right, as in the fixture.
// No. 4's elevation and imagery aren't in the committed seed; the course-renderer fetches them into
// $GOLF_CACHE the first time.
//   node engine/test/make-penalties.mjs && node engine/course-renderer/render.mjs --in engine/test/penalties.json --holes 18,4,12 --out <dir>
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, HERE, courseGeo, projector, polyLen } from '../lib/golfdata.mjs';

const g = JSON.parse(fs.readFileSync(path.join(HERE, 'fixture/golf.json'), 'utf8'));
const r = g.rounds[g.rounds.length - 1], proj = projector(...g.courses[r.course].location), geo = courseGeo(r.course);
const line = n => geo.holes[n].line.map(proj.m);
const at = (P, d, side = 0) => {   // d metres along the hole line, side metres to the golfer's right
  let acc = 0;
  for (let i = 1; i < P.length; i++) {
    const s = Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
    if (acc + s >= d || i === P.length - 1) { const t = Math.min(1, (d - acc) / s), dx = (P[i][0] - P[i - 1][0]) / s, dy = (P[i][1] - P[i - 1][1]) / s;
      return proj.ll([P[i - 1][0] + dx * s * t + dy * side, P[i - 1][1] + dy * s * t - dx * side]).map(v => +v.toFixed(6)); }
    acc += s;
  }
};
const L18 = line(18), L4 = line(4), len4 = polyLen(L4);
r.shots = r.shots.filter(s => s.hole !== 18 && s.hole !== 4);
const drop18 = at(L18, 205, -34);
r.shots.push(
  { hole: 18, type: 'tee', club: 'Driver', from: at(L18, 0), to: drop18, lie: 'water' },
  { hole: 18, type: 'approach', club: 'Wedge', from: drop18, to: at(L18, polyLen(L18) - 5, 2), lie: 'green' },
  { hole: 4, type: 'tee', club: 'Driver', from: at(L4, 0), to: at(L4, 228, -30), lie: 'unknown', note: 'OUT_OF_BOUNDS' },
  { hole: 4, type: 'approach', club: '5 wood', from: at(L4, 228, -30), to: at(L4, len4 - 95, -3), lie: 'fairway' },
  { hole: 4, type: 'approach', club: 'Wedge', from: at(L4, len4 - 95, -3), to: at(L4, len4 - 4, 2), lie: 'green' },
);
r.shots.sort((a, b) => a.hole - b.hole);
r.holes[17] = { strokes: 5, putts: 2, penalties: 1 };   // tee (1), drop (2), wedge (3), two putts
r.holes[3] = { strokes: 6, putts: 2, penalties: 1 };    // OB (1), drop (2), 5 wood (3), wedge (4), two putts
fs.writeFileSync(path.join(HERE, 'test/penalties.json'), JSON.stringify(g) + '\n');
console.log('wrote engine/test/penalties.json');
