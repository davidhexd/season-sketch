#!/usr/bin/env node
// Render a course-renderer hole the way the live page does, in headless Chrome, and measure it: time to
// first 3D, shader compile, frame time, GPU texture memory. Writes a PNG per run, a metrics JSON,
// and with --clip the flyover's frames. --serve only serves it (for the iPhone simulator).
//   node engine/test/render-hole.mjs --holes <cache>/holes --hole <round>-h3 --out <dir>
//        [--widths 390,600] [--themes light,dark] [--views final,green,side] [--reps 3]
//        [--gpu] [--clip --fps 20 --clipw 600] [--bounce N [--bstep s]] [--serve --port 8771] [--entry <file>]
// Without --gpu, Chrome uses SwiftShader (a CPU renderer): compare numbers, don't quote them.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { launch } from '../lib/browser.mjs';
import * as esbuild from 'esbuild';
const HERE = path.dirname(new URL(import.meta.url).pathname);
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const has = k => process.argv.includes(k);
const HOLES = path.resolve(arg('--holes')), HOLE = arg('--hole'), OUT = path.resolve(arg('--out') || 'render-out'), TAG = arg('--tag') || 'proc';
fs.mkdirSync(OUT, { recursive: true });
const bundle = await esbuild.build({ entryPoints: [path.resolve(arg('--entry') || path.join(HERE, 'render-entry.js'))], bundle: true, minify: true, format: 'esm', write: false, logLevel: 'error',
  nodePaths: [path.join(HERE, '../node_modules')] });
const page = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>loading</title>
<style>body{margin:0}#stage{display:inline-block}canvas{display:block}</style><div id="stage"></div><script type="module" src="/main.js"></script>`;
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/' || u === '/index.html') { res.setHeader('content-type', 'text/html'); return res.end(page); }
  if (u === '/main.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].contents); }
  const f = u.startsWith('/holes/') ? path.join(HOLES, u.slice(7)) : null;
  if (f && fs.existsSync(f) && fs.statSync(f).isFile()) { res.setHeader('cache-control', 'no-store'); return res.end(fs.readFileSync(f)); }
  res.statusCode = 404; res.end();
});
await new Promise(r => server.listen(+(arg('--port') || 0), '0.0.0.0', r));
const port = server.address().port;
console.log(`serving http://127.0.0.1:${port}/?dir=/holes/${HOLE}/  (bundle ${(bundle.outputFiles[0].contents.length / 1024).toFixed(0)} KB min)`);
if (has('--serve')) await new Promise(() => {});

