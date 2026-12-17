#!/usr/bin/env node
// Write engine/fixture/pebble-beach.json: the default demo, a reconstructed professional round.
//
//   node engine/make-pro-fixture.mjs
//
// The hole scores are the public record of the 2000 U.S. Open's final round at Pebble Beach,
// as played by the champion (a 67): facts, cited in the round's `credit`. The player is not
// named. Every shot position is synthesised from the score on today's OpenStreetMap geometry
// (engine/course/pebble-beach, ODbL): a drive down the hole's line, an approach onto the green,
// putts to the pin. They are illustrative, not where the ball went, and the round is marked
// `source: "reconstructed"` so the page says so. No club, distance walked or putting stat is
// invented: the card carries strokes only, and the drawn putts are the shots' illustration.
// Deterministic, so reruns match.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SLUG = 'pebble-beach';
const OSM = JSON.parse(fs.readFileSync(`${HERE}/course/${SLUG}/${SLUG}-osm.json`, 'utf8')).elements;

// The 2000 U.S. Open setup (par 71, 6,846 yards; OSM has today's resort par, 5 on No. 2) and the
// champion's final-round card: pars on 1-9, 11 and 15-18; birdies on 10, 12, 13 and 14.
const PAR = [4, 4, 4, 4, 3, 5, 3, 4, 4, 4, 4, 3, 4, 5, 4, 4, 3, 5];
const YARDS = [381, 484, 390, 331, 188, 524, 106, 418, 466, 446, 380, 202, 406, 573, 397, 403, 208, 543];
const SCORE = [4, 4, 4, 4, 3, 5, 3, 4, 4, 3, 4, 2, 3, 4, 4, 4, 3, 5];
const CREDIT = 'Scores: 2000 U.S. Open, final round, public record · Shot positions are illustrative, not tracked';

