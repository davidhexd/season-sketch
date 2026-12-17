#!/usr/bin/env node
// The course-renderer: render a round's best and worst holes for the page. The page paints each
// hole's ground itself (src/ground.js); this writes the small data it paints from: scene data with
// the course's feature vectors (hole.json), quantized terrain heights (terrain.bin), and per-cell
// maps of the sun's cast shadows and the NAIP land cover (maps.bin), and the callouts laid out for
// the overview. The page shows each hole's pencil sketch and paints its 3D overview itself
// (hole3d.js still()), the featured round's too (since 2026-12-16; before, the featured round had
// AVIF/WebP stills; GOLF_DEBUG still writes them, for checking the drawing). For the link preview,
// the preview hole's og image and flyover clip. Nothing is fetched at page time.
//
//   node engine/course-renderer/render.mjs [--in <golf.json>] [--out <holes dir>] [--round <id> --past] [--holes 4,18]
//   (needs Google Chrome, avifenc, avifdec, cwebp and dwebp)
//
// This file is orchestration: which holes, fetching the course inputs, Chrome, reuse, manifests,
// deadlines. What a render's bytes are is decided by the output code only (prepare.mjs, browser.js,
// outputs.mjs; deps.json), from the round's declared inputs (inputs.mjs). A hole is rendered again
// only when its key changes (key.mjs), so editing this file re-renders nothing.
//
// Inputs, cached per course in course/<slug>/ (fetch-course.mjs): OSM features, trees and
// buildings (ODbL), the USGS 3DEP DEM and USDA NAIP imagery (public domain) per hole.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import * as esbuild from 'esbuild';
import * as G from '../lib/golfdata.mjs';
import { fetchHole, fetchOsm, fetchTrees, fetchWater } from '../fetch-course.mjs';
import { tempDir, removeOnExit, launchChrome, cleanup } from '../lib/tmpdir.mjs';
import { OG_IMAGE, OG_VIDEO } from '../lib/linkpreview.mjs';
import { FACES } from '../lib/handfont.mjs';
import { plan, courseInputs, prepareHole, holeOptions, measurePage, handFaces } from './prepare.mjs';
import { writeHole, writeDebug, hash } from './outputs.mjs';
import { cardHtml } from './card.mjs';
import { CHROME_FLAGS, CARD_SHOT } from './chrome.mjs';
import { renderInput, courseFileRe } from './inputs.mjs';
import { compute as computeDeps, readDeps, diff as depsDiff } from './deps.mjs';
import { addFingerprints } from './fingerprint.mjs';
import { roundKey, holeKey, holeKeyState, upgradeHoleKey, featuredKeyState, cardKey, cardKeyState, writeManifest } from './key.mjs';

// A deadline for the whole render (GOLF_RENDER_DEADLINE seconds, default 600; GOLF_BAKE_DEADLINE
// is still read), so a slow first fetch of a new course can't hold up the page: past it the render
// stops, cleans up and exits 3, and the build goes on with 2D sketches. Chrome and the temp folders
// are cleaned up on that exit and every other (lib/tmpdir.mjs).
let outDir = null;
const DEADLINE = +(process.env.GOLF_RENDER_DEADLINE || process.env.GOLF_BAKE_DEADLINE || 600);
setTimeout(() => {
  console.error(`deadline of ${DEADLINE} s passed`);
  try { for (const d of fs.readdirSync(outDir)) if (d.startsWith('.tmp-')) fs.rmSync(path.join(outDir, d), { recursive: true, force: true }); } catch {}
  process.exit(3);
}, DEADLINE * 1000).unref();
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const HERE = G.HERE, ROOT = G.ROOT, OUT = path.resolve(arg('--out') || path.join(G.CACHE, 'holes'));
outDir = OUT;
const DEBUG = process.env.GOLF_DEBUG || '';
// Page stills: only for a debug run of the featured round (GOLF_DEBUG writes them for checking).
const STILLS = !!DEBUG && !process.argv.includes('--past');
if (DEBUG) fs.mkdirSync(DEBUG, { recursive: true });
const g = G.load(arg('--in') || undefined);

