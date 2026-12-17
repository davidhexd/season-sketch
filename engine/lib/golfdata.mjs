// golf.json -> everything the page shows. Pure functions, no I/O except loading course
// geometry. Shared by build-page.mjs and the course-renderer.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { elevation } from './sun.mjs';

export const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT = path.resolve(HERE, '..');
export const YD = 1.09361, FT = 3.28084;
// Caches live outside the checkout (it may be read-only, or vendored into a site).
// engine/course/<slug>/ is a committed, read-only seed (the demo courses). A host with seeds of
// its own sets GOLF_COURSE_SEED to their directory (<dir>/<slug>/), which replaces the demo's.
export const CACHE = path.resolve(process.env.GOLF_CACHE || path.join(os.homedir(), '.local/share/season-sketch'));
const seedDir = slug => path.join(process.env.GOLF_COURSE_SEED ? path.resolve(process.env.GOLF_COURSE_SEED) : path.join(HERE, 'course'), slug);
export const courseWriteDir = slug => { const d = path.join(CACHE, 'courses', slug); fs.mkdirSync(d, { recursive: true }); return d; };
export function courseFile(slug, name) {
  for (const d of [path.join(CACHE, 'courses', slug), seedDir(slug)]) { const f = path.join(d, name); if (fs.existsSync(f)) return f; }
  return null;
}
export function courseFiles(slug) {
  const out = new Set();
  for (const d of [path.join(CACHE, 'courses', slug), seedDir(slug)]) if (fs.existsSync(d)) for (const f of fs.readdirSync(d)) out.add(f);
  return [...out];
}

