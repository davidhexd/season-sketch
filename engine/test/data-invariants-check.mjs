#!/usr/bin/env node
// Data invariants (2026-12-14, docs/tasks/2026-12-14-1830-golf-data-invariants.md): the checks the
// mapper (the Garmin mapper) and the page build (lib/golfdata.mjs, build-page.mjs) make
// about their own data, on synthetic fixtures. No browser, no network. Exit 1 on any failure.
//
//   node engine/test/data-invariants-check.mjs [--out <dir>] [--holes <holes dir>]
//
// --out keeps the two fixture builds of section 5 (<dir>/base and <dir>/featured-older, each a
// page folder) for layout-check and linkpreview-check; without it they go in a temp folder.
// --holes: a render of the fixture's featured round (course-renderer/render.mjs; its manifest and hole folders), so
// the pages show its 3D stills rather than the 2D sketches; without it, the sketches.
//
// 1. An old-format course map (no `ways`) never crashes the hole match (the osmRef crash).
// 2. Stroke index: a permutation of 1..n that is the scorecard's own; duplicate tee names.
// 3. A re-saved round's end is derived; an end past RESAVED_HOURS never reaches the page.
// 3b. A shot logged late (the next hole's tee shot under the hole just finished, seen
//     on a 2026-11-25 round) moves to the next hole as its tee shot, or is dropped; others are kept.
// 4. Shot-in-hole: a hole whose shots sit far from its matched OSM hole is flagged.
// 5. Featured older than the latest (the real shape since 2026-12-14): the fixture with a newer
//    shot-less round and an older round's shots, built by build-page.mjs: the published golf.json
//    has shots on the featured round only, the header says "Round" and names the featured round,
//    and so does the stats line. A misplaced hole's shots are flagged in the build.
// 6. Mixed sources: the Garmin mapper on a synthetic cache with Garmin and Arccos rounds
//    (tests/test_arccos.py's fixture; the Arccos converter, providers/arccos/mapper.py): one round per outing (the dedupe), a merged round
//    keeps Garmin's card and only takes shots that tell it, an Arccos hole's shots and penalties
//    add up to its strokes, an Arccos-only year appears, and every round's holes fit its course.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// golfdata reads GOLF_CACHE when it loads: point it at a scratch cache first.
const CACHE = fs.mkdtempSync(path.join(os.tmpdir(), 'golf-check-'));
process.on('exit', () => fs.rmSync(CACHE, { recursive: true, force: true }));
process.env.GOLF_CACHE = CACHE;
const G = await import('../lib/golfdata.mjs');
const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let bad = 0;
const check = (what, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${info ? `  (${info})` : ''}`); if (!ok) bad++; };

// A small synthetic site: holes as 300 m lines running north, 250 m apart, from (LAT0, LON0).
const LAT0 = 37.7, LON0 = -122.4, KX = Math.cos(LAT0 * Math.PI / 180) * 111320, KY = 110540;
const ll = (x, y) => [+(LAT0 + y / KY).toFixed(7), +(LON0 + x / KX).toFixed(7)];
const holeLine = (x0, y0 = 0, len = 300) => [ll(x0, y0), ll(x0, y0 + len / 2), ll(x0, y0 + len)];
const writeOsm = (slug, elements, ways) => {
  const d = path.join(CACHE, 'courses', slug); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${slug}-osm.json`), JSON.stringify({ source: 'test', ...(ways ? { ways: 1 } : {}), elements }));
};
const hole = (ref, geometry, extra = {}) => ({ tags: { golf: 'hole', ref: String(ref), par: '4', ...extra }, geometry });
const course = (n = 4) => ({ name: 'Test', short: 'Test', location: [LAT0, LON0], holes: Array.from({ length: n }, (_, i) => ({ par: 4, handicap: i + 1 })) });
// Shots down a hole line at x (tee, approach, putt), y from 0 to 300.
const shotsOn = (n, x) => [
  { hole: n, type: 'tee', from: ll(x, 2), to: ll(x + 4, 200), lie: 'fairway' },
  { hole: n, type: 'approach', from: ll(x + 4, 200), to: ll(x, 292), lie: 'green' },
  { hole: n, type: 'putt', from: ll(x, 292), to: ll(x, 300), lie: 'hole' },
];
const strokes4 = n => Array.from({ length: n }, () => ({ strokes: 4 }));