// The output code must be the code deps.json describes, or the keys would lie: recompute it (esbuild
// is here anyway) and refuse to render on a mismatch.
const deps = await computeDeps();
{
  let committed = null; try { committed = readDeps(); } catch {}
  if (committed?.codeHash !== deps.codeHash) {
    console.error(`course-renderer: deps.json is stale (${committed?.codeHash ?? 'missing'}, code is ${deps.codeHash}); rerun node engine/course-renderer/deps.mjs`);
    for (const l of committed ? depsDiff(committed, deps) : []) console.error(`  ${l}`);
    process.exit(2);
  }
}
const CODE = deps.codeHash;

// --round <id> --past (render-past.mjs): a past round's best and worst holes, without stills: the
// scene, heights and maps, and the callouts laid out for the overview (the page paints the 3D
// itself, hole3d.js still()). Their own directories (-p). Plus that round's own link preview
// (2026-12-14: a shared ?round= link shows that round): its preview hole's og image and
// flyover clip (light only), or its score-on-map card when that hole has no shots.
const PAST = process.argv.includes('--past');
const round = arg('--round') ? g.rounds.find(r => r.id === arg('--round')) : G.featuredRound(g);
if (!round) { console.error(`no round ${arg('--round')}`); process.exit(2); }
const P = renderInput(g, round);   // everything the output code is given
// The round key, written to a past round's manifest (render-past.mjs skips a round rendered from the
// same inputs): taken when the manifest is written, after this run's fetches, since it covers the
// course files the round reads.
const SRC = () => roundKey(g, round, CODE);
const course = round.course;
const noRender = why => {
  // No 3D for this round: an empty manifest, and the page draws 2D sketches or the scorecard.
  fs.mkdirSync(OUT, { recursive: true });
  writeManifest(OUT, PAST ? { round: round.id, holes: {}, why, past: true, src: SRC() } : { round: round.id, holes: {}, why });
  console.log(`no 3D holes: ${why}`);
  process.exit(0);
};
// A past round that can't be rendered now (its water fetch failed): the round counts a try, keeping
// whatever was rendered before, and render-past.mjs tries it again next time, at most PAST_TRIES
// times with the same inputs and code (as a failed hole, below).
function pastFailed(why) {
  fs.mkdirSync(OUT, { recursive: true });
  const f = path.join(OUT, `manifest-${round.id}.json`), src = SRC();
  let prev = null; try { prev = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  const m = { round: round.id, holes: prev?.holes || {}, past: true, tried: src, tries: (prev?.tried === src ? prev.tries || 0 : 0) + 1 };
  addFingerprints(OUT, m);
  writeManifest(OUT, m);
  console.error(`${why} (try ${m.tries}; tried again next time)`);
  process.exit(1);
}

// ---------- the course inputs (fetched once per course into the cache, never into the checkout) ----------
// The home course's map, for the nemesis tile's hole layout (one OSM call, cached).
if (g.player.homeCourse !== round.course && g.courses[g.player.homeCourse]?.location && !G.courseGeo(g.player.homeCourse)) {
  try { await fetchOsm(g.player.homeCourse, g.courses[g.player.homeCourse]); } catch (e) { console.error(`home course OSM fetch failed: ${e.message}`); }
}
// The map is wanted even for a round without shots: its holes are drawn as the score on the map,
// and the link preview's image is that card (2026-12-14).
// A map from before the shot-based match (one hole per number) is fetched again, once, centred on
// the round's shots, with every hole way (fetch-course.mjs).
const centreOf = r => { const p = (r.shots || []).map(x => x.from); if (!p.length) return null; const med = a => a.sort((x, y) => x - y)[a.length >> 1]; return [med(p.map(q => q[0])), med(p.map(q => q[1]))]; };
if (!G.courseGeo(course) || (round.shots?.length && !G.courseGeo(course).ways)) { try { await fetchOsm(course, g.courses[course], centreOf(round)); } catch (e) { console.error(`OSM fetch failed: ${e.message}`); } }
const PLAN = plan(P, { past: PAST, holes: arg('--holes') ? arg('--holes').split(',').map(Number) : null });
if (PLAN.none) noRender(PLAN.none);
const { worst, previewN, prefix } = PLAN;
if (PLAN.want3d && (!G.courseFile(course, `${prefix}-trees.json`) || !G.courseFile(course, 'species-prior.json'))) {
  try { await fetchTrees(course, g.courses[course].location); } catch (e) { console.error(`tree fetch failed: ${e.message} (holes render without OSM trees)`); }
}
// Mapped water (OSM water and coastline, USGS NHD), once per course, within a budget that leaves
// the holes their time before the deadline (at most 150 s, 3 tries a request). If it fails, the
// featured round renders with the course map's water and what the imagery shows (water.js) and
// the next build fetches again; a past round fails and counts a try (its round key doesn't see
// the course files, so a render without the water would stick), so render-past.mjs tries it again
// next time, at most PAST_TRIES times.
if (PLAN.want3d && !G.courseFile(course, `${prefix}-water.json`)) {
  const budget = Math.min(150, DEADLINE - process.uptime() - (PAST ? 90 : 240));
  // A past round given too little of the nightly budget just waits for next time (no try counted).
  if (PAST && budget < 10) { console.error(`water fetch: not enough time left (${DEADLINE} s deadline); tried next time`); process.exit(1); }
  try {
    if (budget < 10) throw new Error(`no time left before the ${DEADLINE} s deadline`);
    await fetchWater(course, { deadline: Date.now() + budget * 1000, tries: 3 });
  } catch (e) {
    if (PAST) pastFailed(`water fetch failed: ${e.message}`);
    console.error(`fetch-course: warning: water fetch failed: ${e.message} (holes render with the course map's water only)`);
  }
}
// The output code reads the course cache only through this, and only the declared files (inputs.mjs).
const courseRead = name => {
  if (!courseFileRe.test(name)) throw new Error(`course-renderer: ${name} is not a declared course input (inputs.mjs COURSE_FILES)`);
  return G.courseFile(course, name);
};
const files = {
  has: name => !!courseRead(name),
  buffer: name => fs.readFileSync(courseRead(name)),
  json: name => JSON.parse(fs.readFileSync(courseRead(name), 'utf8')),
};
const C = courseInputs(files, prefix);

// ---------- a tiny static server for the browser half ----------
const bundle = await esbuild.build({ entryPoints: [path.join(HERE, 'course-renderer/browser.js')], bundle: true, format: 'esm', write: false, logLevel: 'error' });
const page = measurePage();
const CROPS = new Map();
let card = '';   // the shot-less preview hole's card (see below)
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/' || u === '/render.html') return res.end(page);
  if (u === '/card.html') { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(card); }
  if (u === '/render.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].contents); }
  const face = FACES.find(f => u === `/font-${f.weight}.ttf`);
  if (face) return res.end(fs.readFileSync(path.join(HERE, face.file)));
  const m = /^\/course\/(naip-h\d+(?:w\d+)?-(?:rgb|cir)\.png)$/.exec(u);   // h5, or h5w123 (a hole keyed by its OSM way)
  if (m) { res.setHeader('content-type', 'image/png'); return res.end(CROPS.get(m[1]) || files.buffer(m[1])); }
  res.statusCode = 404; res.end();
}).listen(0);
const port = server.address().port;