export function load(file = path.join(HERE, 'fixture/golf.json')) {
  const g = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Schema 2 (2026-12-14) lets a partial round hold null for an unscored hole; a schema-1 file is
  // otherwise the same shape, so both are read.
  if (g.schema !== 2 && g.schema !== 1) throw new Error(`golf.json schema ${g.schema}: this build understands schema 2`);
  return g;
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
// Local wall-clock parts of an ISO time with offset (the time on the course, not the server's).
export function local(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso);
  const [y, mo, d, h = 0, mi = 0] = m.slice(1).map(v => +(v ?? 0));
  const dow = new Date(Date.UTC(y, mo - 1, d)).getUTCDay();
  return { y, mo, d, h, mi, dow, day: `${MON[mo - 1]} ${d}`, long: `${DOW[dow]}, ${MON[mo - 1]} ${d}` };
}
export const clock = (h, mi) => `${(h % 12) || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;

// ---------- per-round helpers ----------
// Partial rounds (schema 2): `partial: true`, and null for each hole played but
// not scored, so hole n is always holes[n - 1]. Totals and par count the scored holes only.
export const total = r => r.holes.reduce((s, h) => s + (h ? h.strokes : 0), 0);
export const pars = (g, r) => g.courses[r.course].holes.slice(0, r.holes.length).map(h => h.par);
export const scored = r => r.holes.filter(Boolean).length;
export const parScored = (g, r) => pars(g, r).reduce((s, p, i) => s + (r.holes[i] ? p : 0), 0);
export const isPartial = r => !!r.partial || r.holes.some(h => !h);
export const is18 = r => r.holes.length === 18;
// 9-hole and partial rounds: shown as rounds and counted wherever rounds are
// counted, but never an achievement: bests, rings, "broke N" and "into the Ns" judge complete
// 18-hole rounds only.
export const counted = r => is18(r) && !isPartial(r);
// "86 thru 16": a partial round's total and how many holes it covers.
export const thru = r => (isPartial(r) ? ` thru ${scored(r)}` : '');
export const holesNote = r => (isPartial(r) ? ` · thru ${scored(r)} of ${r.holes.length}` : is18(r) ? '' : ` · ${r.holes.length} holes`);
// The sun's elevation (degrees, refraction included) when a round teed off: its own instant (the
// UTC time Garmin recorded, whatever offset the watch wrote) at the course, its location rounded
// to 2 decimals (about 1 km; only the elevation is published). Null without a course location.
export function teeSun(g, r) {
  const loc = g.courses[r.course]?.location;
  if (!loc) return null;
  const [lat, lon] = loc.map(v => Math.round(v * 100) / 100);
  return +elevation(Date.parse(r.start), lat, lon).toFixed(1);
}

// The round the page opens on: golf.json's featured.round, which the mapper sets to the most
// recent round whose best or worst hole has shots (lead with a whole replay),
// else the latest round. It drives the header, the clock, the scorecard, the best and worst holes
// and the link preview's picture.
export function featuredRound(g) {
  const want = g.featured?.round;
  return (want && g.rounds.find(r => r.id === want)) || latestRound(g);
}
// The most recently played round. The year charts, tiles and lastRound follow it, not the featured.
export const latestRound = g => g.rounds.reduce((a, r) => (!a || Date.parse(r.start) > Date.parse(a.start) ? r : a), null);
// When a round ended (its start without an end): the clock's "… ago".
export const roundEnd = r => r.end || r.start;

// ---------- the year ----------
// Every calendar year with a round, oldest first (the page's year switcher).
export const years = g => [...new Set(g.rounds.map(r => local(r.start).y))].sort((a, b) => a - b);
// The page's own year: the latest round's (the featured round can be older). Past years are switched to.
export const currentYear = g => local(latestRound(g).start).y;
// The year's dispersion: golf.json's per-year block, else (an older golf.json without one) the
// all-rounds block for the current year only. Never another year's numbers.
export function yearDispersion(g, fy) {
  const d = g.dispersion;
  if (!d) return null;
  if (d.years) return d.years[fy] || null;
  return fy === currentYear(g) ? d : null;
}
export function year(g, fy = currentYear(g)) {
  const rounds = g.rounds.filter(r => local(r.start).y === fy);
  const full = rounds.filter(counted), nine = rounds.filter(r => !is18(r) && !isPartial(r)), partial = rounds.filter(isPartial);
  const best = full.reduce((b, r) => (!b || total(r) < total(b) ? r : b), null);
  // The best 18 before this year (Infinity in the first year with data): milestones and "a new
  // best" judge against all history up to the round, earlier years included.
  const priorBest = g.rounds.filter(r => local(r.start).y < fy && counted(r)).reduce((b, r) => Math.min(b, total(r)), Infinity);
  const mix = { birdie: 0, par: 0, bogey: 0, double: 0 }, counts = { birdies: 0, eagles: 0, aces: 0 };
  let streak = { n: 0, round: null };
  for (const r of rounds) {
    const P = pars(g, r);
    let run = 0;
    r.holes.forEach((h, i) => {
      if (!h) { run = 0; return; }   // an unscored hole breaks a streak
      const d = h.strokes - P[i];
      if (d <= -1) mix.birdie++; else if (d === 0) mix.par++; else if (d === 1) mix.bogey++; else mix.double++;
      if (h.strokes === 1) counts.aces++; else if (d <= -2) counts.eagles++; else if (d === -1) counts.birdies++;
      run = d <= 0 ? run + 1 : 0;
      if (run > streak.n) streak = { n: run, round: r };
    });
  }
  // Nemesis and friend: the holes of the year's most-played course (by holes scored that year;
  // ties: the home course, then the latest round) by average against par, at least 3 plays.
  // Per year, not the all-history home course (a nemesis fixed on the home
  // course counted only its rounds, so most years had none).
  const home = g.player.homeCourse, played = {}, per = {};
  for (const r of rounds) {
    const n = r.holes.filter(Boolean).length; if (!n) continue;
    const c = (played[r.course] ??= { holes: 0, last: 0 }); c.holes += n; c.last = Math.max(c.last, Date.parse(r.start));
  }
  const nemCourse = Object.keys(played).sort((a, b) => played[b].holes - played[a].holes || (b === home) - (a === home) || played[b].last - played[a].last)[0] || null;
  for (const r of rounds.filter(r => r.course === nemCourse)) {
    const P = pars(g, r);
    r.holes.forEach((h, i) => { if (!h) return; (per[i + 1] ??= { n: 0, over: 0, strokes: 0, par: P[i] }); per[i + 1].n++; per[i + 1].over += h.strokes - P[i]; per[i + 1].strokes += h.strokes; });
  }
  const holes = Object.entries(per).filter(([, v]) => v.n >= 3).map(([k, v]) => ({ course: nemCourse, hole: +k, avg: v.strokes / v.n, over: v.over / v.n, par: v.par, n: v.n }));
  holes.sort((a, b) => b.over - a.over || a.hole - b.hole);
  const nemesis = holes[0] || null, friend = holes[holes.length - 1] || null;
  const drive = rounds.filter(r => r.longestDrive?.yards).reduce((b, r) => (!b || r.longestDrive.yards > b.longestDrive.yards ? r : b), null);
  const walked = rounds.reduce((s, r) => s + (r.distanceKm || 0), 0);
  const hours = rounds.reduce((s, r) => s + (r.end ? (Date.parse(r.end) - Date.parse(r.start)) / 36e5 : 0), 0);
  // A round with only a date (timeUnknown: its start is drawn at 12:00) has no tee time to count.
  const early = rounds.filter(r => !r.timeUnknown).reduce((b, r) => { const t = local(r.start); return !b || t.h * 60 + t.mi < b.t.h * 60 + b.t.mi ? { r, t } : b; }, null);
  if (early) early.sun = teeSun(g, early.r);
  const clubs = {};
  for (const r of rounds) for (const [k, v] of Object.entries(r.clubs || {})) clubs[k] = (clubs[k] || 0) + v;
  const topClubs = Object.entries(clubs).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const byCourse = {};
  for (const r of rounds) byCourse[r.course] = (byCourse[r.course] || 0) + 1;
  const months = Array.from({ length: 12 }, () => []);
  for (const r of rounds) months[local(r.start).mo - 1].push(r);
  const putting = puttsByDistance(rounds);
  return { year: fy, rounds, full, nine, partial, best, priorBest, mix, counts, streak, nemCourse, nemesis, friend, drive, walked, hours, early, topClubs, byCourse, months, putting };
}

// Distance x putts: every hole with a first-putt distance (golf.json firstPuttFt, Arccos today),
// [feet, putts, key] with key = round id # hole (a putt's own, for the tile's marks). rounds: those
// with any distance; of: the year's rounds; chipIns: holed from off the green (0 putts) in those
// rounds, which have no first putt and aren't plotted; sources: the apps that measured the distances;
// counts: putt counts by hole for the whole year; form: which of the two the tile shows.
// Whole-number percentages of n that add up to 100 (largest remainder: rounding each alone can give
// 99 or 101); all zeros when n is.
export function wholeShares(n) {
  const t = n.reduce((a, b) => a + b, 0); if (!t) return n.map(() => 0);
  const raw = n.map(v => v * 100 / t), out = raw.map(Math.floor);
  raw.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 100 - out.reduce((a, b) => a + b, 0)).forEach(([, i]) => out[i]++);
  return out;
}
export function puttsByDistance(rounds) {
  const first = [], withD = [];
  let chipIns = 0;
  for (const r of rounds) {
    const hs = r.holes.map((h, i) => [h, i]).filter(([h]) => h && typeof h.firstPuttFt === 'number' && h.putts >= 1);
    if (!hs.length) continue;
    withD.push(r);
    for (const [h, i] of hs) first.push([h.firstPuttFt, h.putts, `${r.id}#${i + 1}`]);
    chipIns += r.holes.filter(h => h && h.putts === 0).length;
  }
  // the app that measured the distances: a round's own source, or for a merged round (also) the source
  // it took the hole's shots and putts from, Arccos (providers/arccos/mapper.py merge_one)
  const measuredBy = r => (r.also || []).includes('arccos') && r.source !== 'arccos' ? 'arccos' : r.source;
  // Putt counts (every round's card, distances or not): holes that took 1, 2 and 3+ putts; chip-ins
  // (0 putts) and scored holes with no putts logged are counted apart and left out of the shares.
  const counts = { n: [0, 0, 0], holes: 0, rounds: 0, chipIns: 0, none: 0 };
  for (const r of rounds) {
    let any = false;
    for (const h of r.holes) {
      if (!h) continue;
      if (typeof h.putts !== 'number') { counts.none++; continue; }
      any = true;
      if (h.putts === 0) { counts.chipIns++; continue; }
      counts.n[Math.min(h.putts, 3) - 1]++; counts.holes++;
    }
    if (any) counts.rounds++;
  }
  // What the putting tile shows for the year (2026-12-16: "only show one year at a time and
  // change it depending on what data is available"): the distance x putts scatter when measured
  // first putts cover at least a quarter of the year's putted holes (a mixed year, Arccos rounds with
  // distances beside Garmin rounds without, keeps its scatter while its dots stand for a fair share of
  // the year: 2025's 8 of 23 rounds are 37%); otherwise the shares of holes with 1, 2 and 3+ putts,
  // from every putted hole; null when the year has neither.
  const form = first.length && first.length * 4 >= Math.max(counts.holes, first.length) ? 'distance' : counts.holes ? 'shares' : null;
  counts.pct = wholeShares(counts.n);
  return { first, rounds: withD.length, of: rounds.length, chipIns, sources: [...new Set(withD.map(measuredBy))], counts, form };
}

