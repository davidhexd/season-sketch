#!/usr/bin/env node
// The course-renderer's keys (course-renderer/key.mjs): the round key moves with exactly the declared
// golf.json inputs (course-renderer/inputs.mjs) and the declared course files of that round's
// course, and the data's key order doesn't matter; the hole key with the render options and the
// Chrome settings (chrome.mjs); the card key with the Chrome settings. The old bake keys are
// accepted only while the output code and the Chrome settings are the migrated ones. No Chrome,
// no network.
//
//   node engine/test/course-renderer-key-check.mjs
import path from 'node:path';
import * as G from '../lib/golfdata.mjs';
import { roundKey, legacyRoundKey, pastState, upgradeManifest, holeKeyState, holeKey, cardKey, courseInputs, localHash, legacyActive, MIGRATED_CODE, LEGACY_TOOL, RENDER_ENV } from '../course-renderer/key.mjs';
import { holeOptions } from '../course-renderer/prepare.mjs';
import { DECLARED, renderInput, canonical } from '../course-renderer/inputs.mjs';
import { splitModules, diff, stripComments, pickCodeHash, unsafeStripped } from '../course-renderer/deps.mjs';
import * as esbuild from 'esbuild';

let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };
const g = G.load(path.join(G.HERE, 'fixture/golf.json'));
const r = g.rounds.find(x => x.shots?.length && x.holes.every(Boolean)), C = 'code00000000';
const clone = o => JSON.parse(JSON.stringify(o));
const k0 = roundKey(g, r, C);

// Undeclared fields: on the root, the player, the course, a course hole, the round, a hole, a shot.
const undeclared = [
  ['root.notes', x => { x.notes = [{ date: '2026-01-01', text: 'x' }]; }],
  ['root.handicap', x => { x.handicap = { index: 1 }; }],
  ['player.name', x => { x.player.name = 'Someone Else'; }],
  ['course.tees', x => { x.courses[r.course].tees = ['blue']; }],
  ['courseHole.yards', x => { x.courses[r.course].holes[0].yards = 999; }],
  ['round.clubs', x => { x.rounds.find(y => y.id === r.id).clubs = ['Driver']; }],
  ['round.distanceKm', x => { x.rounds.find(y => y.id === r.id).distanceKm = 99; }],
  ['hole.firstPuttFt', x => { x.rounds.find(y => y.id === r.id).holes[0].firstPuttFt = 12; }],
  ['another round', x => { x.rounds.find(y => y.id !== r.id).holes[0].strokes += 1; }],
];
for (const [name, edit] of undeclared) { const x = clone(g); edit(x); check(`undeclared ${name}: same key`, roundKey(x, x.rounds.find(y => y.id === r.id), C) === k0); }

// Declared fields: each one changes the key.
const declared = [
  ['player.hand', x => { x.player.hand = x.player.hand === 'left' ? 'right' : 'left'; }],
  ['featured.best', x => { x.featured = { ...(x.featured || {}), best: 1 }; }],
  ['course.location', x => { x.courses[r.course].location = [x.courses[r.course].location[0] + .001, x.courses[r.course].location[1]]; }],
  ['course.short', x => { x.courses[r.course].short = 'Elsewhere'; }],
  ['courseHole.par', x => { x.courses[r.course].holes[0].par += 1; }],
  ['courseHole.handicap', x => { x.courses[r.course].holes[0].handicap = 99; }],
  ['round.start', x => { const y = x.rounds.find(z => z.id === r.id); y.start = y.start.replace(/T(\d\d)/, (m, h) => `T${String((+h + 1) % 24).padStart(2, '0')}`); }],
  ['hole.strokes', x => { x.rounds.find(y => y.id === r.id).holes[0].strokes += 1; }],
  ['hole.putts', x => { const h = x.rounds.find(y => y.id === r.id).holes[0]; h.putts = (h.putts ?? 2) + 1; }],
  ['shot.to', x => { const s = x.rounds.find(y => y.id === r.id).shots[0]; s.to = [s.to[0] + .0001, s.to[1]]; }],
];
for (const [name, edit] of declared) { const x = clone(g); edit(x); check(`declared ${name}: key changes`, roundKey(x, x.rounds.find(y => y.id === r.id), C) !== k0); }
check('every DECLARED kind is exercised', ['player', 'featured', 'course', 'courseHole', 'round', 'hole', 'shot'].every(k => declared.some(([n]) => n.startsWith(`${k}.`))));
check('the code hash is part of the key', roundKey(g, r, 'other0000000') !== k0);

// Key order in the data doesn't matter; the projection holds nothing undeclared.
const rev = o => (Array.isArray(o) ? o.map(rev) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).reverse().map(([k, v]) => [k, rev(v)])) : o);
const gr = rev(clone(g));
check('reordered keys: same key', roundKey(gr, gr.rounds.find(y => y.id === r.id), C) === k0);
const P = renderInput(g, r), keysOf = (o, kind) => Object.keys(o || {}).every(k => DECLARED[kind].includes(k));
check('the projection holds only declared fields', keysOf(P, 'root') && keysOf(P.player, 'player') && keysOf(P.courses[r.course], 'course') && keysOf(P.rounds[0], 'round')
  && P.rounds[0].holes.every(h => !h || keysOf(h, 'hole')) && P.rounds[0].shots.every(s => keysOf(s, 'shot')) && P.courses[r.course].holes.every(h => keysOf(h, 'courseHole')));
