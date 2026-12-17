#!/usr/bin/env node
// The featured render when the water servers hang: it gives up on the water fetch within its budget
// and still renders the hole in 3D (with the course map's water and what the imagery shows), well
// before its deadline, instead of ending as 2D sketches. Writes nothing for the course's water.
//
//   node engine/test/water-deadline-check.mjs      (headless Chrome; about two minutes)
//
// Then a past round (--past) with the same hanging servers: a failed water fetch counts a try in
// its manifest (tried/tries, so render-past.mjs stops after PAST_TRIES), keeping what was rendered;
// with too little of the budget left it waits without counting one.
//
// The demo course seed (Harding Park) without its water file, a local server that accepts
// requests and never answers (GOLF_OVERPASS_URL, GOLF_NHD_URL), and GOLF_RENDER_DEADLINE=270, so the
// water budget is about 30 s (render.mjs keeps 240 s for the holes). Exit 1 on any failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';

const HERE = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'water-deadline-'));
const seed = path.join(tmp, 'seed', 'harding-park'), src = path.join(HERE, 'course', 'harding-park');
fs.mkdirSync(seed, { recursive: true });
for (const f of fs.readdirSync(src)) if (!f.endsWith('-water.json')) fs.symlinkSync(path.join(src, f), path.join(seed, f));
const held = [];
const server = http.createServer((req, res) => held.push(res)).listen(0, '127.0.0.1');   // never answers
await new Promise(ok => server.once('listening', ok));
const stub = `http://127.0.0.1:${server.address().port}`;
const env = { ...process.env, GOLF_CACHE: path.join(tmp, 'cache'), GOLF_COURSE_SEED: path.join(tmp, 'seed'), GOLF_OVERPASS_URL: `${stub}/api/interpreter`, GOLF_NHD_URL: `${stub}/nhd/MapServer` };
const render = (args, deadline) => new Promise(ok => {
  const child = spawn(process.execPath, [path.join(HERE, 'course-renderer/render.mjs'), '--in', path.join(HERE, 'fixture/golf.json'), '--out', path.join(tmp, 'holes'), ...args],
    { env: { ...env, GOLF_RENDER_DEADLINE: String(deadline) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  child.on('exit', code => ok({ code, out }));
});
const DEADLINE = 270, t0 = Date.now();
const { code, out } = await render(['--holes', '18'], DEADLINE);
const s = (Date.now() - t0) / 1000;
let manifest = null; try { manifest = JSON.parse(fs.readFileSync(path.join(tmp, 'holes', 'manifest-2026-12-07-harding-park.json'), 'utf8')); } catch {}
const water = fs.existsSync(path.join(tmp, 'cache', 'courses', 'harding-park', 'harding-park-water.json'));
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `: ${extra}` : ''}`); };
check('the render exits 0', code === 0, `exit ${code}`);
check('the water fetch gave up with a warning', /water fetch failed/.test(out));
check('No. 18 rendered in 3D', !!manifest?.holes?.h18, JSON.stringify(Object.keys(manifest?.holes || {})));
check(`done well before the ${DEADLINE} s deadline`, s < DEADLINE - 60, `${s.toFixed(0)} s`);
check('no water file cached', !water);
// a past round: tries counted, the featured render's holes kept
const mf = path.join(tmp, 'holes', 'manifest-2026-12-07-harding-park.json'), readM = () => { try { return JSON.parse(fs.readFileSync(mf, 'utf8')); } catch { return null; } };
const p1 = await render(['--round', '2026-12-07-harding-park', '--past'], 125), m1 = readM();
check('past: a failed water fetch exits 1 and counts try 1', p1.code === 1 && m1?.tries === 1 && m1?.tried && !m1?.src, `exit ${p1.code}, ${JSON.stringify({ tried: m1?.tried, tries: m1?.tries })}`);
check('past: what was rendered before is kept', !!m1?.holes?.h18);
const p2 = await render(['--round', '2026-12-07-harding-park', '--past'], 125), m2 = readM();
check('past: the next failure counts try 2', p2.code === 1 && m2?.tries === 2 && m2.tried === m1?.tried, `tries ${m2?.tries}`);
const p3 = await render(['--round', '2026-12-07-harding-park', '--past'], 95), m3 = readM();
check('past: too little time left waits without counting a try', p3.code === 1 && m3?.tries === 2 && /not enough time/.test(p3.out), `exit ${p3.code}, tries ${m3?.tries}`);
for (const r of held) r.destroy();
server.close();
fs.rmSync(tmp, { recursive: true, force: true });
if (fails) { console.error(out.split('\n').slice(-30).join('\n')); console.error(`water-deadline-check: ${fails} failure(s)`); process.exit(1); }
console.log('water-deadline-check: all passed');