// ---------- 1. an old-format course map ----------
// Before 2026-12-14 fetchOsm kept one way per number and no `ways` flag; courseGeo kept that
// number as the primary key, which osmRef's neighbour lookup then missed against Object.entries'
// string keys: a round with shots on hole 3 only threw on hole 2 (golfdata.mjs:424).
{
  writeOsm('old-site', [1, 2, 3, 4].map(n => hole(n, holeLine((n - 1) * 250))), false);
  const g = { player: { hand: 'right' }, courses: { 'old-site': course() }, rounds: [] };
  const r = { id: 'r-old', course: 'old-site', start: '2026-01-01T08:00:00-08:00', holes: strokes4(4), shots: shotsOn(3, 500) };
  g.rounds.push(r);
  let refs = null, err = '';
  try { refs = [1, 2, 3, 4].map(n => G.osmRef(g, r, n)); } catch (e) { err = e.message; }
  check('old-format map: osmRef does not throw', !!refs, err);
  check('old-format map: each hole keeps its own number', refs && refs.map(String).join() === '1,2,3,4', refs && refs.join());
  check('old-format map: a hole without shots still has a story', !!G.holeStory(g, r, 2));
}

// ---------- 2-3. the mapper ----------
const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import mapper as m
PARS = "434543445435344535"
MEN =   "051101150903170713061202161004180814"
WOMEN = "031305110117091507041406120218101608"
def card(chs=None, tees=None, tee="White", start="2026-11-18T19:47:21.000Z", end="2026-11-19T00:30:00.000Z",
         fstart="2026-11-18T11:47:21-08:00", fend="2026-11-18T16:30:00-08:00"):
    sc = {"id": 1, "startTime": start, "endTime": end, "formattedStartTime": fstart, "formattedEndTime": fend, "teeBox": tee,
          "holes": [{"number": n, "strokes": 5, "putts": 2} for n in range(1, 19)]}
    if chs is not None: sc["courseHandicapStr"] = chs
    cs = {"name": "Sample Links", "holePars": PARS, "lat": 37712345, "lon": -122456789, "courseGlobalId": 9001,
          "tees": [{"name": n, "holeHandicaps": h} for n, h in (tees or [])]}
    return {"roundType": "ALL"}, {"scorecardDetails": [{"scorecard": sc}], "courseSnapshots": [cs]}
NOW = 1.9e9
out = {}
def run(key, **k):
    s, d = card(**k)
    m.WARNINGS.clear()
    try:
        r, c, _ = m.map_round(1, s, d, {}, NOW, {}, {18: 4.6, 9: 2.2})
        out[key] = {"si": [h.get("handicap") for h in c["holes"]], "end": r.get("end"), "own": r.get("_hcp"), "warn": list(m.WARNINGS)}
    except m.Skip as e:
        out[key] = {"skip": str(e), "warn": list(m.WARNINGS)}