// Milestones drawn on the charts (computed; golf.json notes add hand-written ones). Both judge
// against all history up to the point, earlier years included, never only the year shown: a year's first "under 18" is no milestone if an earlier year was already under it.
// H: the handicap history in date order, up to the end of the year shown; from: the index of the
// year's first entry. Returns the latest "first time under" that falls in the year, if any.
// Estimated points (from the golfer's Arccos rounds, on dates without a Garmin point) are drawn
// but never judged: milestones come from Garmin's own index only. i stays an index into H.
export function handicapMilestone(H, from = 0) {
  const real = H.map((h, i) => ({ h, i })).filter(x => !x.h.estimated);
  if (!real.length) return null;
  let found = null;
  for (let k = Math.floor(real[0].h.index); k > Math.floor(Math.min(...real.map(x => x.h.index))); k--) {
    const j = real.findIndex(x => x.h.index < k);
    if (j > 0 && real[j].i >= from) found = { i: real[j].i, text: `first time under ${k}` };
  }
  return found;
}
// The year's rounds that beat every earlier 18 (this year's and before), in order.
export function newBests(y) {
  const out = []; let best = y.priorBest ?? Infinity;
  for (const r of y.full) { const s = total(r); if (s < best) { out.push(r); best = s; } }
  return out;
}
export function scoreMilestones(y) {
  // New personal bests that cross a multiple of 5: "broke 85", "79, into the 70s".
  const out = []; let best = y.priorBest ?? Infinity;
  for (const r of y.full) {
    const s = total(r);
    if (s >= best) continue;
    const k = Math.floor(best / 5) * 5;
    if (best !== Infinity && s < k) out.push({ r, text: k % 10 === 0 ? `${s}, into the ${k - 10}s` : `broke ${k}` });
    best = s;
  }
  return out.slice(-2);
}