const LAT0 = 36.5645, LON0 = -121.9395;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const m = ([lat, lon]) => [(lon - LON0) * KX, (lat - LAT0) * KY];
const ll = ([x, y]) => [+(LAT0 + y / KY).toFixed(6), +(LON0 + x / KX).toFixed(6)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const YD = 1.09361;

const HOLES = {}, greens = [], fairways = [], bunkers = [];
for (const e of OSM) {
  const t = e.tags;
  if (t.golf === 'hole' && t.primary) HOLES[+t.ref] = e.geometry.map(m);
  else if (t.golf === 'green' && e.geometry.length > 2) greens.push(e.geometry.map(m));
  else if (t.golf === 'fairway' && e.geometry.length > 2) fairways.push(e.geometry.map(m));
  else if (t.golf === 'bunker' && e.geometry.length > 2) bunkers.push(e.geometry.map(m));
}
const inside = (p, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > p[1]) !== (P[j][1] > p[1]) && p[0] < (P[j][0] - P[i][0]) * (p[1] - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
const onAny = (p, polys) => polys.some(P => inside(p, P));
const lineLen = P => P.slice(1).reduce((s, p, i) => s + dist(P[i], p), 0);
// The point `d` metres along the hole's line from the tee, and the line's direction there.
function along(P, d) {
  for (let i = 0; i < P.length - 1; i++) {
    const s = dist(P[i], P[i + 1]);
    if (d <= s || i === P.length - 2) { const t = Math.min(1, s ? d / s : 0); return [[P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t], [(P[i + 1][0] - P[i][0]) / s, (P[i + 1][1] - P[i][1]) / s]]; }
    d -= s;
  }
}
const side = (p, d, mm) => [p[0] + d[1] * mm, p[1] - d[0] * mm];   // mm to the golfer's right, facing d
// A small fixed sway per hole and shot, so the drawn shots don't all sit on the line.
const sway = (h, k) => Math.sin(h * 12.9898 + k * 78.233) * 6;

// Where an approach finishes `ft` feet from the pin, short of it and a little off line, on the green.
function nearPin(P, pin, ft, h) {
  const [, d] = along(P, lineLen(P) - 1), mm = ft / 3.28084;
  for (let s = mm; s > .5; s *= .8) {
    const p = side([pin[0] - d[0] * s * .8, pin[1] - d[1] * s * .8], d, (h % 2 ? 1 : -1) * s * .6);
    if (onAny(p, greens)) return p;
  }
  return [pin[0] - d[0] * .8, pin[1] - d[1] * .8];
}
// A landing spot near the line, pulled back onto the fairway if the sway put it off.
function landing(P, at, h, k) {
  const [p, d] = along(P, at);
  for (const j of [sway(h, k), sway(h, k) / 2, 0]) { const q = side(p, d, j); if (onAny(q, fairways)) return [q, 'fairway']; }
  return [p, onAny(p, fairways) ? 'fairway' : 'rough'];
}

// Hand-set lengths: a driver about 280 yards (iron off the short 4th and the tee on the 2000 card's
// shortest par 4s), birdie putts short and the par putts lag-and-tap.
const DRIVE_YD = { 4: 240, 11: 250, 3: 255, 16: 255, 15: 265 };
const FIRST_PUTT_FT = { 10: 9, 12: 6, 13: 12, 14: 28 };
// Three holes follow how the round was reported (not where the balls went): No. 16, par saved
// from the rough with a 15-footer; No. 17, par saved from a greenside bunker with a shot that
// nearly went in; No. 18, a long iron, a layup, a wedge to the middle of the green and two putts.
const centroid = P => [P.reduce((a, p) => a + p[0], 0) / P.length, P.reduce((a, p) => a + p[1], 0) / P.length];
function holeShots(h) {
  const P = HOLES[h], tee = P[0], pin = P[P.length - 1], L = lineLen(P), par = PAR[h - 1], score = SCORE[h - 1];
  const out = [], shot = (type, from, to, lie) => { out.push({ hole: h, type, from: ll(from), to: ll(to), lie }); return to; };
  const putt = (from, n) => {   // n putts from `from`: the first stops a short way past, the last drops
    let at = from;
    for (let k = 1; k <= n; k++) {
      const d = dist(at, pin), v = [(pin[0] - at[0]) / d, (pin[1] - at[1]) / d];
      const to = k === n ? pin : [pin[0] + v[0] * 1.2 + v[1] * .3, pin[1] + v[1] * 1.2 - v[0] * .3];
      at = shot('putt', at, to, k === n ? 'hole' : 'green');
    }
  };
  if (h === 16) {
    const [p, d] = along(P, 265 / YD), drive = side(p, d, 22);
    const short = along(P, L - 30)[0];
    let at = shot('tee', tee, drive, 'rough');
    at = shot('approach', at, side(short, d, 6), 'rough');
    at = shot('chip', at, nearPin(P, pin, 15, h), 'green');
    putt(at, 1); return out;
  }
  if (h === 17) {
    const b = bunkers.map(centroid).filter(c => dist(c, pin) < 30).sort((a, c) => dist(a, pin) - dist(c, pin))[0] || along(P, L - 15)[0];
    let at = shot('tee', tee, b, 'bunker');
    at = shot('bunker', at, nearPin(P, pin, 2, h), 'green');
    putt(at, 1); return out;
  }
  if (h === 18) {
    let at = shot('tee', tee, landing(P, 235 / YD, h, 1)[0], 'fairway');
    at = shot('layup', at, landing(P, L - 105 / YD, h, 2)[0], 'fairway');
    at = shot('approach', at, nearPin(P, pin, 30, h), 'green');
    putt(at, 2); return out;
  }
  const putts = h === 14 ? 2 : score < par ? 1 : 2, full = score - putts;
  const firstPutt = FIRST_PUTT_FT[h] ?? 18 + (h * 7) % 15;
  let at = tee;
  for (let k = 1; k <= full; k++) {
    const last = k === full;
    let to, lie;
    if (last) { to = nearPin(P, pin, firstPutt, h); lie = 'green'; }
    else if (k === 1) { [to, lie] = landing(P, Math.min(L - 60, (DRIVE_YD[h] ?? 280) / YD), h, k); }
    else { [to, lie] = landing(P, L - 85 / YD * 1.1, h, k); }   // a par-5 layup to wedge range
    at = shot(k === 1 && par > 3 ? 'tee' : k < full ? 'layup' : 'approach', at, to, lie);
  }
  putt(at, putts);
  return out;
}

for (let h = 1; h <= 18; h++) if (!HOLES[h]) throw new Error(`no OSM hole ${h} in course/${SLUG}`);
const id = `2000-06-18-${SLUG}`;
const round = {
  id, course: SLUG, tees: 'U.S. Open (2000)', source: 'reconstructed', credit: CREDIT,
  // The end is as reported (4:35 pm PT); the start is inferred from the same report (on the first
  // tee about 90 minutes after leaving the Lodge at 11:15 am), not a published tee time.
  start: '2000-06-18T12:45:00-07:00', end: '2000-06-18T16:35:00-07:00',
  holes: SCORE.map(strokes => ({ strokes })),
  shots: Array.from({ length: 18 }, (_, i) => holeShots(i + 1)).flat(),
};

const golf = {
  schema: 2,
  updated: '2026-12-14T20:00:00Z',
  player: { name: 'The champion', short: 'Winner', hand: 'right', homeCourse: SLUG },
  lastRound: round.end,
  // The best and worst holes: the 573-yard 14th, reached in two, and the 18th along the sea wall.
  featured: { round: id, best: 14, worst: 18 },
  notes: [],
  courses: {
    [SLUG]: {
      name: 'Pebble Beach Golf Links', short: 'Pebble Beach', location: [LAT0, LON0], tees: 'U.S. Open (2000)', osm: true,
      holes: PAR.map((par, i) => ({ par, yards: YARDS[i] })),
    },
  },
  rounds: [round],
};

const file = path.join(HERE, `fixture/${SLUG}.json`);
fs.writeFileSync(file, JSON.stringify(golf) + '\n');
const total = SCORE.reduce((a, b) => a + b, 0);
console.log(`wrote ${path.relative(ROOT, file)}: ${total} (${total - PAR.reduce((a, b) => a + b, 0)}), ${round.shots.length} illustrative shots, ${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
