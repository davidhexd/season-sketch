#!/usr/bin/env node
// Partial and shot-less rounds (2026-12-14): the mapper's rules (the Garmin mapper, through
// python3) and the page's guards (lib/golfdata.mjs, lib/charts.mjs, lib/linkpreview.mjs) on
// synthetic rounds. No browser, no network. Exit 1 on any failure.
//
//   node engine/test/partial-rounds-check.mjs
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import * as G from '../lib/golfdata.mjs';
import * as C from '../lib/charts.mjs';
import * as LP from '../lib/linkpreview.mjs';

let bad = 0;
const check = (what, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${info ? `  (${info})` : ''}`); if (!ok) bad++; };

// ---------- 1. the mapper ----------
const py = String.raw`
import json, sys
sys.path.insert(0, sys.argv[1])
import mapper as m
PARS = "434543445435344535"
def card(scored, start="2026-11-18T19:47:21.000Z", end="2026-11-19T00:30:00.000Z", fstart="2026-11-18T11:47:21-08:00", fend="2026-11-18T16:30:00-08:00", hcp=None, tee_hcp=None):
    sc = {"id": 1, "startTime": start, "endTime": end, "formattedStartTime": fstart, "formattedEndTime": fend, "teeBox": "White",
          "holes": [{"number": n, "strokes": 5, "putts": 2} for n in scored]}
    if hcp: sc["courseHandicapStr"] = hcp
    cs = {"name": "Sample Links", "holePars": PARS, "lat": 37712345, "lon": -122456789, "courseGlobalId": 9001,
          "tees": [{"name": "White", "holeHandicaps": tee_hcp}] if tee_hcp else []}
    return {"roundType": "ALL"}, {"scorecardDetails": [{"scorecard": sc}], "courseSnapshots": [cs]}
NOW = 1.9e9
out = {}
def run(key, *a, **k):
    s, d = card(*a, **k)
    try:
        r, c, _ = m.map_round(1, s, d, {}, NOW, {}, {18: 4.6, 9: 2.2})
        out[key] = {"r": r, "c": c}
    except m.Skip as e:
        out[key] = {"skip": str(e)}
run("full", range(1, 19))
run("partial", [n for n in range(1, 19) if n not in (3, 10)])
run("front9", range(1, 11))
run("thru15", range(1, 16))
run("front9_4back", list(range(1, 10)) + [10, 12, 14, 16])
run("few", range(1, 6))
run("none", [])
run("resaved", range(1, 19), end="2026-12-09T21:13:52.000Z", fend="2026-12-09T13:13:52-08:00")
run("hcp", range(1, 19), hcp="031305110117091507041406120218101608", tee_hcp="051101150903170713061202161004180814")
# No settle wait (2026-12-21): a round that ended 10 minutes ago maps at once; one in progress never does.
s, d = card(range(1, 19), start="2026-12-14T18:30:00.000Z", end="2026-12-14T22:50:00.000Z", fstart="2026-12-14T10:30:00-08:00", fend="2026-12-14T14:50:00-08:00")
try:
    m.map_round(1, s, d, {}, m.utc_epoch("2026-12-14T23:00:00Z"), {}, {18: 4.6}); out["fresh"] = "mapped"
except m.Skip as e:
    out["fresh"] = str(e)
s, d = card(range(1, 19), start="2026-12-14T19:00:00.000Z", end="2026-12-15T05:00:00.000Z", fstart="2026-12-14T11:00:00-08:00", fend="2026-12-14T21:00:00-08:00")
try:
    r, _, _ = m.map_round(1, s, d, {}, m.utc_epoch("2026-12-14T23:00:00Z"), {}, {18: 4.6}); out["fresh_resaved"] = r["end"]
except m.Skip as e:
    out["fresh_resaved"] = str(e)
s, d = card(range(1, 19), start="2026-12-14T18:30:00.000Z", end="2026-12-14T22:50:00.000Z", fstart="2026-12-14T10:30:00-08:00", fend="2026-12-14T14:50:00-08:00")
d["scorecardDetails"][0]["scorecard"]["inProgress"] = True
try:
    m.map_round(1, s, d, {}, m.utc_epoch("2026-12-14T23:00:00Z"), {}, {18: 4.6}); out["live"] = "mapped"
except m.Skip as e:
    out["live"] = str(e)
# The featured round: the newest whose best or worst hole has shots.
course = {"holes": [{"par": int(c), "handicap": i + 1} for i, c in enumerate(PARS)]}
rnd = {"holes": [{"strokes": int(c)} for c in PARS], "shots": []}
rnd["holes"][2]["strokes"] += 3   # No. 3 is the worst
out["feat_none"] = m.shown_holes_have_shots(rnd, course)
rnd["shots"] = [{"hole": 7}]
out["feat_other"] = m.shown_holes_have_shots(rnd, course)
rnd["shots"] = [{"hole": 3}]
out["feat_worst"] = m.shown_holes_have_shots(rnd, course)
print(json.dumps(out))
`;
const M = JSON.parse(execFileSync('python3', ['-I', '-c', py, path.resolve(G.HERE, '../season_sketch/providers/garmin')], { encoding: 'utf8' }));
check('a complete round: 18 holes, not partial', M.full.r?.holes.length === 18 && !M.full.r.partial);
check('16 of 18 scored: partial, null on 3 and 10, 18 entries', M.partial.r?.partial === true && M.partial.r.holes.length === 18 && M.partial.r.holes[2] === null && M.partial.r.holes[9] === null && M.partial.r.holes.filter(Boolean).length === 16);
check('a partial round is no handicap history point', M.partial.r && !('_index' in M.partial.r));
check('front nine and only No. 10: still a 9-hole round', M.front9.r?.holes.length === 9 && !M.front9.r.partial);
check('front nine and 4 of the back: a 9-hole round', M.front9_4back.r?.holes.length === 9 && !M.front9_4back.r.partial);
check('holes 1-15 (watch died on 16): a partial 18, 16-18 null', M.thru15.r?.partial === true && M.thru15.r.holes.length === 18 && M.thru15.r.holes.slice(15).every(h => h === null) && M.thru15.r.holes[14] !== null);
check('5 of 18 scored: dropped', M.few.skip === 'incomplete', JSON.stringify(M.few.skip));
check('none scored: dropped', M.none.skip === 'incomplete');
check('a re-saved round ends at start + its typical length', M.resaved.r?.end === '2026-11-18T16:23:21-08:00', M.resaved.r?.end);
check('a normal round keeps its own end', M.full.r?.end === '2026-11-18T16:30:00-08:00', M.full.r?.end);
check("the scorecard's stroke index wins over a same-named tee's", M.hcp.c?.holes[0].handicap === 3);
check('a round that ended 10 minutes ago is mapped at once (no settle wait)', M.fresh === 'mapped', M.fresh);
check('a re-saved round started today is mapped, ending at its derived end', M.fresh_resaved === '2026-12-14T15:36:00-08:00', M.fresh_resaved);
check('a round in progress is never mapped', M.live === 'in_progress', M.live);
check('featured: a round without shots is not chosen', M.feat_none === false);
check('featured: shots only on another hole are not enough', M.feat_other === false);
check('featured: shots on the worst hole are', M.feat_worst === true);

// ---------- 2. the page's guards ----------
const holes = (strokes, nulls = []) => strokes.map((s, i) => (nulls.includes(i + 1) ? null : { strokes: s, putts: 2 }));
const P = [4, 3, 4, 5, 4, 3, 4, 4, 5, 4, 3, 5, 3, 4, 4, 5, 3, 5];
const g = {
  schema: 2, player: { name: 'Sam Sample', hand: 'right', homeCourse: 'x' }, handicap: { index: 18.7, history: [] }, lastRound: '2026-11-18T16:34:33-08:00',
  courses: { x: { name: 'Course X', short: 'X', location: [37.71, -122.46], holes: P.map((par, i) => ({ par, handicap: i + 1 })) } },
  rounds: [
    { id: '2026-10-01-x', course: 'x', source: 'garmin', start: '2026-10-01T09:00:00-07:00', holes: holes(P.map(p => p + 1)) },
    { id: '2026-11-18-x', course: 'x', source: 'garmin', start: '2026-11-18T11:55:00-08:00', partial: true, holes: holes([5, 6, 7, 5, 4, 5, 6, 5, 6, 4, 3, 5, 3, 5, 7, 6, 4, 5], [3, 10]) },
  ],
};
const r = g.rounds[1];
check('total counts scored holes', G.total(r) === 91 - 7 - 4, String(G.total(r)));
check('par counts scored holes', G.parScored(g, r) === 72 - 4 - 4, String(G.parScored(g, r)));
check('"thru 16"', G.thru(r) === ' thru 16');
check('a partial round is not counted toward bests', !G.counted(r) && G.counted(g.rounds[0]));
const y = G.year(g, 2026);
check('year: the partial round is a round, not a full one', y.rounds.length === 2 && y.full.length === 1 && y.partial.length === 1 && y.best === g.rounds[0]);
const bw = G.bestWorst(g, r);
check('best and worst never pick an unscored hole', bw && bw.best !== 3 && bw.worst !== 3 && bw.best !== 10 && bw.worst !== 10, JSON.stringify(bw));
check('an override naming an unscored hole is ignored', G.bestWorst({ ...g, featured: { round: r.id, worst: 3 } }, r).worst !== 3);
const shots = { ...g.rounds[0], shots: [{ hole: 2, type: 'tee', from: [37.71, -122.46], to: [37.711, -122.46] }] };
g.courses.x.holes.forEach(h => delete h.handicap);   // no stroke index: the shots tie-break decides
check('tie-break: a hole with shots first (every hole +1)', G.bestWorst(g, shots).best === 2, JSON.stringify(G.bestWorst(g, shots)));
check('holeStory is null for an unscored hole', G.holeStory(g, r, 3) === null);
const sc = C.scorecard(g, r, 'Sam');
check('scorecard: blank cells, the total and thru', sc.total === 80 && sc.thru === 16 && !sc.isBest && (sc.wide.match(/class="s blank"/g) || []).length === 2);
check('the stats line says thru', /Nov 18: 80 thru 16 \(\+16\)/.test(LP.statsLine({ ...g, featured: { round: r.id } })), LP.statsLine(g));
// The page opens on an older round with shots (featured), but the year and "Latest round" stay the latest.
const gf = { ...g, rounds: [{ ...g.rounds[0], id: '2025-10-01-x', start: '2025-10-01T09:00:00-07:00', end: '2025-10-01T13:30:00-07:00' }, g.rounds[1]], featured: { round: '2025-10-01-x' } };
check('featured round: the one golf.json names', G.featuredRound(gf).id === '2025-10-01-x' && G.roundEnd(G.featuredRound(gf)) === '2025-10-01T13:30:00-07:00');
check('the year follows the latest round, not the featured', G.currentYear(gf) === 2026 && G.latestRound(gf) === g.rounds[1]);
check('the stats line names the pictured (featured) round by its date', /Oct 1: 90 \(\+18\)/.test(LP.statsLine(gf)), LP.statsLine(gf));
const svg = C.roundsChart(g, y, 342, 124);
check('Every round: the partial round in the lane, not on the scale', /unfinished/.test(svg) && (svg.match(/class="dot nine"/g) || []).length === 1);

if (bad) { console.log(`${bad} failed`); process.exit(1); }
console.log('all partial round checks pass');