// ---------- course geometry (OSM, cached by fetch-course.mjs) ----------
export function projector(lat0, lon0) {
  const KX = Math.cos(lat0 * Math.PI / 180) * 111320, KY = 110540;
  return { m: ([lat, lon]) => [(lon - lon0) * KX, (lat - lat0) * KY], ll: ([x, y]) => [lat0 + y / KY, lon0 + x / KX] };
}
export function courseGeo(slug) {
  const osmFile = courseFiles(slug).find(f => f.endsWith('-osm.json'));
  if (!osmFile) return null;
  const file = JSON.parse(fs.readFileSync(courseFile(slug, osmFile), 'utf8')), OSM = file.elements;
  // A file with every hole way (fetchOsm since 2026-12-14, `ways`) keys each hole by its way
  // ("5w123"), with the number's primary way in `primary`; an older file keys by number.
  const holes = {}, features = [], primary = {};
  for (const e of OSM) {
    const t = e.tags, kind = t.golf || (t.natural === 'water' ? 'water' : null);
    if (kind === 'hole' && !t.name) {
      // A string key either way: Object.entries (osmRef) reads them back as strings, and an old
      // file's numeric primary once missed its own hole there (the 2026-12-14 osmRef crash).
      const key = file.ways ? `${+t.ref}w${t.way}` : String(+t.ref);
      holes[key] = { par: +t.par, line: e.geometry, ref: +t.ref };
      if (!file.ways || t.primary) primary[+t.ref] = key;
    }
    else if (['fairway', 'green', 'tee', 'bunker', 'water'].includes(kind) && e.geometry.length > 2) features.push({ kind, pts: e.geometry });
    else if (kind === 'cartpath' && e.geometry.length > 1) features.push({ kind, pts: e.geometry });
  }
  return { holes, features, primary, ways: !!file.ways, prefix: osmFile.replace(/-osm\.json$/, '') };
}
// The OSM hole for a card number, for a hole matched by no shots (the number's primary way).
export const holeByNumber = (geo, n) => geo?.holes[geo.primary?.[n] ?? n];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const polyLen = P => P.slice(1).reduce((s, p, i) => s + dist(P[i], p), 0);
export function pointInPoly([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------- best and worst holes, shot by shot ----------
export const isDrop = s => s.type === 'penalty' || s.type === 'drop';

// One hole's shots as the page draws them, from Garmin-shaped data:
// - Putts aren't recorded as shots, only counted: draw them from the last shot to the pin.
// - Logged penalties are the truth (never inferred from a strokes gap). A penalty belongs to
//   the tee shot, and the golfer is assumed to drop near where the ball went out (never re-tees), so the
//   next shot's recorded start is the drop. The penalised tee shot gets a
//   generated, seeded path that crosses the OB line, or ends in the water when OSM has a
//   hazard there, level with the drop or past it and on its side: right is a slice, left a hook.
//   The path is illustrative; the next shot starts where Garmin recorded it.
//   With no next shot, the penalty is listed but not placed.
const seeded = str => { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; };
export function nearestOnLine(line, p) {   // {d along the line, side: + right of play, dir}
  let best = null, acc = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (L * L))), q = [a[0] + dx * t, a[1] + dy * t];
    const side = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / L, dd = dist(p, q);
    if (!best || dd < best.dd) best = { dd, d: acc + t * L, side, dir: [dx / L, dy / L], q };
    acc += L;
  }
  return best;
}
// The point d metres along a polyline (its end past the end).
function pointOnPoly(line, d) {
  let acc = 0;
  for (let i = 1; i < line.length; i++) { const s = dist(line[i], line[i - 1]); if (acc + s >= d) { const t = (d - acc) / s; return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]; } acc += s; }
  return line[line.length - 1];
}
// How far a shot finished right (+) of the line it was aimed along (m): a tee shot or layup at the
// point on the hole's line as far from the tee as it went, an approach at the pin, a punch nowhere.
export function shotOffset(line, a, b, type) {
  const len = dist(a, b), pin = line[line.length - 1];
  const target = type === 'tee' || type === 'layup' ? pointOnPoly(line, Math.min(polyLen(line), dist(a, line[0]) + len)) : type === 'punch' ? null : pin;
  if (!target) return 0;
  const td = [target[0] - a[0], target[1] - a[1]], tl = Math.hypot(...td) || 1;
  return ((b[0] - a[0]) * td[1] - (b[1] - a[1]) * td[0]) / tl;   // x east, y north: right of d is (d.y, -d.x)
}
// The drawn flight over the ground at t (0-1 of the carry), as scene.js draws it: the chord, bowed
// inside it by the slice or hook (a missed shot, at full strength).
export function trackPoint(a, b, offset, t) {
  const pw = Math.abs(offset) > 15 ? 2.7 : 2, ch = [b[0] - a[0], b[1] - a[1]], L = Math.hypot(...ch) || 1, k = offset * (t ** pw - t);
  return [a[0] + ch[0] * t + ch[1] / L * k, a[1] + ch[1] * t - ch[0] / L * k];
}
// The OB line at C: straight through C along the hole's line there (OB lines are local; one that
// followed the whole hole would run through the inside of a dogleg). Metres past it on the miss
// side (+1 right, -1 left).
export const obLine = (line, C, side, dir = null) => { const d = dir || nearestOnLine(line, C).dir; return q => ((q[0] - C[0]) * d[1] - (q[1] - C[1]) * d[0]) * side; };   // dir: the line's own direction where the shot records one (obDir)
// Where the drawn flight (tee to E, bowed by offset) last crossed that line into out of bounds,
// the reference point for the drop (Rules 18.2, local rule E-5: where the ball "last crossed" the
// edge). Null unless E finishes at least 1 m out and that point is no further from the pin than
// toPin (1 cm for rounding): the drop is never nearer the hole than where the ball went out.
export function exitPoint(line, tee, E, offset, C, side, toPin, pin, dir = null) {
  const out = obLine(line, C, side, dir);
  if (out(E) < 1) return null;
  let X = null, prev = tee, lp = out(tee);
  for (let k = 1; k <= 200; k++) {
    const q = trackPoint(tee, E, offset, k / 200), lq = out(q);
    if (lp < 0 && lq >= 0) { const t = -lp / (lq - lp); X = [prev[0] + (q[0] - prev[0]) * t, prev[1] + (q[1] - prev[1]) * t]; }
    prev = q; lp = lq;
  }
  return X && dist(X, pin) <= toPin + .01 ? X : null;
}
export function normalizeHole(r, n, proj, pin, line, features = []) {
  const raw = (r.shots || []).filter(s => s.hole === n), m = proj.m, ll = proj.ll;
  // Sanity filter: watch GPS sometimes logs a shot far off the hole or an
  // impossible distance. Drop shots that end well outside the hole's corridor or are too long
  // for any club; then make sure the last full shot ends on the green when putts follow.
  const offLine = p => nearestOnLine(line, m(p)).dd, maxLen = s => s.type === 'tee' ? 400 : 330;
  const full = raw.filter(s => s.type !== 'putt').filter(s => isDrop(s) || (offLine(s.from) < 110 && offLine(s.to) < 110 && dist(m(s.from), m(s.to)) < maxLen(s)));
  const putts = raw.filter(s => s.type === 'putt');
  const lastFull = [...full].reverse().find(s => !isDrop(s));
  if (lastFull && (r.holes[n - 1]?.putts || putts.length) && dist(m(lastFull.to), pin) > 35) {
    const a = m(lastFull.from), d = dist(a, pin) || 1, k = Math.max(0, (d - 6) / d);   // onto the green, 6 m short of the pin
    full[full.indexOf(lastFull)] = { ...lastFull, to: ll([a[0] + (pin[0] - a[0]) * k, a[1] + (pin[1] - a[1]) * k]), lie: 'green', snapped: true };
  }
  const hole = r.holes[n - 1] || {}, out = [];
  let owed = Math.max(0, (hole.penalties || 0) - full.filter(isDrop).length);
  const water = features.filter(f => f.kind === 'water').map(f => f.pts.map(m));
  full.forEach((s, i) => {
    out.push(s);
    if (!owed || isDrop(s) || i !== full.findIndex(x => !isDrop(x))) return;
    const next = full[i + 1];
    if (!next) { out.push({ hole: n, type: 'penalty', unplaced: true, from: s.to, to: s.to }); owed--; return; }
    if (isDrop(next)) return;
    const rnd = seeded(`${r.id}#${n}`), tee = m(s.from), drop = m(next.from), at = nearestOnLine(line, drop);
    let side = Math.sign(at.side), base = drop;
    const lateral = dist(tee, drop) >= 15;   // a drop where it went out, not back by the tee
    if (!lateral || Math.abs(at.side) < 3) side = side && lateral ? side : rnd() < .5 ? -1 : 1;
    if (!lateral) {
      // A drop back by the tee: the miss in the landing zone, a seeded side.
      const d = Math.min(polyLen(line) * .8, 225);
      let acc = 0; for (let k = 1; k < line.length; k++) { const L2 = dist(line[k], line[k - 1]); if (acc + L2 >= d) { const t2 = (d - acc) / L2; base = [line[k - 1][0] + (line[k][0] - line[k - 1][0]) * t2, line[k - 1][1] + (line[k][1] - line[k - 1][1]) * t2]; break; } acc += L2; }
    }
    const near = nearestOnLine(line, base), right = [near.dir[1], -near.dir[0]];
    // Garmin's own note on the shot wins: a lost ball is never called OB or put in water, and an
    // OB ball isn't snapped to water. Otherwise: water near the drop on that side? End in it;
    // if not, cross the OB line.
    // The crossing C ("I don't cheat"): he drops laterally from where the ball
    // crossed the OB line or entered the water, no nearer the hole. So C is level with the drop or
    // a little past it, out from the drop on the miss side: the water's edge, or an OB line a few
    // metres beyond the drop (at least 20 m off the hole's line; OSM has no OB lines). The flight
    // leaves play there and finishes a few metres out.
    const why = noteText(s.note), known = /lost/i.test(why) ? 'lost' : /out of bounds/i.test(why) ? 'ob' : null;
    let end = null, cross = null, bow = 1, obDir = null, lie = known || (s.lie === 'water' ? 'water' : s.lie === 'trees' ? 'trees' : 'ob');
    const fwd = lateral ? rnd() * 4 : 0, C0 = [base[0] + near.dir[0] * fwd, base[1] + near.dir[1] * fwd], out0 = [right[0] * side, right[1] * side];
    // The finish: on along the flight's line from the tee through C, turned outward only as much
    // as it takes for the drawn flight to leave play (at C's distance off the line) no nearer the
    // hole than the drop; "nearer" is straight-line distance to the pin, as in the Rules. If none
    // works from C, the nearest point around it that does (within 30 m of the drop, still out from
    // it and no further from the pin), and last a flight drawn without its bow (bow: 0).
    const toPin = dist(drop, pin), latS = q => nearestOnLine(line, q).side * side, dropLat = latS(drop);
    const finish = (C0, k) => {
      const cands = [C0];
      for (let r = 2; r <= 40; r += 2) for (let a = 0; a < 24; a++) cands.push([C0[0] + Math.cos(a * Math.PI / 12) * r, C0[1] + Math.sin(a * Math.PI / 12) * r]);
      for (const bow of [1, 0]) for (const C of cands) {
        if (latS(C) < dropLat + 1 || obLine(line, C, side)(drop) > -1 || dist(C, drop) > 30 || dist(C, pin) > toPin) continue;   // out from the drop, the drop at least 1 m in bounds
        const v = [C[0] - tee[0], C[1] - tee[1]], L = Math.hypot(...v) || 1, d = nearestOnLine(line, C).dir, og = [d[1] * side, -d[0] * side];   // og: straight out of play at C
        for (const kk of [k, 3, 1.5]) for (const w of [0, .25, .5, 1, 2, 4, 1e3]) {   // finishing a little out, or only just
          const u = [v[0] / L + og[0] * w, v[1] / L + og[1] * w], U = Math.hypot(...u) || 1, E = [C[0] + u[0] / U * kk, C[1] + u[1] / U * kk];
          if (exitPoint(line, tee, E, shotOffset(line, tee, E, s.type) * bow, C, side, toPin, pin)) return [C, E, bow];
        }
      }
      // Last: where the flight runs nearly along the hole there (or into it, past a dogleg), the
      // OB line turns (up to 45 degrees, recorded as obDir) so the flight through C crosses it
      // there: the slice or hook if that works, else straight.
      for (const bow of [1, 0]) for (const C of cands) {
        if (latS(C) < dropLat + 1 || dist(C, drop) > 30 || dist(C, pin) > toPin) continue;
        const v = [C[0] - tee[0], C[1] - tee[1]], L = Math.hypot(...v) || 1, u = [v[0] / L, v[1] / L], d = nearestOnLine(line, C).dir;
        for (const a of [0, 5, -5, 10, -10, 15, -15, 20, -20, 25, -25, 30, -30, 35, -35, 40, -40, 45, -45]) {
          const c = Math.cos(a * Math.PI / 180), sn = Math.sin(a * Math.PI / 180), dd = [d[0] * c - d[1] * sn, d[0] * sn + d[1] * c], cr = (u[0] * dd[1] - u[1] * dd[0]) * side;
          if (cr < .2) continue;   // the flight crosses it outward at 12 degrees or more
          const E = [C[0] + u[0] * Math.max(k, 1.5 / cr), C[1] + u[1] * Math.max(k, 1.5 / cr)];
          if (obLine(line, C, side, dd)(drop) <= -1 && exitPoint(line, tee, E, shotOffset(line, tee, E, s.type) * bow, C, side, toPin, pin, dd)) return [C, E, bow, dd];
        }
      }
      return [C0, [C0[0] + out0[0] * k, C0[1] + out0[1] * k], 1];   // nothing works (the check reports it)
    };
    if (!known && lie !== 'trees') {   // the nearest water edge out from the drop (straight out, or out and on, never back), within 70 m
      let hit = null;
      for (const ang of [0, 15, 30, 45, 60]) {
        const c = Math.cos(ang * Math.PI / 180), sn = Math.sin(ang * Math.PI / 180), ray = [out0[0] * c + near.dir[0] * sn, out0[1] * c + near.dir[1] * sn];
        for (const P of water) for (let k = 0; k < P.length; k++) {
          const A = P[k], B = P[(k + 1) % P.length], e = [B[0] - A[0], B[1] - A[1]], den = ray[0] * e[1] - ray[1] * e[0];
          if (Math.abs(den) < 1e-9) continue;
          const w = [A[0] - C0[0], A[1] - C0[1]], tr = (w[0] * e[1] - w[1] * e[0]) / den, te = (w[0] * ray[1] - w[1] * ray[0]) / den;
          if (tr > 0 && tr < 70 && te >= 0 && te <= 1 && (!hit || tr < hit.tr)) hit = { tr, ray };
        }
      }
      if (hit) { lie = 'water'; [cross, end, bow, obDir] = finish([C0[0] + hit.ray[0] * hit.tr, C0[1] + hit.ray[1] * hit.tr], 6 + rnd() * 4); }
    }
    if (end) { /* in the water */ }
    else if (lie === 'trees') end = [base[0] + right[0] * side * 6, base[1] + right[1] * side * 6];   // unplayable: just past the drop
    else if (lie === 'lost') { const off = 12 + rnd() * 10; end = [base[0] + right[0] * side * off, base[1] + right[1] * side * off]; }   // lost: into the long stuff off the line
    else {   // out of bounds (or water Garmin logged where OSM has none: its edge, placed the same way)
      const dl = lateral ? at.side * side : 0, ob = Math.max(dl + 2 + rnd() * 3, 20 + rnd() * 8), off = ob - dl;   // dl: the drop's distance off the line toward the miss; ob: the OB line's
      [cross, end, bow, obDir] = finish([C0[0] + out0[0] * off, C0[1] + out0[1] * off], 5 + rnd() * 4);
    }
    out[out.length - 1] = { ...s, to: ll(end), lie, generated: true, ...(cross ? { cross: ll(cross) } : {}), ...(bow === 1 ? {} : { bow }), ...(obDir ? { obDir: obDir.map(v => +v.toFixed(4)) } : {}) };
    out.push({ hole: n, type: 'penalty', from: ll(end), to: next.from, note: why || (lie === 'water' ? 'water' : lie === 'trees' ? 'unplayable' : 'OB') });
    owed--;
  });
  for (let k = 0; k < owed; k++) out.push({ hole: n, type: 'penalty', unplaced: true, from: pin, to: pin });
  // Putts: the recorded ones, then any more the card counts (Garmin sometimes logs only some),
  // drawn from where the last one finished, closing in on the pin.
  out.push(...putts);
  const count = Math.max(0, (hole.putts || 0) - putts.length), last = [...out].reverse().find(s => !isDrop(s));
  if (!count || !last || last.lie === 'hole') return out;
  let at = m(last.to);
  const seed = n * 9301 + 49297, wob = k => ((seed * (k + 3)) % 233280) / 233280 - .5;
  for (let k = 0; k < count; k++) {
    const left = count - k, d = dist(at, pin), toPin = [pin[0] - at[0], pin[1] - at[1]];
    const to = left === 1 ? pin : [pin[0] - toPin[0] / (d || 1) * Math.min(d * .15, 1.4) + wob(k) * .8, pin[1] - toPin[1] / (d || 1) * Math.min(d * .15, 1.4) + wob(k + 7) * .8];
    out.push({ hole: n, type: 'putt', club: 'Putter', from: ll(at), to: ll(to), lie: left === 1 ? 'hole' : 'green', drawn: true });
    at = to;
  }
  return out;
}
// Shot shape is a stylized inference from where the ball finished relative to the intended
// line, not measured ball flight. Right-handed: a ball finishing right curved right.
// OSM's hole numbers don't always match the card (one course's back nine was numbered differently
// in OSM), and courses that share land carry several holes with each number. Each played hole with
// shots is matched to the OSM hole its shots sit on (2026-12-14, the shot-based match): the mean of
// each swing's distance off the hole line (start or end, whichever is further, capped at 300 m),
// plus half the distance from its first swing to the tee; best pairs first, one-to-one, under
// 150. A hole without shots takes the way with its number that lies nearest its matched
// neighbours (the same course), else the number's primary.
const matched = new WeakMap();
export function osmRef(g, r, n) {
  if (!matched.has(r)) {
    const geo = courseGeo(r.course), map = {};
    if (geo && r.shots?.length) {
      const proj = projector(...g.courses[r.course].location), lines = Object.entries(geo.holes).map(([key, H]) => [key, H.line.map(proj.m), H.ref]);
      const pairs = [];
      for (let k = 1; k <= r.holes.length; k++) {
        const raw = r.shots.filter(s => s.hole === k && s.type !== 'putt' && !isDrop(s)); if (!raw.length) continue;
        const pts = raw.map(s => [proj.m(s.from), proj.m(s.to)]), tee = pts[0][0];
        for (const [key, L] of lines) {
          if (L.length < 2) continue;
          const off = pts.reduce((a, [p, q]) => a + Math.min(300, Math.max(nearestOnLine(L, p).dd, nearestOnLine(L, q).dd)), 0) / pts.length;
          pairs.push([off + .5 * dist(tee, L[0]), k, key]);
        }
      }
      pairs.sort((x, y) => x[0] - y[0]);
      const usedK = new Set(), usedKey = new Set();
      for (const [d, k, key] of pairs) if (d < 150 && !usedK.has(k) && !usedKey.has(key)) { map[k] = key; usedK.add(k); usedKey.add(key); }
      for (let k = 1; k <= r.holes.length; k++) {
        if (map[k] != null) continue;
        const cands = lines.filter(([key, , ref]) => ref === k && !usedKey.has(key)); if (!cands.length) continue;
        const near = [map[k - 1], map[k + 1]].filter(x => x != null).map(key => lines.find(l => l[0] === String(key))?.[1]).filter(Boolean);
        const pick = near.length ? cands.map(c => [Math.min(...near.map(L => Math.min(dist(c[1][0], L[L.length - 1]), dist(c[1][c[1].length - 1], L[0])))), c[0]]).sort((a, b) => a[0] - b[0])[0][1] : (geo.primary[k] ?? cands[0][0]);
        map[k] = pick; usedKey.add(pick);
      }
    }
    matched.set(r, map);
  }
  return matched.get(r)[n] ?? courseGeo(r.course)?.primary[n] ?? n;
}