// ---------- headless Chrome over the DevTools protocol ----------
// Started on first use: a run whose holes are all current never starts it.
const sleep = ms => new Promise(r => setTimeout(r, ms));
let chrome = null, ws = null;
const browser = () => chrome ??= (async () => {
  const dport = 9400 + Math.floor(Math.random() * 400);
  launchChrome('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'golf-render-', [...CHROME_FLAGS, `--remote-debugging-port=${dport}`, 'about:blank']);
  let target;
  for (let i = 0; i < 60 && !target; i++) { await sleep(250); try { target = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find(t => t.type === 'page'); } catch {} }
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r, { once: true }));
  let id = 0; const pending = new Map();
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async expr => { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 800)); return r.result.result.value; };
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/render.html` });
  for (let i = 0; i < 100; i++) { await sleep(200); if (await evaluate('document.title') === 'ready') break; }
  return { evaluate, send };
})();
const evaluate = async expr => (await browser()).evaluate(expr);
const send = async (method, params) => (await browser()).send(method, params);

const tmp = tempDir('golf-stills-');
const readKey = d => { try { return fs.readFileSync(path.join(d, 'key'), 'utf8'); } catch { return null; } };
const readFiles = d => { try { return JSON.parse(fs.readFileSync(path.join(d, 'files.json'), 'utf8')); } catch { return null; } };

fs.mkdirSync(OUT, { recursive: true });
// Each hole renders into a temp directory and replaces <out>/<round>-h<n>/ only when it
// succeeds. If a hole fails (a missing DEM, a failed download, a renderer error), the
// previous render of the same round and hole stays; with none, the page draws the 2D sketch.
const manifest = { round: round.id, holes: {}, ...(PAST ? { past: true } : {}) };
let failed = 0;   // holes that failed: exit 1 at the end so the build reports it
let clipMissing = false;   // a past round's preview clip didn't come out: the round is tried again next time
for (const [role, n] of PLAN.skipped) console.log(`${role}: No. ${n} skipped: its shots don't sit on the matched OSM hole`);
for (const { role, n, ref, wantClip } of PLAN.roles) {
  const t0 = Date.now(), name = `${round.id}-h${n}${PAST ? '-p' : ''}`, dir = path.join(OUT, name), work = removeOnExit(fs.mkdtempSync(path.join(OUT, '.tmp-')));
  try {
    // Fetch this hole's elevation and imagery once per course (cached outside the checkout).
    if (!G.courseFile(course, `h${ref}-dem.json`) || !G.courseFile(course, `naip-h${ref}-cir.png`)) await fetchHole(course, ref);
    const Hd = prepareHole(P, n, files, C, CROPS, { ex: process.env.GOLF_EX || null, boost: process.env.GOLF_BOOST || null });
    // Already rendered from the same inputs and the same output code? Reuse it.
    // The link preview's flyover clip (og:video) only for the preview hole: the worst, or the one
    // hole when they tie. A render whose clip didn't come out is keyed so the next run tries again.
    // The options it renders with, as keyed (key.mjs keyOptions drops the clip's time budget), and
    // how rc.9 keyed the same render (accepted while the code is the migrated code).
    // Every round's holes are data only now, the featured round's too (2026-12-16: the
    // featured round drawn live): the page shows the pencil sketch and paints the 3D overview itself
    // (hole3d.js still()), as for past rounds. The link preview's og image and clip stay.
    const kOpts = holeOptions(n, { past: PAST, stills: STILLS, wantClip, clipBudgetS: Infinity }), legacy = { past: PAST, clip: wantClip };
    // A past round that was featured earlier: its full render (stills and all) serves as it is.
    if (PAST) {
      // a featured render data only (now) or with stills (before 2026-12-16), with or without the clip
      const cands = [false, true].flatMap(stills => [true, false].map(clip => ({ opts: holeOptions(n, { past: false, stills, wantClip: clip, clipBudgetS: Infinity }), legacy: { past: false, clip } })));
      const full = path.join(OUT, `${round.id}-h${n}`), k0 = readKey(full), fullFiles = readFiles(full), st = featuredKeyState(k0, Hd, CODE, cands);
      if (st && fullFiles && (!wantClip || (fullFiles[OG_IMAGE] && fullFiles[OG_VIDEO]))) {
        fs.rmSync(work, { recursive: true, force: true });
        if (st.state === 'legacy') fs.writeFileSync(path.join(full, 'key'), upgradeHoleKey(k0, Hd, CODE, st.cand.opts));
        console.log(`${role}: No. ${n} reusing the featured render`);
        manifest.holes[role] = { n, dir: `${round.id}-h${n}`, files: fullFiles };
        continue;
      }
    }
    const k0 = readKey(dir), st = fs.existsSync(path.join(dir, 'files.json')) ? holeKeyState(k0, Hd, CODE, kOpts, legacy) : null;
    if (st) {
      if (st === 'legacy') fs.writeFileSync(path.join(dir, 'key'), upgradeHoleKey(k0, Hd, CODE, kOpts));
      if (wantClip && PAST) clipMissing ||= !readFiles(dir)[OG_VIDEO];
      fs.rmSync(work, { recursive: true, force: true });
      console.log(`${role}: No. ${n} unchanged, reusing the cached render`);
      manifest.holes[role] = { n, dir: name, files: readFiles(dir) };
      continue;
    }
    // The clip gets what's left of the render's deadline less a margin, at most 4 minutes; past it
    // the hole keeps only the still (never a failed render).
    // A past round's deadline is already what's left of render-past.mjs's budget (the page keeps
    // its own margin in build.sh), so it only keeps a little back.
    const budgetS = Math.floor(Math.min(240, DEADLINE - process.uptime() - (PAST ? 15 : 120)));
    const opts = holeOptions(n, { past: PAST, stills: STILLS, wantClip, clipBudgetS: budgetS, debugViews: DEBUG ? ['green', 'side'] : [] });
    const r = await evaluate(`render(${JSON.stringify(Hd)}, ${JSON.stringify(opts)})`);
    if (wantClip && !opts.clip) r.clipError = `no time left in the render (${budgetS} s)`;
    const { files: out, clip } = writeHole(work, tmp, n, Hd, r);
    if (clip) console.log(`${role}: No. ${n} flyover clip ${clip.w}x${clip.h}, ${clip.frames} frames, ${(clip.bytes / 1024).toFixed(0)} KB in ${(clip.ms / 1000).toFixed(1)} s`);
    if (wantClip && !out[OG_VIDEO] && PAST) clipMissing = true;
    if (wantClip && r.clipError) console.warn(`${role}: warning: no flyover clip for No. ${n} (${r.clipError}); the link preview keeps the still`);
    fs.writeFileSync(path.join(work, 'key'), holeKey(Hd, CODE, kOpts) + (wantClip && !out[OG_VIDEO] ? '-noclip' : ''));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(work, dir);
    const size = Object.keys(out).reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0);
    if (DEBUG) writeDebug(DEBUG, n, r);
    console.log(`${role}: No. ${n}, ${r.treeTotal} trees as canopy masses (${Object.entries(r.treeCounts).map(([k, v]) => `${k} ${v}`).join(', ')}), ${r.buildings.length} buildings, ${(size / 1024).toFixed(0)} KB in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  } catch (err) {
    failed++;
    fs.rmSync(work, { recursive: true, force: true });
    console.error(`${role}: No. ${n} failed to render: ${err.message}`);
    if (fs.existsSync(path.join(dir, 'files.json'))) console.error(`  keeping the previous render in ${path.relative(ROOT, dir)}`);
    else { console.error('  no previous render: the page will draw the 2D sketch'); continue; }
  }
  manifest.holes[role] = { n, dir: name, files: readFiles(dir) };
}
// The preview hole without shots: its score-on-map card as the link preview's image
// (2026-12-14), the page's own sketch at 1200x630, light, as a JPEG. No clip (no og:video).
if (PLAN.card) {
  const { role, n } = PLAN.card, name = `${round.id}-h${n}-card`, dir = path.join(OUT, name);
  try {
    const css = fs.readFileSync(path.join(HERE, 'src/golf.css'), 'utf8').replace('__HAND_FACES__', handFaces());
    card = cardHtml(P, n, { worst: PLAN.card.worst, css });
    const k0 = readKey(dir), st = fs.existsSync(path.join(dir, 'files.json')) ? cardKeyState(k0, card, CODE) : null;
    if (st) {
      if (st === 'legacy') fs.writeFileSync(path.join(dir, 'key'), cardKey(card));
      console.log(`${role}: No. ${n} card unchanged, reusing it`);
    } else {
      const { width, height, deviceScaleFactor, mobile, colorScheme, format, quality } = CARD_SHOT;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile });
      await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: colorScheme }] });
      await send('Page.navigate', { url: `http://127.0.0.1:${port}/card.html` });
      for (let i = 0; i < 50; i++) { await sleep(100); if (await evaluate(`document.readyState === 'complete' && document.fonts.status === 'loaded'`)) break; }
      await evaluate('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))');
      const shot = await send('Page.captureScreenshot', { format, quality, clip: { x: 0, y: 0, width, height, scale: 1 } });
      if (!shot.result?.data) throw new Error(`screenshot failed: ${JSON.stringify(shot.error || {}).slice(0, 200)}`);
      const work = removeOnExit(fs.mkdtempSync(path.join(OUT, '.tmp-'))), jpg = Buffer.from(shot.result.data, 'base64');
      fs.writeFileSync(path.join(work, OG_IMAGE), jpg);
      fs.writeFileSync(path.join(work, 'files.json'), JSON.stringify({ [OG_IMAGE]: `${OG_IMAGE}?v=${hash(jpg)}` }));
      fs.writeFileSync(path.join(work, 'key'), cardKey(card));
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(work, dir);
      console.log(`${role}: No. ${n} has no shots: its score-on-map card is the link preview (${(jpg.length / 1024).toFixed(0)} KB)`);
    }
    manifest.holes[role] = { n, dir: name, card: true, files: readFiles(dir) };
  } catch (err) {
    failed++;
    console.error(`${role}: No. ${n} card failed: ${err.message} (no link preview image)`);
  }
}
// One manifest per round, so builds of different golf.json files (the fixture, the real data)
// can share the cache. Every round still in this golf.json keeps its renders (past rounds are
// shown too, 2026-12-14); a round no longer in it is deleted, with any directory nothing
// refers to. A hole, its clip or its card failed (a fetch, say): the round is tried again next
// time, at most PAST_TRIES times with the same inputs and output code (render-past.mjs then skips
// it), so one that always fails doesn't spend the nightly budget for ever.
if (PAST && (failed || clipMissing)) {
  const src = SRC();
  let prev = null; try { prev = JSON.parse(fs.readFileSync(path.join(OUT, `manifest-${round.id}.json`), 'utf8')); } catch {}
  manifest.tried = src; manifest.tries = (prev?.tried === src ? prev.tries || 0 : 0) + 1;
} else if (PAST) manifest.src = SRC();
// Each hole's file fingerprints, for the page build (fingerprint.mjs): it names a past round's h/
// files from these without reading them.
addFingerprints(OUT, manifest);
writeManifest(OUT, manifest);
const ids = new Set(g.rounds.map(r => r.id));
const manifests = fs.readdirSync(OUT).filter(f => /^manifest-.*\.json$/.test(f));
for (const f of manifests) if (!ids.has(f.slice(9, -5))) fs.rmSync(path.join(OUT, f));
const keepDirs = new Set(manifests.filter(f => ids.has(f.slice(9, -5))).flatMap(f => { try { return Object.values(JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf8')).holes).map(h => h.dir); } catch { return []; } }));
for (const d of fs.readdirSync(OUT)) if (!keepDirs.has(d) && !/^manifest-/.test(d) && !d.startsWith('.tmp-')) fs.rmSync(path.join(OUT, d), { recursive: true, force: true });
ws?.close(); server.close(); cleanup();   // Chrome, its profile and tmp (also on every other exit)
if (failed) process.exit(1);
