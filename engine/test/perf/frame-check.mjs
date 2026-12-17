#!/usr/bin/env node
// Draw-in check for the page (2026-12-13: "the cell drawing animations are choppy when scrolling
// down after loading"; only what's on screen animates). Headless Chrome as a phone
// (390 px, DPR 3, touch), CPU throttled. Exit 1 on any failure.
// On demand only: run it on an otherwise idle machine.
//
//   node engine/test/perf/frame-check.mjs http://127.0.0.1:8766/ [--cpu 4] [--budget 50]
//     [--p95 20] [--runs 3] [--width 390] [--gl] [--charts <selector>] [--trace out.json] [--verbose]
//   --charts: what draws in (default the charts, tiles and scorecard). A new animation that lifts
//   parts of an SVG with lift.js is covered as long as its SVG matches.
//
// 1. Frames. Load, wait as a person would, then scroll to the bottom with touch flings while the
//    charts draw in; every frame's time (rAF deltas) is recorded. Fails if the median run's p95
//    is over --p95 ms or its worst frame is over --budget ms. The budgets are for the throttled CPU
//    (4x: a phone-class CPU). The 3D holes are off by default (WebGL stubbed) so the numbers are
//    the draw-in's own (both are medians across runs); --gl turns them on (their warm-up is long main-thread work that waits for
//    a quiet moment, but can still meet a scroll that starts just then).
// 2. Only on screen, and composited (the Earliest tee sunrise too, counted with its tile). Every frame, every running draw-in animation must belong to
//    a chart that's at least partly on screen. A chart's draw-in may move only transform and
//    opacity of its own layer, never the marks inside its SVG: Chrome rasterizes the grain filter
//    on the GPU and keeps up either way, but WebKit repaints the whole SVG, filter and all, every
//    frame (100-150 ms a frame on an iPhone; the cause of the 2026-12-13 choppiness, which the
//    frame times here alone can't see). The scorecard's tiny marks are exempt. Load half-way down: nothing above or
//    below the screen may have drawn. Scroll up, then fling down fast; afterwards every chart on
//    screen is drawn, the temporary layers are gone, and each chart drew once.
import { writeFileSync } from 'node:fs';
import { launch } from '../../lib/browser.mjs';
const args = process.argv.slice(2), url = args.find(a => /^https?:/.test(a));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (!url) { console.error('usage: frame-check.mjs <url> [--cpu 4] [--budget 50] [--p95 20] [--runs 3] [--width 390] [--gl] [--trace f.json] [--verbose]'); process.exit(2); }
const CPU = +opt('--cpu', 4), BUDGET = +opt('--budget', 50), P95 = +opt('--p95', 20), RUNS = +opt('--runs', 3), W = +opt('--width', 390), H = 844;
// What draws in: every element matching this; lift.js layers (.dl) after an SVG count as its.
const SEL = opt('--charts', 'svg.chart, svg.tile-svg, .sc');
const TRACE = opt('--trace'), GL = args.includes('--gl'), VERBOSE = args.includes('--verbose');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// One headless Chrome, one tab (a timing check: nothing else in the browser).
const browser = await launch({ timing: true }), tab = await browser.tab(), send = tab.send, ev = tab.evaluate;

