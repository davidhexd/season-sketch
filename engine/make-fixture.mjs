#!/usr/bin/env node
// Write engine/fixture/golf.json with PLACEHOLDER data (the fixture the page is built from until
// the Garmin pipeline writes real data). Same shape the Garmin job must produce; see
// engine/golf.schema.json and engine/README.md.
//
//   node engine/make-fixture.mjs
//
// Hole lines and pars come from OpenStreetMap (ODbL) for TPC Harding Park, used as the
// sample home course. Every score, shot and stat is invented. Seeded, so reruns match.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const OSM = JSON.parse(fs.readFileSync(`${HERE}/course/harding-park/harding-park-osm.json`, 'utf8')).elements;

// Local metres around Harding Park (x east, y north).
const LAT0 = 37.7225, LON0 = -122.4925;
const KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const m = ([lat, lon]) => [(lon - LON0) * KX, (lat - LAT0) * KY];
const ll = ([x, y]) => [+(LAT0 + y / KY).toFixed(6), +(LON0 + x / KX).toFixed(6)];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const YD = 1.09361;

function rng(seed) { // mulberry32
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

const HOLES = {};
for (const e of OSM) if (e.tags.golf === 'hole' && !e.tags.name) HOLES[+e.tags.ref] = { par: +e.tags.par, pts: e.geometry.map(m) };
const lineLen = P => P.slice(1).reduce((s, p, i) => s + dist(P[i], p), 0);
function along(P, f) {
  let d = f * lineLen(P);
  for (let i = 0; i < P.length - 1; i++) {
    const s = dist(P[i], P[i + 1]);
    if (d <= s || i === P.length - 2) { const t = s ? d / s : 0; return [[P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t], i]; }
    d -= s;
  }
}
const unit = (a, b) => { const L = dist(a, b); return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
const rightOf = (p, d, mm) => [p[0] + d[1] * mm, p[1] - d[0] * mm]; // golfer's right, facing d

// Stroke index per hole (placeholder, not the course's published card).
const HCP_IDX = [9, 5, 15, 1, 11, 3, 13, 17, 7, 6, 16, 2, 10, 4, 12, 8, 18, 14];
const harding = {
  name: 'TPC Harding Park', short: 'Harding Park', location: [37.7244, -122.4934], tees: 'Blue', osm: true,
  holes: Array.from({ length: 18 }, (_, i) => ({ par: HOLES[i + 1].par, yards: Math.round(lineLen(HOLES[i + 1].pts) * YD), handicap: HCP_IDX[i] })),
};
const generic = pars => pars.map(par => ({ par, yards: par === 3 ? 165 : par === 4 ? 380 : 520 }));
const COURSES = {
  'harding-park': harding,
  'lincoln-park': { name: 'Lincoln Park Golf Course', short: 'Lincoln Park', location: [37.7836, -122.4950], tees: 'White', holes: generic([4,4,3,4,4,3,4,3,4, 4,3,4,4,3,4,4,4,4]) },
  'gleneagles': { name: 'Gleneagles Golf Course', short: 'Gleneagles', location: [37.7175, -122.4237], tees: 'Blue', holes: generic([4,5,3,4,4,4,3,4,5, 4,4,3,5,4,4,3,4,5]) },
  'sharp-park': { name: 'Sharp Park Golf Course', short: 'Sharp Park', location: [37.6248, -122.4889], tees: 'Blue', holes: generic([4,4,3,5,4,4,3,4,5, 5,4,3,4,4,4,3,4,5]) },
};

// ---- the featured round (Dec 7, Harding Park): same placeholder as the approved design ----
// Shaped like Garmin data: full shots only (putts are counted on the scorecard), and the
// penalty logged on the hole.
const SCORES = [4, 5, 3, 5, 4, 5, 4, 3, 6, 5, 3, 7, 4, 5, 4, 5, 4, 3]; // 79; No. 12 double bogey, No. 18 birdie
const PUTTS = [2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
const CLUB_BY_LEFT = y => y > 240 ? 'Driver' : y > 215 ? '3 wood' : y > 200 ? '5 wood' : y > 185 ? '4 hybrid' : y > 172 ? '5 iron'
  : y > 160 ? '6 iron' : y > 148 ? '7 iron' : y > 136 ? '8 iron' : y > 124 ? '9 iron' : y > 105 ? 'PW' : y > 40 ? 'Wedge' : 'Wedge';

function featuredShots() {
  const r = rng(7), shots = [];
  for (let h = 1; h <= 18; h++) {
    if (h === 12 || h === 18) { shots.push(...(h === 12 ? hole12() : hole18())); continue; }
    const P = HOLES[h].pts, full = SCORES[h - 1] - PUTTS[h - 1];
    let pos = P[0];
    for (let k = 1; k <= full; k++) {
      const [[x, y], i] = along(P, Math.min(k / full, 1));
      const d = unit(P[i], P[i + 1]);
      const j = k < full ? (r() * 28 - 14) : (r() * 10 - 5);
      const end = [x - d[1] * j, y + d[0] * j];
      const yards = dist(pos, end) * YD;
      const type = k === 1 && HOLES[h].par > 3 ? 'tee' : 'approach';
      const club = k === 1 && HOLES[h].par > 3 ? (yards > 200 ? 'Driver' : '3 wood') : CLUB_BY_LEFT(yards);
      shots.push({ hole: h, type, club, from: ll(pos), to: ll(end), lie: k < full ? (Math.abs(j) > 11 ? 'rough' : 'fairway') : 'green' });
      pos = end;
    }
  }
  return shots;
}
function hole18() { // birdie: drive sliced into the right rough, 4 hybrid to 12 ft, one putt
  const P = HOLES[18].pts, tee = P[0], pin = P[P.length - 1];
  const [[dx, dy], i] = along(P, 1 - 172 / lineLen(P));
  const d = unit(P[i], P[i + 1]);
  const drive = rightOf([dx, dy], d, 26), appr = [pin[0] - 3.2, pin[1] - 1.6];
  return [
    { hole: 18, type: 'tee', club: 'Driver', from: ll(tee), to: ll(drive), lie: 'rough' },
    { hole: 18, type: 'approach', club: '4 hybrid', from: ll(drive), to: ll(appr), lie: 'green' },
  ];
}
function hole12() { // double bogey: slice into the trees, unplayable drop, punch out, layup, wedge, two putts
  const P = HOLES[12].pts, L = lineLen(P), pin = P[P.length - 1];
  const on = mm => { const [p, i] = along(P, Math.min(1, mm / L)); return [p, unit(P[i], P[i + 1])]; };
  const [a1, d1] = on(225), trees = rightOf(a1, d1, 38), drop = rightOf(on(222)[0], d1, 35);
  const [a3, d3] = on(250), punch = rightOf(a3, d3, 6);
  const [a4, d4] = on(L - 95), layup = rightOf(a4, d4, -4);
  const wedge = [pin[0] - 5.5, pin[1] + 3.5], putt1 = [pin[0] - 1.2, pin[1] + .6];
  return [
    // Garmin ends a penalised shot where the next one starts: the drop.
    { hole: 12, type: 'tee', club: 'Driver', from: ll(P[0]), to: ll(drop), lie: 'trees' },
    { hole: 12, type: 'punch', club: '9 iron', from: ll(drop), to: ll(punch), lie: 'fairway' },
    { hole: 12, type: 'layup', club: '5 wood', from: ll(punch), to: ll(layup), lie: 'fairway' },
    { hole: 12, type: 'approach', club: 'Wedge', from: ll(layup), to: ll(wedge), lie: 'green' },
  ];
}

// ---- the year: 24 rounds, totals as in the design; hole scores spread to match ----
const DAYS = [[1, 11], [1, 25], [2, 8], [2, 22], [3, 15], [3, 29], [4, 12], [4, 26], [5, 10], [5, 31], [6, 14], [6, 28],
  [7, 12], [7, 26], [8, 9], [8, 23], [9, 6], [9, 20], [10, 4], [10, 18], [11, 1], [11, 15], [11, 29], [12, 7]];
const TOTALS = [91, 89, 88, 90, 86, 87, 88, 85, 86, 84, 87, 85, 83, 86, 84, 82, 85, 83, 84, 81, 83, 82, 80, 79];
const HCP = [14.6, 14.6, 14.3, 14.4, 14.0, 13.8, 13.9, 13.5, 13.4, 13.6, 13.1, 12.9, 13.0, 12.7, 12.6, 12.4, 12.5, 12.2, 12.3, 12.0, 11.9, 12.0, 11.8, 11.8];
const AWAY = { 2: 'lincoln-park', 6: 'gleneagles', 9: 'lincoln-park', 13: 'sharp-park', 16: 'gleneagles', 21: 'lincoln-park', 4: 'sharp-park' };
const TEE = { 11: '06:12' }; // Jun 21 in the design; here the Jun 14 round is the early one
const pad = n => String(n).padStart(2, '0');

function spread(r, pars, total, hole12Bias) {
  // Random scores against par (some birdies, mostly pars and bogeys), then nudge holes until
  // the total matches.
  const pick = () => { const x = r(); return x < .09 ? -1 : x < .42 ? 0 : x < .82 ? 1 : x < .96 ? 2 : 3; };
  const s = pars.map(p => p + pick());
  if (hole12Bias) s[11] = Math.max(s[11], pars[11] + 1);
  let sum = s.reduce((a, b) => a + b, 0), guard = 0;
  while (sum !== total && guard++ < 999) {
    const i = Math.floor(r() * 18), up = sum < total;
    const d = s[i] - pars[i];
    if (up && d < 3) { s[i]++; sum++; } else if (!up && d > 0) { s[i]--; sum--; }
  }
  return s;
}

const r = rng(42), rounds = [];
DAYS.forEach(([mo, d], k) => {
  const course = AWAY[k] || 'harding-park', C = COURSES[course], pars = C.holes.map(h => h.par);
  const last = k === DAYS.length - 1;
  const strokes = last ? SCORES : spread(r, pars, TOTALS[k], course === 'harding-park');
  const putts = last ? PUTTS : strokes.map((s, i) => Math.min(s - 1, s < pars[i] ? 1 : r() < .2 ? 1 : r() < .12 ? 3 : 2));
  const tee = TEE[k] || `${pad(7 + Math.floor(r() * 5))}:${pad(Math.floor(r() * 6) * 10)}`;
  const date = `2026-${pad(mo)}-${pad(d)}`;
  const mins = 250 + Math.floor(r() * 40);
  const [th, tm] = tee.split(':').map(Number), endM = th * 60 + tm + mins;
  const driveYds = k === 15 ? 296 : 238 + Math.floor(r() * 45);
  const round = {
    id: `${date}-${course}`, course, tees: C.tees, source: 'garmin',
    start: `${date}T${tee}:00-08:00`, end: `${date}T${pad(Math.floor(endM / 60))}:${pad(endM % 60)}:00-08:00`,
    holes: strokes.map((s, i) => ({ strokes: s, putts: putts[i], ...(last && i === 11 ? { penalties: 1 } : {}) })),
    distanceKm: +(6.6 + r() * 1.4).toFixed(1),
    longestDrive: { yards: driveYds, hole: k === 15 ? 10 : 1 + Math.floor(r() * 18) },
    clubs: { Driver: 12 + Math.floor(r() * 3), '3 wood': 1 + Math.floor(r() * 2), '5 wood': 1 + Math.floor(r() * 2), '4 hybrid': 2 + Math.floor(r() * 2),
      '6 iron': 1 + Math.floor(r() * 2), '7 iron': 7 + Math.floor(r() * 3), '8 iron': 3 + Math.floor(r() * 3), '9 iron': 5 + Math.floor(r() * 3),
      PW: 7 + Math.floor(r() * 3), Wedge: 4 + Math.floor(r() * 3) },
  };
  if (last) round.shots = featuredShots();
  rounds.push(round);
});
const latest = rounds[rounds.length - 1];

const notes = [
  { chart: 'handicap', date: '2026-07-12', text: 'driver came around' },
];

const golf = {
  schema: 2,
  placeholder: true,
  updated: '2026-12-13T20:00:00Z',
  player: { name: 'Sam Sample', hand: 'right', homeCourse: 'harding-park' },
  lastRound: latest.end,
  handicap: { index: 11.8, previous: 12.0, history: rounds.map((rd, i) => ({ date: rd.start.slice(0, 10), index: HCP[i] })) },
  featured: { round: latest.id },
  notes,
  courses: COURSES,
  rounds,
};

const out = path.join(HERE, 'fixture/golf.json');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(golf) + '\n');
console.log(`wrote ${path.relative(ROOT, out)}: ${rounds.length} rounds, ${latest.shots.length} shots, ${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