// null when the course has no OSM geometry for this hole (callers draw no map for it).
export function holeStory(g, r, n) {
  if (!r.holes[n - 1]) return null;   // an unscored hole (partial round)
  const geo = courseGeo(r.course), ref = osmRef(g, r, n), H = geo?.holes[ref];
  if (!H) return null;
  const proj = projector(...g.courses[r.course].location), m = proj.m;
  const line = H.line.map(m), L = polyLen(line), pin = line[line.length - 1];
  const hand = g.player.hand === 'left' ? -1 : 1;
  const shots = normalizeHole(r, n, proj, pin, line, geo.features);
  let stroke = 0;
  const out = shots.map(s => {
    const a = m(s.from), b = m(s.to), len = dist(a, b);
    stroke += 1;
    const row = { ...s, stroke, a, b, meters: len };
    if (isDrop(s)) return row;
    if (s.type === 'putt') { row.feet = len * FT; return row; }
    const offset = shotOffset(line, a, b, s.type);   // + = finished right of the intended line
    const sd = offset * hand, big = Math.abs(offset) > 15;
    row.offset = offset;
    row.shape = Math.abs(offset) < 4 ? 'straight' : sd > 0 ? (big ? 'slice' : 'fade') : (big ? 'hook' : 'draw');
    row.missed = ['tee', 'layup', 'approach'].includes(s.type) && !['fairway', 'green', 'fringe', 'hole', 'tee'].includes(s.lie);
    row.toPin = dist(b, pin);
    return row;
  });
  // noShots: nothing recorded on this hole; it's drawn as the score on the map (charts.holeSketch).
  const noShots = !(r.shots || []).some(s => s.hole === n);
  return { n, ref, par: pars(g, r)[n - 1] ?? H.par, strokes: r.holes[n - 1].strokes, penalties: r.holes[n - 1].penalties || 0, lineLL: H.line, line, pin, L, shots: noShots ? [] : out, noShots, geo, proj };
}