# Duplicate tee names: a men's and a women's "White" (several real courses list both).
both = [("White", WOMEN), ("White", MEN), ("Blue", MEN)]
run("dup_own", chs=MEN, tees=both)
run("dup_none", chs=None, tees=both)
run("dup_bad", chs="01" * 18, tees=both)
run("one_tee", chs=None, tees=[("White", MEN), ("Blue", WOMEN)])
run("one_tee_bad", chs=None, tees=[("White", "05" * 18)])
run("range_only", chs="05" * 18, tees=[])
run("nine", chs=None, tees=[])
# Re-saved: endTime is the save time. Over RESAVED_HOURS: derived. Exactly at it: kept.
run("resaved", end="2026-12-09T21:13:52.000Z", fend="2026-12-09T13:13:52-08:00", chs=MEN)
run("at8h", end="2026-11-19T03:47:21.000Z", fend="2026-11-18T19:47:21-08:00", chs=MEN)
run("just_over", end="2026-11-19T03:47:22.000Z", fend="2026-11-18T19:47:22-08:00", chs=MEN)
run("before_start", end="2026-11-18T18:53:38.000Z", fend="2026-11-18T10:53:38-08:00", chs=MEN)
# 3b. Late-logged shots. Positions in semicircles, ~1 m = 100 units of latitude.
def sh(n, o, kind, a, b, lie_end, t, lie_start="Rough"):
    return (n, o, {"holeNumber": n, "shotOrder": o, "shotType": kind, "shotTime": t, "meters": 100.0,
                   "startLoc": {"lat": a, "lon": 0, "lie": lie_start}, "endLoc": {"lat": b, "lon": 0, "lie": lie_end}},
            m.deg({"lat": a, "lon": 0}), m.deg({"lat": b, "lon": 0}))
def late(next_tee=False, prev_lie="Green", gap=6000, last_hole=False, next_dt=300):
    xs = [sh(3, 1, "TEE", 0, 20000, "Rough", 0), sh(3, 2, "CHIP", 20000, 30000, prev_lie, 100),
          sh(3, 3, "RECOVERY", 30000 + gap, 30000, "Green", 340)]
    if not last_hole:
        xs += [sh(4, 1, "TEE" if next_tee else "LAYUP", 30000 + gap + 23000, 60000, "Fairway", 340 + next_dt)]
    d = {}
    r = m.fix_late_logged(xs, {3: {}, 4: {}}, d)
    return {"shots": [[x[0], x[2]["shotType"], x[2]["startLoc"]["lat"], x[2]["endLoc"]["lat"], x[2]["meters"]] for x in r], "dropped": d}