const flags = has('--gpu') ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await launch({ prefix: 'golf-render-', hideScrollbars: false, timing: true, args: [...flags, '--force-color-profile=srgb', '--disable-gpu-shader-disk-cache'] }), tab = await browser.tab();
const sleep = ms => new Promise(r => setTimeout(r, ms));
tab.on('Runtime.consoleAPICalled', p => { if (/error|warn/.test(p.type)) console.error('page:', p.args.map(x => x.value ?? x.description).join(' ').slice(0, 1500)); });   // the page's errors (shader compile logs)
const send = tab.send, evaluate = tab.evaluate;
await send('Runtime.enable'); await send('Network.enable'); await send('Network.setCacheDisabled', { cacheDisabled: true });
const png = url => Buffer.from(url.split(',')[1], 'base64');
async function load(qs) {
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/?dir=/holes/${HOLE}/&${qs}` });
  for (let i = 0; i < 600; i++) { await sleep(100); try { if (await evaluate('document.title') === 'done') break; } catch {} }
  return evaluate('window.__metrics');
}
const runs = [], list = k => (arg(k[0]) || k[1]).split(',');
for (const view of list(['--views', 'final'])) for (const w of list(['--widths', '390,600']).map(Number)) for (const theme of list(['--themes', 'light,dark'])) for (let rep = 0; rep < +(arg('--reps') || 1); rep++) {
  const m = await load(`theme=${theme}&w=${w}&dpr=2&view=${view}&frames=${arg('--frames') || 30}${arg('--qs') ? '&' + arg('--qs') : ''}`);
  if (m.error) { console.error(theme, w, m.error); process.exitCode = 1; continue; }
  if (rep === 0) fs.writeFileSync(path.join(OUT, `${TAG}-${theme}-${w}-${view}.png`), png(await evaluate('window.api.shot()')));
  if (m.balltrack) {   // ?balltrack=1: the landing check (render-entry.js); fails the run
    for (const b of m.balltrack) console.log('ball', JSON.stringify(b));
    const bad = m.balltrack.filter(b => !b.ok);
    console.log(`ball landings: ${m.balltrack.length - bad.length}/${m.balltrack.length} continuous${bad.length ? '; NOT: ' + bad.map(b => `shot ${b.shot} (${b.why})`).join(', ') : ''}`);
    if (bad.length) process.exitCode = 1;
  }
  if (m.flykeys) console.log('flyover keys', JSON.stringify(m.flykeys));
  if (m.zero) { console.log(`zero-length shots (${m.zero.shots} shots): ${m.zero.bad.length ? 'NOT finite: ' + m.zero.bad.join(', ') : 'all finite'}`); if (m.zero.bad.length) process.exitCode = 1; }
  if (m.fill) { const bad = m.fill.filter(f => !f.ok); console.log(`fill check ${theme}: ${m.fill.length - bad.length}/${m.fill.length} greens and bunkers painted${bad.length ? '; NOT painted: ' + bad.map(f => `${f.kind} at ${f.at} (delta ${f.delta})`).join(', ') : ''}`); if (bad.length) process.exitCode = 1; }
  runs.push(m);
  console.log(`${TAG} ${view} ${w} ${theme}: first3d ${(m.marks.first3d - m.marks.start).toFixed(0)} ms (fetch ${(m.marks.fetched - m.marks.renderer).toFixed(0)}, build ${(m.marks.built - m.marks.fetched).toFixed(0)}, compile ${m.compileMs}, frame1 ${m.firstFrameMs}), frame ${m.frameMs.median}/${m.frameMs.p90} ms, GPU textures ${(m.gpuTextureBytes / 1048576).toFixed(2)} MB${m.terrace ? `, terrace scores ${JSON.stringify(m.terrace)}` : ''}`);
}
fs.writeFileSync(path.join(OUT, `metrics-${TAG}-${has('--gpu') ? 'gpu' : 'swiftshader'}.json`), JSON.stringify(runs, null, 1));
if (arg('--bounce') != null) {   // frames across shot N's landing (the end of its flight, then its bounces and roll)
  const theme = list(['--themes', 'light'])[0], w = +(arg('--clipw') || 600), n = +arg('--bounce');
  await load(`theme=${theme}&w=${w}&dpr=2&frames=1`);
  const segs = await evaluate('window.api.segs()'), sh = segs.find(g => g.kind === 'shot' && g.shot === n), hold = segs.find(g => g.kind === 'hold' && g.shot === n);
  const t0 = sh.t0 + sh.dur * .82, t1 = hold.t0 + hold.dur, step = +arg('--bstep') || 0, K = step ? Math.floor((t1 - t0) / step) + 1 : +(arg('--frames') || 8);   // --bstep s: frames at a fixed time step (a clip)
  for (let k = 0; k < K; k++) { const t = step ? t0 + k * step : t0 + (t1 - t0) * k / (K - 1); await evaluate(`window.api.fly(${t})`); fs.writeFileSync(path.join(OUT, `bounce-${TAG}-${theme}-s${n}-${k}.png`), png(await evaluate('window.api.shot()'))); }
  console.log(`bounce frames: shot ${n}, ${t0.toFixed(2)}-${t1.toFixed(2)} s`);
}
if (has('--clip')) {
  const fps = +(arg('--fps') || 20), w = +(arg('--clipw') || 600);
  for (const theme of list(['--themes', 'light,dark'])) {
    const dir = path.join(OUT, `clip-${TAG}-${theme}`); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
    await load(`theme=${theme}&w=${w}&dpr=1&frames=1`);
    const dur = await evaluate('window.api.duration()');
    for (let k = 0, t = 0; t <= dur; k++, t = k / fps) { await evaluate(`window.api.fly(${t})`); fs.writeFileSync(path.join(dir, `f${String(k).padStart(4, '0')}.png`), png(await evaluate('window.api.shot()'))); }
    console.log(`clip ${TAG} ${theme}: ${dur.toFixed(1)} s`);
  }
}
await browser.close(); server.close();   // Chrome and its profile go on this and every other exit (lib/tmpdir.mjs)