// A hole whose recorded swings mostly sit off its matched OSM hole (a course sharing its land with
// another: the match picked the other course's hole) is never drawn: true when at least half of
// the hole's recorded swings are kept by the corridor filter (normalizeHole).
export function holeMatches(g, r, n) {
  const st = holeStory(g, r, n); if (!st) return false;
  const raw = (r.shots || []).filter(s => s.hole === n && s.type !== 'putt' && !isDrop(s)).length;
  const kept = st.shots.filter(s => !s.unplaced && s.type !== 'putt' && !isDrop(s)).length;
  return raw > 0 && kept >= Math.max(1, Math.ceil(raw / 2));
}

// Shot-in-hole (data invariant, 2026-12-14): how far a played hole's swings sit from the OSM hole
// it matched (osmRef), as the median over each swing's start and end of the distance to the hole
// line, metres. Above FIT_M the match is taken to be wrong (a course sharing its land with another:
// the OSM course mix-up that put 15 of 28 rounds on the wrong holes) and the page draws the hole as
// its sketch, never as a 3D hole. null: no swings recorded, or no geometry to match.
// 80 m: on the 30 real rounds (2026-12-14) the right matches reach a 58 m median at most (a
// 2-swing hole); the old number-only matcher's wrong holes sat at 66 m and up (median 336 m).
export const FIT_M = 80;
export function holeFit(g, r, n) {
  const geo = courseGeo(r.course), H = geo?.holes[osmRef(g, r, n)];
  const swings = (r.shots || []).filter(s => s.hole === n && s.type !== 'putt' && !isDrop(s));
  if (!H || !swings.length || !g.courses[r.course]?.location) return null;
  const m = projector(...g.courses[r.course].location).m, line = H.line.map(m);
  const d = swings.flatMap(s => [s.from, s.to]).map(p => nearestOnLine(line, m(p)).dd).sort((a, b) => a - b);
  const median = d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2;
  return { median, swings: swings.length, ok: median <= FIT_M };
}