check('canonical JSON sorts keys', canonical({ b: 1, a: [{ d: 1, c: 2 }] }) === '{"a":[{"c":2,"d":1}],"b":1}');

// The old bake keys: accepted only with the migrated code, and rewritten.
const old = { round: r.id, holes: {}, past: true, src: legacyRoundKey(g, r) };
check('bake-key manifest: legacy with the migrated code', pastState(old, g, r, MIGRATED_CODE) === 'legacy');
check('bake-key manifest: to render with any other code', pastState(old, g, r, 'other0000000') === null);
check('bake-key manifest: upgraded to the new key', pastState(upgradeManifest(old, roundKey(g, r, MIGRATED_CODE)), g, r, MIGRATED_CODE) === 'done');
const n = 4, Hd = { a: 1, scene: { hole: n } }, crypto = await import('node:crypto');
const legacyText = crypto.createHash('sha1').update(JSON.stringify(Hd) + LEGACY_TOOL + ' past').digest('hex').slice(0, 8);
const pastOpts = holeOptions(n, { past: true, clipBudgetS: Infinity }), past = { past: true, clip: false };
check('bake-key hole folder: legacy with the migrated code and rc.9\'s options', holeKeyState(legacyText, Hd, MIGRATED_CODE, pastOpts, past) === 'legacy');
check('bake-key hole folder: not with other code', holeKeyState(legacyText, Hd, 'other0000000', pastOpts, past) === null);
check('bake-key hole folder: not with other options (a past round with stills)', holeKeyState(legacyText, Hd, MIGRATED_CODE, holeOptions(n, { past: true, stills: true, clipBudgetS: Infinity }), past) === null);
check('new hole key: current', holeKeyState(holeKey(Hd, C, pastOpts), Hd, C, pastOpts, past) === 'current');

// Review 1: the hole key covers the render options (not just past/clip), but not the clip's time
// budget or the debug views.
const feat = holeOptions(n, { past: false, wantClip: true, clipBudgetS: Infinity });
check('hole key: flipping stills changes it', holeKey(Hd, C, feat) !== holeKey(Hd, C, holeOptions(n, { past: false, stills: false, wantClip: true, clipBudgetS: Infinity })));
check('hole key: the clip changes it', holeKey(Hd, C, feat) !== holeKey(Hd, C, holeOptions(n, { past: false, wantClip: false, clipBudgetS: Infinity })));
check('hole key: the clip\'s time budget and debug views don\'t', holeKey(Hd, C, feat) === holeKey(Hd, C, holeOptions(n, { past: false, wantClip: true, clipBudgetS: 61, debugViews: ['green'] })));
// Review 2: the Chrome settings are in the hole, card and round keys; the old keys need rc.9's.
const env2 = { ...RENDER_ENV, chrome: RENDER_ENV.chrome.map(f => f.replace('srgb', 'display-p3')) }, card2 = { ...RENDER_ENV, card: { ...RENDER_ENV.card, deviceScaleFactor: 2 } };
check('Chrome flags change the hole key', holeKey(Hd, C, feat) !== holeKey(Hd, C, feat, env2));
check('card capture changes the card key', cardKey('<html>') !== cardKey('<html>', card2));
check('Chrome flags change the round key', roundKey(g, r, C) !== roundKey(g, r, C, undefined, env2));
check('the old keys need rc.9\'s Chrome settings', legacyActive(MIGRATED_CODE) && !legacyActive(MIGRATED_CODE, env2) && !legacyActive(MIGRATED_CODE, card2));
// Review 3: the course files of the round's course are in the round key, and only those.
const files = courseInputs(g, r), names = Object.keys(files);
check('course inputs: the map, the course-level files and the best/worst holes\' elevation and imagery', names.some(f => f.endsWith('-osm.json')) && names.includes('species-prior.json') && names.some(f => /^h\d.*-dem\.json$/.test(f)) && names.some(f => /^naip-h.*-rgb\.png$/.test(f)), names.join(' '));
check('course inputs: hashed (sha256) where present', Object.values(files).some(h => /^[0-9a-f]{64}$/.test(h || '')));
const edited = name => (slug, f) => (slug === r.course && f === name ? 'f'.repeat(64) : localHash(slug, f));
// Rounds on other mapped courses: the fixture's, plus the Pebble Beach sample's (its seed is committed).
const pb = G.load(path.join(G.HERE, 'fixture/pebble-beach.json')), gAll = { ...g, courses: { ...g.courses, ...pb.courses }, rounds: [...g.rounds, ...pb.rounds] };
const others = gAll.rounds.filter(x => x.course !== r.course && G.courseGeo(x.course));
for (const name of [names.find(f => f.endsWith('-osm.json')), names.find(f => f.endsWith('-dem.json')), 'species-prior.json']) {
  check(`an edited ${name} re-renders the round`, roundKey(g, r, C, courseInputs(g, r, edited(name))) !== k0);
}
const sameCourse = g.rounds.filter(x => x.course === r.course && x !== r), osmName = names.find(f => f.endsWith('-osm.json'));
check('an edited course map re-renders every round on that course', sameCourse.length > 0 && sameCourse.every(x => roundKey(g, x, C, courseInputs(g, x, edited(osmName))) !== roundKey(g, x, C)));
check('and no round on another course', others.length > 0 && others.every(x => roundKey(gAll, x, C, courseInputs(gAll, x, edited(osmName))) === roundKey(gAll, x, C)), `${others.length} rounds elsewhere`);
const missing = (slug, f) => (f.endsWith('-water.json') ? null : localHash(slug, f));
check('a course file fetched later (water) changes the key', roundKey(g, r, C, courseInputs(g, r, missing)) !== k0);