// Before the page's scripts: a rAF loop recording frame deltas and, each frame, any draw-in
// animation that's off screen or moves something other than transform and opacity; long
// animation frames with their scripts; and a count of how many times each chart starts drawing.
const PROBE = `(() => { const SEL = ${JSON.stringify(SEL)}, SVGS = SEL.split(',').map(x => x.trim()).filter(x => x.startsWith('svg')).join(',') || 'svg.never';
  const q = new URLSearchParams(location.search);
  if (!q.has('fcgl')) { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) ? null : g.call(this, k, o); }; }
  if (q.has('fcmid')) addEventListener('DOMContentLoaded', () => scrollTo(0, (document.documentElement.scrollHeight - innerHeight) / 2));
  const F = window.__fc = { on: false, deltas: [], loaf: [], t0: 0, off: [], props: [], starts: new Map() };
  // a mark's chart: its own SVG, or for a lift.js copy (.dl) or the Earliest tee sky (.sky, CSS in
  // the tile's host) the SVG beside it
  const seen = new WeakSet(), chartOf = el => el.closest('.dl') ? el.closest('.dl').previousElementSibling : el.closest('.sky') ? el.closest('.sky').parentNode.querySelector(':scope > svg') : el.closest(SEL);
  const A = Element.prototype.animate;
  Element.prototype.animate = function (k, o) { const c = chartOf(this); if (c) F.starts.set(c, (F.starts.get(c) || 0) + 1); return A.call(this, k, o); };
  let last = 0;
  const loop = now => {
    if (F.on) {
      if (last) F.deltas.push([now - F.t0, now - last]);
      const rects = new Map();   // one read per chart per frame (the probe must not cost frames itself)
      for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || !a.effect?.target) continue;
        const el = a.effect.target;
        if (!seen.has(a)) {   // once per animation: what it moves, and where
          seen.add(a);
          if (el.closest(SVGS)) F.props.push('a mark inside the chart SVG (WebKit repaints the whole SVG, grain filter and all, every frame)');
          else if (el.closest('.dl, .sky')) for (const kf of a.effect.getKeyframes()) for (const p of Object.keys(kf)) if (!['offset', 'easing', 'composite', 'computedOffset', 'transform', 'opacity'].includes(p)) F.props.push(p);
        }
        const c = chartOf(el); if (!c) continue;
        const ct = a.effect.getComputedTiming(); if (ct.progress === null || ct.localTime >= ct.endTime || ct.localTime < (a.effect.getTiming().delay || 0)) continue;
        let r = rects.get(c); if (!r) rects.set(c, r = c.getBoundingClientRect());
        if (r.bottom <= 0 || r.top >= innerHeight) F.off.push([Math.round(now - F.t0), c.getAttribute?.('aria-label')?.slice(0, 30) || 'scorecard']);
      }
    }
    last = now; requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (F.on) F.loaf.push({ start: e.startTime - F.t0, dur: e.duration, scripts: e.scripts.map(s => ({ src: (s.sourceURL || '').split('/').pop() + ':' + (s.sourceFunctionName || s.invoker || '?'), dur: Math.round(s.duration) })) }); }).observe({ type: 'long-animation-frame' }); } catch {}
})()`;
const CHARTS = `[...document.querySelectorAll(${JSON.stringify(SEL)})].filter(c => c.getClientRects().length)`;
// The number of animations one draw-in of a chart makes: a second draw would exceed it.
const ONCE = `c => c.matches('.sc') ? c.querySelectorAll('svg.mk path').length : c.querySelectorAll('g.pen path').length * 2 + c.querySelectorAll('g.labels text:not(.axis)').length`;
const STATE = `(() => { const F = window.__fc, once = ${ONCE}; return ${CHARTS}.map(c => { const r = c.getBoundingClientRect(); return { name: c.getAttribute('aria-label')?.slice(0, 30) || 'scorecard', on: r.bottom > 0 && r.top < innerHeight, drawn: c.classList.contains('drawn'), layer: !!(c.nextElementSibling?.classList.contains('dl')), started: F.starts.has(c), twice: (F.starts.get(c) || 0) > once(c) }; }); })()`;

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))] : 0; };
const problems = [];
await send('Page.enable'); await send('Runtime.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
const open = async extra => {
  await send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const loaded = tab.once('Page.loadEventFired');
  await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'fc=' + Date.now() + (GL ? '&fcgl' : '') + extra });
  await loaded; await ev('document.fonts.ready.then(() => 1)');
};
const fling = (dy, speed) => send('Input.synthesizeScrollGesture', { x: W / 2, y: H * .6, yDistance: -dy, speed, gestureSourceType: 'touch' });
const arm = () => ev('(() => { const F = window.__fc; F.deltas = []; F.loaf = []; F.off = []; F.props = []; F.t0 = performance.now(); F.on = true; return 1; })()');
const disarm = () => ev('(() => { const F = window.__fc; F.on = false; return { deltas: F.deltas, loaf: F.loaf, off: F.off, props: [...new Set(F.props)] }; })()');
const settled = async (label, st) => {
  for (const c of st) if (c.on && !c.drawn) problems.push(`${label}: on screen but not drawn: ${c.name}`);
  for (const c of st) if (c.layer) problems.push(`${label}: draw-in layer left behind: ${c.name}`);
  for (const c of st) if (c.twice) problems.push(`${label}: drew more than once: ${c.name}`);
};