// Best and worst of the scored holes (a partial round's unscored holes are never chosen); null
// when no hole is scored. Shots aren't needed: a hole without them is drawn as its score on the map.
export function bestWorst(g, r) {
  const C = g.courses[r.course], P = pars(g, r), pm = projector(...C.location).m;
  const longestPutt = n => Math.max(0, ...(r.shots || []).filter(s => s.hole === n && s.type === 'putt' && s.lie === 'hole').map(s => dist(pm(s.from), pm(s.to))));
  const shot = new Set((r.shots || []).map(s => s.hole));
  const holes = r.holes.map((h, i) => h && ({ n: i + 1, d: h.strokes - P[i], si: (r.handicaps || [])[i] ?? C.holes[i]?.handicap ?? 0, sh: shot.has(i + 1) ? 1 : 0, putt: longestPutt(i + 1) })).filter(Boolean);
  if (!holes.length) return null;
  // Best: lowest against par, then the harder hole (lower stroke index), a hole with shots, the longest putt holed, the lowest number. Worst: highest against par, then the
  // easier hole, a hole with shots, then the same reversed.
  const best = [...holes].sort((a, b) => a.d - b.d || (a.si && b.si ? a.si - b.si : 0) || b.sh - a.sh || b.putt - a.putt || a.n - b.n)[0];
  const worst = [...holes].sort((a, b) => b.d - a.d || (a.si && b.si ? b.si - a.si : 0) || b.sh - a.sh || a.putt - b.putt || b.n - a.n)[0];
  const ok = n => Number.isInteger(n) && !!r.holes[n - 1];   // an override must name a scored hole
  const fb = ok(g.featured?.best) ? g.featured.best : null, fw = ok(g.featured?.worst) ? g.featured.worst : null;
  const b = fb ?? best.n, w = fw ?? worst.n;
  const same = b === w || (!fb && !fw && best.d === worst.d);
  return { best: b, worst: same ? null : w, same, allD: best.d };
}

