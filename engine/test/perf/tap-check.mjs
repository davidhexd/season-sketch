#!/usr/bin/env node
// A tap on a hole is immediate even while the 3D warm-up is waiting for a quiet page (review,
// 2026-12-13). The warm-up's long main-thread work waits until no chart is drawing in and the page
// has been still (golf.js whenQuiet); open() waits for that warm-up, so without the tap releasing
// the waits, a tap mid draw-in could hang for seconds.
// On demand only: run it on an otherwise idle machine.
//
//   node engine/test/perf/tap-check.mjs http://127.0.0.1:8766/ [--runs 3] [--cpu 1] [--budget 1000] [--hole 1]
//
// Headless Chrome as a phone, WebGL on. The moment the warm-up starts (its fetch of the second
// hole), the page scrolls the next chart into view (a draw-in starts; the holes stay on screen)
// and keeps sending scroll events, so the page never goes quiet and the warm-up parks at its gate.
// Then hole --hole (1: the first on the page, the one the warm-up builds) is tapped; it must be
// playing its flyover within --budget ms, and no other hole may go live after the tap (the tap
// drops a pending auto-open of another hole rather than hurrying it). Exit 1 if not.
import { launch } from '../../lib/browser.mjs';
const args = process.argv.slice(2), url = args.find(a => /^https?:/.test(a));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (!url) { console.error('usage: tap-check.mjs <url> [--runs 3] [--cpu 1] [--budget 1000]'); process.exit(2); }
const HOLE = +opt('--hole', 1), RUNS = +opt('--runs', 3), CPU = +opt('--cpu', 1), BUDGET = +opt('--budget', 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// One headless Chrome, one tab (a timing check: nothing else in the browser).
const browser = await launch({ hideScrollbars: false, timing: true }), tab = await browser.tab(), send = tab.send, ev = tab.ev;
await send('Page.enable');
await send('Emulation.setCPUThrottlingRate', { rate: CPU });
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => {
  const F = window.fetch; let n = 0;
  window.fetch = function (u, o) {
    if (/\\/hole\\.[0-9a-f]+\\.json/.test(String(u)) && ++n === 2 && !window.__busy) { scrollTo(0, 300); window.__busy = setInterval(() => dispatchEvent(new Event('scroll')), 40); }
    return F.call(this, u, o);
  };
})()` });
const problems = [];
for (let run = 0; run < RUNS; run++) {
  const loaded = tab.once('Page.loadEventFired');
  await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'tap=' + Date.now() });
  await loaded;
  const ok = await ev(`new Promise(ok => { const t0 = performance.now(), c = () => window.__busy ? ok(1) : performance.now() - t0 > 15000 ? ok(0) : setTimeout(c, 10); c(); })`);
  if (!ok) { problems.push(`run ${run}: the 3D warm-up never started (no WebGL, or no rendered holes?)`); continue; }
  await sleep(300);   // the warm-up is parked at its gate behind the draw-in
  const r = await ev(`new Promise(ok => { const all = [...document.querySelectorAll('.holecard[data-hole]')], f = all[${HOLE - 1}], others = [];
    const mo = new MutationObserver(ms => { for (const m of ms) if (m.target !== f && m.target.classList.contains('live') && !others.includes(m.target)) others.push(m.target); });
    for (const o of all) if (o !== f) mo.observe(o, { attributes: true, attributeFilter: ['class'] });
    const was = f.classList.contains('live'), drawing = document.querySelectorAll('.dl').length, t0 = performance.now();
    f.querySelector('.go3d').click();
    const tick = () => { const ms = performance.now() - t0; if (f.classList.contains('flying')) return setTimeout(() => { mo.disconnect(); ok({ was, drawing, ms: Math.round(ms), others: others.length }); }, 1500); if (ms > ${BUDGET * 3}) return ok({ was, drawing, ms: null, others: others.length }); requestAnimationFrame(tick); }; tick(); })`);
  console.log(JSON.stringify({ run, hole: HOLE, liveBeforeTap: r.was, drawInLayers: r.drawing, flyingAfterMs: r.ms ?? `> ${BUDGET * 3}`, otherHolesOpened: r.others }));
  if (r.others) problems.push(`run ${run}: another hole went live after the tap (opened, then closed for the tapped one)`);
  if (r.was) problems.push(`run ${run}: the hole was already live before the tap (the test didn't catch the gate)`);
  if (!r.drawing) problems.push(`run ${run}: no draw-in was running at the tap (the test didn't hold the gate)`);
  if (r.ms === null || r.ms > BUDGET) problems.push(`run ${run}: the tapped hole took ${r.ms ?? `over ${BUDGET * 3}`} ms to start its flyover (budget ${BUDGET})`);
}
await browser.close();   // also on every other exit (lib/tmpdir.mjs)
for (const x of problems) console.log('  FAIL ' + x);
console.log(problems.length ? `${problems.length} problem(s)` : 'ok');
process.exit(problems.length ? 1 : 0);