// 1. Frames, scrolling down after load.
const runs = [];
for (let run = 0; run < RUNS; run++) {
  await open('');
  await sleep(1500);   // "after loading": the first screen's draw-ins under way or done
  let traceDone;
  if (TRACE && run === 0) {
    const chunks = []; tab.on('Tracing.dataCollected', p => chunks.push(...p.value));
    traceDone = tab.once('Tracing.tracingComplete').then(() => writeFileSync(TRACE, JSON.stringify({ traceEvents: chunks })));
    await send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink', 'cc', 'gpu', 'v8.execute', 'latencyInfo', 'loading'] } });
  }
  await arm();
  const max = await ev('document.documentElement.scrollHeight - innerHeight');
  for (let i = 0; i < 20 && await ev('scrollY') < max - 2; i++) { await fling(700, 1500); await sleep(120); }
  await sleep(2500);   // the last draw-ins finish and swap in
  const r = await disarm();
  if (traceDone) { await send('Tracing.end'); await traceDone; }
  const d = r.deltas.map(x => x[1]);
  const res = { run, frames: d.length, p50: +pct(d, 50).toFixed(1), p95: +pct(d, 95).toFixed(1), p99: +pct(d, 99).toFixed(1), max: +Math.max(0, ...d).toFixed(1), over33: d.filter(x => x > 33.4).length, over50: d.filter(x => x > 50).length, longFrames: r.loaf.length };
  runs.push(res); console.log(JSON.stringify(res));
  if (VERBOSE) {
    const agg = new Map(); for (const l of r.loaf) for (const s of l.scripts) agg.set(s.src, (agg.get(s.src) || 0) + s.dur);
    console.log('  long-frame script time:', [...agg].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v} ms`).join('; ') || 'none');
    console.log('  frames over 33 ms (t: ms):', r.deltas.filter(x => x[1] > 33.4).map(x => `${Math.round(x[0])}: ${Math.round(x[1])}`).join(', ') || 'none');
  }
  for (const o of r.off.slice(0, 3)) problems.push(`run ${run}: animating off screen at ${o[0]} ms: ${o[1]}`);
  for (const p of r.props) problems.push(`run ${run}: a chart's draw-in animates ${p} (only transform and opacity are composited)`);
  await settled(`run ${run}`, await ev(STATE));
}
// Median across runs: one stray frame in one run (headless scheduling, a GC) isn't the page's.
const p95 = pct(runs.map(r => r.p95), 50), worst = pct(runs.map(r => r.max), 50);
if (p95 > P95) problems.push(`frames: median p95 ${p95} ms > ${P95} ms`);
if (worst > BUDGET) problems.push(`frames: median run's worst frame ${worst} ms > ${BUDGET} ms`);

// 2. Load half-way down, scroll up, fling down fast.
await open('&fcmid');
await sleep(2500);
let st = await ev(STATE);
const y0 = await ev('scrollY');
if (y0 < 100) problems.push(`mid-load: the page didn't load scrolled down (scrollY ${y0})`);
for (const c of st) if (!c.on && (c.drawn || c.started)) problems.push(`loaded at ${y0} px: drew while off screen: ${c.name}`);
if (VERBOSE) console.log(`\nloaded at ${y0} px: on screen ${st.filter(c => c.on).length}, started ${st.filter(c => c.started).length}, drawn ${st.filter(c => c.drawn).length} of ${st.length}`);
await arm();
for (let i = 0; i < 6 && await ev('scrollY') > 2; i++) { await fling(-700, 1500); await sleep(150); }
await sleep(300);
const max = await ev('document.documentElement.scrollHeight - innerHeight');
await fling(max + 200, 6000);   // a fast fling to the bottom: what only passes through needn't draw
await sleep(2500);
const r2 = await disarm();
st = await ev(STATE);
for (const o of r2.off.slice(0, 3)) problems.push(`mid-load: animating off screen at ${o[0]} ms: ${o[1]}`);
for (const p of r2.props) problems.push(`mid-load: a chart's draw-in animates ${p}`);
await settled('mid-load', st);
if (VERBOSE) console.log(`after scrolling up and flinging down: drawn ${st.filter(c => c.drawn).length} of ${st.length}, on screen ${st.filter(c => c.on).length}, worst frame ${Math.round(Math.max(0, ...r2.deltas.map(x => x[1])))} ms`);

await browser.close();   // also on every other exit (lib/tmpdir.mjs)
console.log(`\n${RUNS} runs at ${CPU}x CPU${GL ? ' with 3D' : ''}: median p95 ${p95} ms (budget ${P95}), median run's worst frame ${worst} ms (budget ${BUDGET})`);
for (const p of problems) console.log('  FAIL ' + p);
console.log(problems.length ? `${problems.length} problem(s)` : 'ok');
process.exit(problems.length ? 1 : 0);