export const RESULT = { '-3': 'Albatross', '-2': 'Eagle', '-1': 'Birdie', 0: 'Par', 1: 'Bogey', 2: 'Double bogey', 3: 'Triple bogey' };
export const resultName = (strokes, par) => strokes === 1 ? 'Ace' : RESULT[strokes - par] || `+${strokes - par}`;

const noteText = n => !n ? '' : /OUT_OF_BOUNDS/i.test(n) ? 'out of bounds' : /LOST_BALL/i.test(n) ? 'lost ball' : /^[A-Z_]{3,}$/.test(n) ? n.toLowerCase().replace(/_/g, ' ') : n;
// The shot list rows on a hole card: [label, club, distance, result].
export function shotRows(story) {
  const rows = [];
  for (const s of story.shots) {
    if (isDrop(s)) { rows.push(['+1', s.unplaced ? 'Penalty' : 'Drop', '', noteText(s.note) || 'penalty']); continue; }
    if (s.generated) { rows.push([String(s.stroke), s.club || '', '', `${s.shape === 'straight' ? '' : s.shape + '! '}${s.lie === 'water' ? 'water' : s.lie === 'trees' ? 'trees' : s.lie === 'lost' ? 'lost ball' : 'OB'}`]); continue; }
    if (s.type === 'putt') { rows.push([String(s.stroke), 'Putt', `${Math.round(s.feet)} ft`, s.lie === 'hole' ? 'in!' : `${Math.max(1, Math.round(dist(s.b, story.pin) * FT))} ft`]); continue; }
    let res;
    if (s.lie === 'hole') res = 'in!';
    else if (s.lie === 'green') res = `${Math.round(s.toPin * FT)} ft`;
    else if (s.lie === 'trees') res = s.shape === 'straight' ? 'trees' : `${s.shape}! trees`;
    else if (s.lie === 'rough' || s.lie === 'bunker' || s.lie === 'water') res = `${s.offset > 0 ? 'right' : 'left'} ${s.lie}`;
    else if (s.type === 'punch') res = 'punch out';
    else if (s.type === 'layup') res = 'layup';
    else res = s.lie || '';
    rows.push([String(s.stroke), s.club || '', `${Math.round(s.meters * YD)} yds`, res]);
  }
  return rows;
}