// deps.mjs: modules split at esbuild's markers; a diff names the module.
const parts = splitModules('import x from "three";\n\n// lib/a.mjs\nvar a = 1;\n\n// src/b.js\nvar b = 2;\n');
check('deps: split at module markers', Object.keys(parts).join() === '(imports),lib/a.mjs,src/b.js' && parts['lib/a.mjs'].trim() === 'var a = 1;');
const d = diff({ esbuild: '1', entries: { e: { modules: { 'src/b.js': 'x' }, packages: { three: '1' } } }, assets: {} },
  { esbuild: '1', entries: { e: { modules: { 'src/b.js': 'y' }, packages: { three: '2' } } }, assets: {} });
check('deps: the diff names the changed module and package', d.length === 2 && d.some(l => l.includes('module src/b.js')) && d.some(l => l.includes('package three')), d.join('; '));

// normHash: whole-line comments (JS, or GLSL inside a template) don't count; code and trailing comments do.
const code = 'const o = {\n  // a note\n  a: 1\n};\nconst f = `\n  // shader note\n  float x = 1.;\n`;\nvar u = "http://x"; // tail\n';
check('deps: stripComments drops whole-line comments only', stripComments(code) === 'const o = {\n  a: 1\n};\nconst f = `\n  float x = 1.;\n`;\nvar u = "http://x"; // tail\n', JSON.stringify(stripComments(code)));
check('deps: a reworded comment line leaves the stripped code as it was', stripComments(code.replace('a note', 'another note')) === stripComments(code));
check('deps: a code change shows in the stripped code', stripComments(code.replace('a: 1', 'a: 2')) !== stripComments(code));
check('deps: codeHash stays while normHash is the same', pickCodeHash({ codeHash: 'old', normHash: 'n1' }, 'n1', 'fresh') === 'old');
check('deps: a new normHash takes the fresh codeHash', pickCodeHash({ codeHash: 'old', normHash: 'n1' }, 'n2', 'fresh') === 'fresh');
check('deps: no committed normHash (or deps.json) takes the fresh codeHash', pickCodeHash({ codeHash: 'old' }, 'n1', 'fresh') === 'fresh' && pickCodeHash(null, 'n1', 'fresh') === 'fresh');
check('deps: an unproven stripped line always takes the fresh codeHash', pickCodeHash({ codeHash: 'old', normHash: 'n1' }, 'n1', 'fresh', 1) === 'fresh');

// unsafeStripped: which `//` lines are proven a JS comment or a GLSL comment line.
const SHADER = 'const F = `\n  uniform vec3 color;\n  // a soft, uneven edge\n  void main() { gl_FragColor = vec4(color, 1.); }\n`;\n';
const unsafe = async src => (await unsafeStripped(esbuild, src)).map(u => u.line);
check('deps guard: a JS comment and a GLSL comment line are safe', (await unsafe(SHADER + 'const o = {\n  // why a is 1\n  a: 1\n};\n// a statement comment\nexport { F, o };\n')).length === 0);
check('deps guard: a JS template line is unsafe even when a shader comment contains its text', (await unsafe(SHADER + 'const T = `x\n// a\ny`;\nexport { F, T };\n')).join() === '// a');
check('deps guard: a template line with ${} is unsafe', (await unsafe('const host = "h";\nconst U = `<script src="\n//${host}/a.js\n">`;\nexport { U };\n')).join() === '//${host}/a.js');
check('deps guard: a URL line in an HTML template is unsafe', (await unsafe('const H = `<link href="\n//cdn.example.com/x.css\n">`;\nexport { H };\n')).join() === '//cdn.example.com/x.css');
check('deps guard: a GLSL comment line holding ${} is unsafe', (await unsafe('const N = 3;\nconst G = `\n  uniform float k;\n  // ${N} taps\n  void main() {}\n`;\nexport { G };\n')).join() === '// ${N} taps');

process.exit(failed ? 1 : 0);