out["late"] = late()
out["late_next_tee"] = late(next_tee=True)
out["late_last_hole"] = late(last_hole=True)
out["late_next_earlier"] = late(next_dt=-60)
out["late_off_green"] = late(prev_lie="Rough")
out["late_small_gap"] = late(gap=2000)
out["perm9"] = m.si_values("040801070209030605", 9)
out["perm9_odd"] = m.si_values("150305071709111301", 9)
print(json.dumps(out))
`;
const M = JSON.parse(execFileSync('python3', ['-I', '-c', py, path.join(HERE, '../season_sketch/providers/garmin')], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const MEN = [5, 11, 1, 15, 9, 3, 17, 7, 13, 6, 12, 2, 16, 10, 4, 18, 8, 14], WOMEN = [3, 13, 5, 11, 1, 17, 9, 15, 7, 4, 14, 6, 12, 2, 18, 10, 16, 8];
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
check("duplicate tee names: the scorecard's own string wins (men's White)", eq(M.dup_own.si, MEN) && !M.dup_own.warn.length, JSON.stringify(M.dup_own));
check('duplicate tee names, no scorecard string: left out, with a warning', M.dup_none.si.every(v => v == null) && /2 tees named 'White' disagree/.test(M.dup_none.warn[0] || ''), M.dup_none.warn[0]);
check('a scorecard string that is no permutation: never used; ambiguous tees: left out', M.dup_bad.si.every(v => v == null) && /not a permutation/.test(M.dup_bad.warn[0] || ''), M.dup_bad.warn[0]);
check('no scorecard string, one tee of that name: its list, with a warning', eq(M.one_tee.si, MEN) && /using the 'White' tee/.test(M.one_tee.warn[0] || ''), M.one_tee.warn[0]);
check('no valid index anywhere: left out, with a warning', M.one_tee_bad.si.every(v => v == null) && M.one_tee_bad.warn.length === 1);
check('in range but repeated ("05" x 18): not a stroke index', M.range_only.si.every(v => v == null) && M.range_only.warn.length === 1);
check('a 9-hole permutation of 1..9 is valid', eq(M.perm9, [4, 8, 1, 7, 2, 9, 3, 6, 5]));
check('odd-only indexes on 9 holes are not 1..9', M.perm9_odd === null);
check('the round carries its own index (for a per-round stroke index)', eq(M.dup_own.own, MEN));
check('re-saved (endTime the save time): end is start + its typical length', M.resaved.end === '2026-11-18T16:23:21-08:00' && !M.resaved.warn.length, M.resaved.end);
check('ending exactly RESAVED_HOURS after the start: kept', M.at8h.end === '2026-11-18T19:47:21-08:00' && !M.at8h.warn.length, M.at8h.end);
check('one second past RESAVED_HOURS: derived', M.just_over.end === '2026-11-18T16:23:21-08:00', M.just_over.end);
check('an end before the start: left out, with a warning', M.before_start.end == null && /ends -0\.9 h after its start/.test(M.before_start.warn[0] || ''), M.before_start.warn[0]);
const L = k => M[k].shots.map(x => x.slice(0, 2).join(' ')).join(', ');
check("late-logged shot: moved to the next hole as its tee shot, from its start to that hole's first shot",
  eq(M.late.shots, [[3, 'TEE', 0, 20000, 100], [3, 'CHIP', 20000, 30000, 100], [4, 'TEE', 36000, 59000, null], [4, 'LAYUP', 59000, 60000, 100]]) && eq(M.late.dropped, { late_logged_moved: 1 }), JSON.stringify(M.late));
check('late-logged shot, next hole has its tee shot: dropped', L('late_next_tee') === '3 TEE, 3 CHIP, 4 TEE' && eq(M.late_next_tee.dropped, { late_logged_dropped: 1 }), L('late_next_tee'));
check('late-logged shot on the last hole with shots: dropped', L('late_last_hole') === '3 TEE, 3 CHIP', L('late_last_hole'));
check("late-logged shot, next hole's first shot came earlier: dropped", L('late_next_earlier') === '3 TEE, 3 CHIP, 4 LAYUP', L('late_next_earlier'));
check('a gap after a shot that ended off the green: kept as recorded', L('late_off_green') === '3 TEE, 3 CHIP, 3 RECOVERY, 4 LAYUP' && eq(M.late_off_green.dropped, {}), L('late_off_green'));
check('a gap within LATE_GAP_M (20 m): kept as recorded', L('late_small_gap') === '3 TEE, 3 CHIP, 3 RECOVERY, 4 LAYUP', L('late_small_gap'));

// ---------- 4. shot-in-hole: a multi-course site ----------
// Two courses share the land: A's holes 1-4 west, B's 1-4 east, B's ways the primary per number
// (as fetchOsm picks the one nearest Garmin's course point). A's No. 3 is missing from OSM, so the
// shot match can only fall back to the number's primary: B's No. 3, the wrong course.
{
  let way = 100;
  const els = [];
  for (const n of [1, 2, 4]) els.push(hole(n, holeLine((n - 1) * 250), { way: String(way++) }));
  for (const n of [1, 2, 3, 4]) els.push(hole(n, holeLine(3000 + (n - 1) * 250), { way: String(way++), primary: '1' }));
  writeOsm('two-courses', els, true);
  const g = { player: { hand: 'right' }, courses: { 'two-courses': course() }, rounds: [] };
  const r = { id: 'r-two', course: 'two-courses', start: '2026-01-01T08:00:00-08:00', holes: strokes4(4), shots: [1, 2, 3, 4].flatMap(n => shotsOn(n, (n - 1) * 250)) };
  g.rounds.push(r);
  const f = [1, 2, 3, 4].map(n => G.holeFit(g, r, n));
  check('shots on their own course: within FIT_M', [0, 1, 3].every(i => f[i]?.ok), f.map(x => x && x.median.toFixed(1)).join(' '));
  check("No. 3 matched to the other course's hole: flagged", f[2] && !f[2].ok && f[2].median > 1000, f[2] && f[2].median.toFixed(0));
  check('a hole without swings is not judged', G.holeFit(g, { ...r, shots: [] }, 1) === null);
}

// ---------- 5. featured older than the latest, built ----------
const holesArg = process.argv.indexOf('--holes') > 0 ? path.resolve(process.argv[process.argv.indexOf('--holes') + 1]) : path.join(CACHE, 'no-holes');
fs.mkdirSync(holesArg, { recursive: true });
const outArg = process.argv.indexOf('--out') > 0 ? path.resolve(process.argv[process.argv.indexOf('--out') + 1]) : path.join(CACHE, 'pages');
fs.mkdirSync(outArg, { recursive: true });
const base = JSON.parse(fs.readFileSync(path.join(HERE, 'fixture/golf.json'), 'utf8'));
const feat = structuredClone(base);
{
  const latest = feat.rounds.find(r => r.id === base.featured.round), older = feat.rounds.find(r => r.id === '2026-11-29-harding-park');
  // the mapper keeps every round's shots: an older round has some too (here, the featured's)
  older.shots = structuredClone(latest.shots);
  // a newer round without shots: the latest, not the featured
  const src = feat.rounds.find(r => r.id === '2026-11-15-lincoln-park');
  feat.rounds.push({ ...structuredClone(src), id: '2026-12-12-lincoln-park', start: '2026-12-12T09:10:00-08:00', end: '2026-12-12T13:20:00-08:00' });
  feat.lastRound = '2026-12-12T13:20:00-08:00';
  // one hole of the featured round recorded 800 m east (as if on another course): flagged
  for (const s of latest.shots.filter(s => s.hole === 2)) for (const k of ['from', 'to']) s[k] = [s[k][0], s[k][1] + 800 / KX];
}
const build = (name, g) => {
  const inF = path.join(CACHE, `${name}.json`); fs.writeFileSync(inF, JSON.stringify(g));
  const holes = holesArg;
  let log = '';
  try { log = execFileSync('node', [path.join(HERE, 'build-page.mjs'), '--in', inF, '--out', path.join(outArg, name), '--holes', holes], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GOLF_CACHE: CACHE } }); }
  catch (e) { return { ok: false, log: `${e.stdout}${e.stderr}` }; }
  return { ok: true, log };
};
const B0 = build('base', base);
check('the plain fixture builds', B0.ok, B0.ok ? '' : B0.log.slice(-300));
// build-page's warnings go to stderr: run again capturing both, for the featured variant
const inF = path.join(CACHE, 'featured-older.json'); fs.writeFileSync(inF, JSON.stringify(feat));
let flog = '', fok = true;
try { flog = execFileSync('sh', ['-c', `node "$0" --in "$1" --out "$2" --holes "$3" 2>&1`, path.join(HERE, 'build-page.mjs'), inF, path.join(outArg, 'featured-older'), holesArg], { encoding: 'utf8', env: { ...process.env, GOLF_CACHE: CACHE } }); }
catch (e) { fok = false; flog = String(e.stdout || '') + String(e.stderr || ''); }
check('featured older than the latest: builds', fok, fok ? '' : flog.slice(-400));
if (fok) {
  const dir = path.join(outArg, 'featured-older'), P = JSON.parse(fs.readFileSync(path.join(dir, 'golf.json'), 'utf8'));
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  check('published golf.json: shots on the featured round only', eq(P.rounds.filter(r => r.shots?.length).map(r => r.id), [base.featured.round]), P.rounds.filter(r => r.shots?.length).map(r => r.id).join());
  check('published golf.json: the featured round keeps all its shots', P.rounds.find(r => r.id === base.featured.round).shots.length === base.rounds.find(r => r.id === base.featured.round).shots.length);
  check('the header label is "Round"', /<span class="rl-t">Round<\/span>/.test(html));
  check('the header names the featured round (Harding Park, Dec 7), not the latest', /class="pen hd-where"[^>]*>Harding Park</.test(html) && /hd-date">Mon, Dec 7</.test(html), (html.match(/class="pen hd-where"[^>]*>[^<]*/) || [''])[0] + ' ' + (html.match(/hd-date">[^<]*/) || [''])[0]);
  check("the clock counts from the featured round's end", html.includes('data-last="2026-12-07T12:15:00-08:00"'));
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  check('the stats line names the featured round', /Dec 7: \d+/.test(desc) && !/Dec 12/.test(desc), desc);
  check('the misplaced hole is flagged in the build log', /2026-12-07-harding-park No\. 2: median \d+ m/.test(flog), (flog.match(/WARNING: \d+ hole\(s\)[^\n]*/) || ['no warning'])[0]);
}


// ---------- 6. mixed sources: Garmin and Arccos ----------
{
  // The Garmin mapper's CLI (it merges <raw>/arccos with the Arccos converter, no club table).
  const MAP_PY = 'import sys, runpy; sys.path.insert(0, sys.argv[1]); sys.argv = sys.argv[1:]; runpy.run_module("season_sketch.providers.garmin.mapper", run_name="__main__", alter_sys=True)';
  const raw = path.join(CACHE, 'mixed-raw'), outF = path.join(CACHE, 'mixed.json');
  execFileSync('python3', ['-I', '-c', 'import sys; sys.path.insert(0, sys.argv[1]); from tests import test_arccos as t; t.write_mixed_fixture(sys.argv[2])', path.join(HERE, '..'), raw], { stdio: 'ignore' });
  execFileSync('python3', ['-I', '-c', MAP_PY, path.join(HERE, '..'), outF], { stdio: 'ignore', env: { ...process.env, GOLF_RAW_CACHE: raw, GOLF_CACHE: CACHE } });
  const g = JSON.parse(fs.readFileSync(outF, 'utf8')), R = g.rounds;
  check('mixed: sources are garmin, arccos or manual', R.every(r => ['garmin', 'arccos', 'manual'].includes(r.source)), [...new Set(R.map(r => r.source))].join());
  check('mixed: round ids unique', new Set(R.map(r => r.id)).size === R.length);
  const ms = r => Date.parse(r.start), dup = R.filter((r, i) => R.some((q, j) => j > i && q.course === r.course && Math.abs(ms(q) - ms(r)) < 3 * 3600e3));
  check('mixed: one round per outing (no two on a course within 3 h)', !dup.length, dup.map(r => r.id).join());
  const merged = R.filter(r => r.also?.includes('arccos'));
  check('mixed: the shared outing merged into the Garmin round', merged.length === 1 && merged[0].source === 'garmin', merged.map(r => r.id).join());
  const tells = r => r.holes.every((h, i) => { const s = (r.shots || []).filter(x => x.hole === i + 1 && !G.isDrop(x)); return !h || s.length <= 1 || s.length + (h.penalties || 0) === h.strokes; });
  // Garmin logs no putts, so only rounds with Arccos shots (its own, or merged) must add up.
  const arc = R.filter(r => r.shots && (r.source === 'arccos' || r.also?.includes('arccos')));
  check("mixed: an Arccos hole's shots (more than a tee shot) plus penalties add up to its strokes", arc.length >= 2 && arc.every(tells), arc.filter(r => !tells(r)).map(r => r.id).join());
  check('mixed: every round fits its course', R.every(r => g.courses[r.course] && r.holes.length <= g.courses[r.course].holes.length && [9, 18].includes(r.holes.length)));
  check('mixed: a partial round has a null hole', R.filter(r => r.partial).every(r => r.holes.includes(null)) && R.some(r => r.partial));
  check('mixed: the home course follows Garmin rounds, not the Arccos-heavy one', g.player.homeCourse === 'test', g.player.homeCourse);
  const merged1 = merged[0];
  check("mixed: a merged round keeps Garmin's club names", JSON.stringify(merged1?.clubs) === '{"Driver":18}' && !(merged1?.shots || []).some(s => s.club && !['Driver', 'Putter'].includes(s.club)), JSON.stringify(merged1?.clubs));
  const H = g.handicap.history, est = H.filter(p => p.estimated), gar = H.filter(p => !p.estimated);
  const garDates = new Set(gar.map(p => p.date)), before = est.filter(p => p.date < gar[0].date);
  check("mixed: estimated index points (Arccos) before Garmin's first and in the Arccos-only stretch after it, never on a Garmin point's date, oldest first, no cliff at the handover",
    before.length > 0 && est.some(p => p.date > gar.at(-1).date || gar.some((q, i) => i && gar[i - 1].date < p.date && p.date < q.date)) &&
      est.every(p => !garDates.has(p.date)) && Math.abs(before.at(-1).index - gar[0].index) <= 5 && H.every((p, i) => !i || H[i - 1].date <= p.date),
    `${before.at(-1)?.index} -> ${gar[0]?.index}; after: ${est.filter(p => p.date > gar[0].date).map(p => p.date).join()}`);
  const HM = [{ date: '2023-08-01', index: 14.5, estimated: true }, { date: '2023-09-01', index: 9.9, estimated: true }, { date: '2024-06-05', index: 14.2 }, { date: '2024-06-09', index: 13.9 }];
  check('milestones: estimated points are never judged ("first time under 14" on Garmin\'s own, not "under 10")',
    JSON.stringify(G.handicapMilestone(HM, 2)) === JSON.stringify({ i: 3, text: 'first time under 14' }) && G.handicapMilestone(HM.slice(0, 2)) === null,
    JSON.stringify(G.handicapMilestone(HM, 2)));
  const plainRaw = path.join(CACHE, 'plain-raw'), plainF = path.join(CACHE, 'plain.json');
  fs.cpSync(raw, plainRaw, { recursive: true, filter: s => !s.includes(`${path.sep}arccos`) });
  execFileSync('python3', ['-I', '-c', MAP_PY, path.join(HERE, '..'), plainF], { stdio: 'ignore', env: { ...process.env, GOLF_RAW_CACHE: plainRaw, GOLF_CACHE: CACHE } });
  const P0 = JSON.parse(fs.readFileSync(plainF, 'utf8')).handicap;
  check('mixed: the current handicap block (index, previous, Garmin points) is the same as without Arccos', g.handicap.index === P0.index && g.handicap.previous === P0.previous && JSON.stringify(gar) === JSON.stringify(P0.history));
  const { roundKey } = await import('../course-renderer/key.mjs');
  const arc1 = R.find(r => r.source === 'arccos'), c = g.courses[arc1.course];
  const bump = { ...g, courses: { ...g.courses, [arc1.course]: { ...c, holes: c.holes.map((h, i) => i ? h : { ...h, par: h.par + 1 }) } } };
  check("round key: a course's pars are inputs", roundKey(g, arc1, 'c') !== roundKey(bump, arc1, 'c'));
  // firstPuttFt (2026-12-15) feeds the page only: the key ignores it, so adding it re-renders nothing
  const withFt = R.find(r => r.holes.some(h => h && typeof h.firstPuttFt === 'number'));
  const noFt = withFt && { ...withFt, holes: withFt.holes.map(h => { if (!h) return h; const { firstPuttFt, ...rest } = h; return rest; }) };
  check('round key: a hole\'s firstPuttFt is not an input (the key is the same without it)',
    !!withFt && roundKey(g, withFt, 'c') === roundKey(g, noFt, 'c'), withFt ? '' : 'no round with firstPuttFt in the mixed fixture');
  check('mixed: the Arccos-only year 2023 is a year of the page', G.years(g).map(String).includes('2023') && G.year(g, G.years(g).find(y => String(y) === '2023')).rounds.length === 13, G.years(g).join());
}

// The putting tile's form (2026-12-16): the scatter when measured first putts are at least a quarter
// of the year's putted holes, else the 1 / 2 / 3+ shares of every putted hole; chip-ins and holes with
// no putts logged are counted apart, never in the shares.
{
  const hole = (putts, ft) => ({ strokes: 4, ...(putts == null ? {} : { putts }), ...(ft == null ? {} : { firstPuttFt: ft }) });
  const rd = (id, holes) => ({ id, source: 'garmin', holes });
  const measured = rd('a', Array.from({ length: 18 }, (_, i) => hole(1 + (i % 3), 5 + i)));
  const counted = k => Array.from({ length: k }, (_, n) => rd(`g${n}`, [hole(1), hole(2), hole(2), hole(3), hole(4), hole(0), hole(null), null, ...Array(10).fill(hole(2))]));
  const P = G.puttsByDistance;
  const even = P([measured, ...counted(3)]), few = P([measured, ...counted(4)]), none = P([rd('z', [hole(null), hole(null)])]);
  check('putting: a year with measured first putts for a quarter of its putted holes shows the scatter', even.form === 'distance', `${even.first.length} of ${even.counts.holes}`);
  check('putting: under a quarter, the 1 / 2 / 3+ shares', few.form === 'shares', `${few.first.length} of ${few.counts.holes}`);
  check('putting: shares leave out chip-ins and holes with no putts logged (4+ putts are 3+)',
    few.counts.holes === 18 + 4 * 15 && few.counts.chipIns === 4 && few.counts.none === 4 && few.counts.n.join() === [6 + 4, 6 + 4 * 12, 6 + 4 * 2].join(), JSON.stringify(few.counts));
  check('putting: a year with no putts logged has no form', none.form === null && none.counts.holes === 0, JSON.stringify(none.counts));
  // the exact boundary: 18 measured of 72 putted holes is a quarter (scatter); 18 of 73 is under (shares)
  const at = P([measured, ...Array.from({ length: 3 }, (_, n) => rd(`q${n}`, Array.from({ length: 18 }, () => hole(2))))]);
  const under = P([measured, ...Array.from({ length: 3 }, (_, n) => rd(`q${n}`, Array.from({ length: 18 }, () => hole(2)))), rd('q3', [hole(2)])]);
  check('putting: exactly a quarter measured is the scatter, one hole more is the shares', at.counts.holes === 72 && at.form === 'distance' && under.counts.holes === 73 && under.form === 'shares', `${at.counts.holes} ${at.form}, ${under.counts.holes} ${under.form}`);
  // whole-number shares add up to 100 (rounding each alone gives 99 for 1/1/1, 101 for 1/1/2... and 99 for 2026's 31/156/29)
  const W = G.wholeShares, sums = [[1, 1, 1], [31, 156, 29], [100, 387, 107], [1, 1, 2], [0, 5, 0], [1, 0, 0]].map(n => [n, W(n)]);
  check('putting: the shares are whole numbers that add up to 100, each within 1 of its exact value', sums.every(([n, p]) => p.reduce((a, b) => a + b, 0) === 100 && p.every((v, i) => Math.abs(v - n[i] * 100 / n.reduce((a, b) => a + b, 0)) < 1)) && W([0, 0, 0]).join() === '0,0,0', sums.map(([n, p]) => `${n.join('/')}→${p.join('/')}`).join(' '));
  check('putting: a year\'s counts carry its shares', few.counts.pct.reduce((a, b) => a + b, 0) === 100, few.counts.pct.join('/'));
}

if (bad) { console.log(`${bad} failed`); process.exit(1); }
console.log('all data invariant checks pass');
