#!/usr/bin/env node
// Load metrics for the page as a throttled phone: the waterfall, FCP, LCP, CLS, bytes before first
// paint and before LCP, time to the first live 3D hole, and a tap at load.
//
//   node engine/test/perf/load-check.mjs <url> [--runs 3] [--cpu 4] [--net slow4g|fast4g|none]
//     [--only cold,warm,early,tap] [--json out.json] [--waterfall]
//
// A timing check, on demand: run it only on an otherwise idle machine.
// Results taken under load don't count. One headless Chrome for the whole run; scenarios run one
// at a time, each in a fresh browser context (empty cache, new connections), as a 390x844 phone at 3x:
//   cold:  first visit; the page stays at the top until the network is idle; then the first hole
//          is scrolled into view and the time to live 3D is measured from the scroll.
//   warm:  the same URL again in the same context (HTTP cache warm).
//   early: a fresh context; the first hole is scrolled into view at DOMContentLoaded (someone who
//          flicks straight down): navigation start to live 3D.
//   tap:   a fresh context; the first hole's play button is clicked at the load event:
//          navigation start to flying, and click to flying.
// slow4g is Lighthouse's mobile profile (562.5 ms RTT, 1.47 Mbps). Chrome rates it "3g", so the
// page goes frugal: no 3D prefetch, the 3D loads on a tap. fast4g (165 ms, 9 Mbps) rates "4g".
// Prints one JSON line per run and the medians; exits 0 (it measures, it doesn't judge).
import { writeFileSync } from 'node:fs';
import { launch as launchBrowser } from '../../lib/browser.mjs';
const args = process.argv.slice(2), url = args.find(a => /^https?:/.test(a));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const RUNS = +opt('--runs', 3), CPU = +opt('--cpu', 4), NET = opt('--net', 'slow4g'), OUT = opt('--json', null), WF = args.includes('--waterfall');
const SCEN = (opt('--only', 'cold,warm,early,tap')).split(',');
// Lighthouse's mobile profile as DevTools throttling: 562.5 ms RTT, 1.47 Mbps down, 675 kbps up.
const NETS = { slow4g: { offline: false, latency: 562.5, downloadThroughput: 1474.56 * 1024 / 8, uploadThroughput: 675 * 1024 / 8 },
  // DevTools' Fast 4G: 165 ms RTT, 9 Mbps down (Chrome rates it 4g, so the page prefetches the 3D)
  fast4g: { offline: false, latency: 165, downloadThroughput: 9000 * 1024 / 8, uploadThroughput: 1500 * 1024 / 8 }, none: null };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const HOOK = `(() => {
  const M = window.__m = { cls: 0, shifts: [], lcp: null, live: null, flying: null, dcl: null };
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) { const el = e.element; M.lcp = { t: Math.round(e.startTime), size: e.size, url: e.url ? e.url.split('/').pop() : '', el: el ? el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : '') : '?' }; } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch {}
  try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { M.cls += e.value; M.shifts.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), src: (e.sources || []).map(s => s.node ? (s.node.nodeName + '.' + (s.node.className?.baseVal ?? s.node.className ?? '')) : '?').join(' ') }); } }).observe({ type: 'layout-shift', buffered: true }); } catch {}
  new MutationObserver(ms => { for (const m of ms) { const c = m.target.classList; if (!c?.contains('holecard')) continue;
    if (c.contains('live') && M.live == null) M.live = Math.round(performance.now());
    if (c.contains('flying') && M.flying == null) M.flying = Math.round(performance.now()); } })
    .observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
  document.addEventListener('DOMContentLoaded', () => { M.dcl = Math.round(performance.now()); if (window.__early) { const f = document.querySelector('.holecard[data-hole]'); f && f.scrollIntoView({ block: 'center' }); M.scrolled = Math.round(performance.now()); } });
  addEventListener('load', () => { M.load = Math.round(performance.now()); if (window.__tap) { const f = document.querySelector('.holecard[data-hole]'); if (f) { M.tapAt = Math.round(performance.now()); f.querySelector('.go3d').click(); } } });
})()`;

// One Chrome for the whole run (lib/browser.mjs). Each scenario gets its own browser context (its
// own HTTP cache, cookies and connections, so "cold" is cold) and its own tab, disposed when it
// ends. Scenarios run one at a time. Chrome and its profile go on every exit path (normal end,
// error, Ctrl-C: lib/tmpdir.mjs).
let chrome = null;
async function browser() {
  if (!chrome) chrome = await launchBrowser({ prefix: 'golf-load-', hideScrollbars: false, timing: true });
  const tab = await chrome.tab({ context: true });
  const { send, ev, on } = tab;
  await send('Page.enable'); await send('Network.enable');
  await send('Emulation.setCPUThrottlingRate', { rate: CPU });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }, { name: 'prefers-color-scheme', value: 'light' }] });
  if (NETS[NET]) await send('Network.emulateNetworkConditions', NETS[NET]);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
  // network log
  let reqs = new Map(), off = 0, lastNet = 0;
  on('Network.requestWillBeSent', q => { if (q.type === 'Document') off = q.wallTime - q.timestamp; reqs.set(q.requestId, { url: q.request.url, start: q.timestamp, prio: q.request.initialPriority, type: q.type }); lastNet = Date.now(); });
  on('Network.responseReceived', q => { const r = reqs.get(q.requestId); if (r) { r.status = q.response.status; r.cached = q.response.fromDiskCache || q.response.fromMemoryCache || q.response.fromServiceWorker; r.ttfb = q.timestamp; } });
  on('Network.requestServedFromCache', q => { const r = reqs.get(q.requestId); if (r) r.cached = true; });
  on('Network.resourceChangedPriority', q => { const r = reqs.get(q.requestId); if (r) r.prio2 = q.newPriority; });
  on('Network.loadingFinished', q => { const r = reqs.get(q.requestId); if (r) { r.end = q.timestamp; r.bytes = q.encodedDataLength; } lastNet = Date.now(); });
  on('Network.loadingFailed', q => { const r = reqs.get(q.requestId); if (r) { r.end = q.timestamp; r.failed = q.errorText; } lastNet = Date.now(); });
  const close = tab.close;   // the tab and its context (cache, connections) go; Chrome stays for the next scenario
  const loaded = () => new Promise(r => on('Page.loadEventFired', r));
  const idle = async (quiet = 3000, max = 40000) => { const t0 = Date.now(); while (Date.now() - t0 < max && (Date.now() - lastNet < quiet || [...reqs.values()].some(r => !r.end))) await sleep(200); };
  const visit = async (u, flags = '') => {
    reqs = new Map();
    if (flags) await send('Page.addScriptToEvaluateOnNewDocument', { source: flags });
    const l = loaded(); await send('Page.navigate', { url: u }); await l;
    return { reqs: () => reqs, off: () => off };
  };
  return { send, ev, on, visit, idle, close };
}

const rel = (timeOrigin, off) => ts => Math.round((ts + off) * 1000 - timeOrigin);
async function snapshot(b, v) {
  const m = await b.ev(`(() => { const p = performance.getEntriesByType('paint').find(e => e.name === 'first-contentful-paint'); return { ...window.__m, ect: navigator.connection?.effectiveType, fcp: p ? Math.round(p.startTime) : null, timeOrigin: performance.timeOrigin }; })()`);
  const R = rel(m.timeOrigin, v.off());
  const list = [...v.reqs().values()].filter(r => /^https?:/.test(r.url)).map(r => ({ name: decodeURI(new URL(r.url).pathname.replace(/^\/golf\//, '') + (new URL(r.url).search ? '?…' : '')) || 'index', start: R(r.start), end: r.end ? R(r.end) : null, bytes: r.bytes ?? 0, prio: r.prio + (r.prio2 ? '→' + r.prio2 : ''), cached: !!r.cached, type: r.type, failed: r.failed }));
  list.sort((a, b) => a.start - b.start);
  const before = t => list.filter(r => t != null && r.start < t);
  const bytesBy = t => list.filter(r => t != null && r.end != null && r.end <= t).reduce((a, r) => a + r.bytes, 0);
  return { ect: m.ect, fcp: m.fcp, lcp: m.lcp, cls: +m.cls.toFixed(4), shifts: m.shifts, dcl: m.dcl, load: m.load, live: m.live, flying: m.flying, tapAt: m.tapAt, scrolled: m.scrolled,
    reqBeforeFcp: before(m.fcp).map(r => r.name), reqBeforeLcp: before(m.lcp?.t).map(r => r.name), bytesBeforeFcp: bytesBy(m.fcp), bytesBeforeLcp: bytesBy(m.lcp?.t),
    bytesTotal: list.reduce((a, r) => a + r.bytes, 0), requests: list };
}
const liveFromScroll = async b => b.ev(`new Promise(ok => { const f = document.querySelector('.holecard[data-hole]'); if (!f) return ok(null); const t0 = performance.now(); f.scrollIntoView({ block: 'center' });
  const tick = () => { if (f.classList.contains('live')) return ok(Math.round(performance.now() - t0)); if (performance.now() - t0 > 15000) return ok(null); requestAnimationFrame(tick); }; tick(); })`);

const results = [];
for (let run = 0; run < RUNS; run++) {
  const r = { run };
  if (SCEN.includes('cold') || SCEN.includes('warm')) {
    const b = await browser();
    try {
      const u = url + (url.includes('?') ? '&' : '?') + 'r=' + Date.now();
      let v = await b.visit(u); await b.idle(); await sleep(1500);
      r.cold = await snapshot(b, v);
      r.cold.liveAfterScroll = await liveFromScroll(b);
      if (SCEN.includes('warm')) {
        await b.send('Page.navigate', { url: 'about:blank' }); await sleep(300);
        v = await b.visit(u); await b.idle(); await sleep(1500);
        r.warm = await snapshot(b, v);
        r.warm.liveAfterScroll = await liveFromScroll(b);
      }
    } finally { await b.close(); }
  }
  if (SCEN.includes('early')) {
    const b = await browser();
    try {
      const v = await b.visit(url + (url.includes('?') ? '&' : '?') + 'e=' + Date.now(), 'window.__early = 1');
      const t0 = Date.now(); while (Date.now() - t0 < 25000 && !(await b.ev('window.__m.live'))) await sleep(200);
      r.early = await snapshot(b, v);
    } finally { await b.close(); }
  }
  if (SCEN.includes('tap')) {
    const b = await browser();
    try {
      const v = await b.visit(url + (url.includes('?') ? '&' : '?') + 't=' + Date.now(), 'window.__tap = 1');
      const t0 = Date.now(); while (Date.now() - t0 < 40000 && !(await b.ev('window.__m.flying'))) await sleep(200);
      r.tap = await snapshot(b, v);
    } finally { await b.close(); }
  }
  const s = x => x && { ect: x.ect, fcp: x.fcp, lcp: x.lcp?.t, lcpEl: x.lcp && `${x.lcp.el}${x.lcp.url ? ' ' + x.lcp.url : ''}`, cls: x.cls, kbBeforeFcp: +(x.bytesBeforeFcp / 1024).toFixed(1), kbBeforeLcp: +(x.bytesBeforeLcp / 1024).toFixed(1), kbTotal: +(x.bytesTotal / 1024).toFixed(1), nBeforeFcp: x.reqBeforeFcp.length, load: x.load, live: x.live, liveAfterScroll: x.liveAfterScroll, flying: x.flying, tapToFlying: x.tapAt != null && x.flying != null ? x.flying - x.tapAt : undefined };
  console.log(JSON.stringify({ run, cold: s(r.cold), warm: s(r.warm), early: s(r.early), tap: s(r.tap) }));
  if (WF && run === 0) for (const k of ['cold', 'warm']) if (r[k]) {
    console.log(`--- waterfall ${k} (fcp ${r[k].fcp}, lcp ${r[k].lcp?.t}) ---`);
    for (const q of r[k].requests) console.log(`${String(q.start).padStart(6)} → ${String(q.end ?? '-').padStart(6)}  ${String((q.bytes / 1024).toFixed(1)).padStart(6)} KB  ${q.prio.padEnd(14)} ${q.cached ? 'cache ' : '      '}${q.name}${q.failed ? ' FAILED ' + q.failed : ''}`);
    console.log('before FCP:', r[k].reqBeforeFcp.join(', '));
    console.log('before LCP:', r[k].reqBeforeLcp.join(', '));
    if (r[k].shifts.length) console.log('shifts:', JSON.stringify(r[k].shifts));
  }
  results.push(r);
}
const med = a => { const v = a.filter(x => typeof x === 'number').sort((x, y) => x - y); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };
const summary = {};
for (const k of ['cold', 'warm', 'early', 'tap']) {
  const xs = results.map(r => r[k]).filter(Boolean); if (!xs.length) continue;
  summary[k] = { fcp: med(xs.map(x => x.fcp)), lcp: med(xs.map(x => x.lcp?.t)), cls: med(xs.map(x => x.cls)), kbBeforeFcp: med(xs.map(x => +(x.bytesBeforeFcp / 1024).toFixed(1))), kbBeforeLcp: med(xs.map(x => +(x.bytesBeforeLcp / 1024).toFixed(1))), kbTotal: med(xs.map(x => +(x.bytesTotal / 1024).toFixed(1))), load: med(xs.map(x => x.load)),
    live: med(xs.map(x => x.live)), liveAfterScroll: med(xs.map(x => x.liveAfterScroll)), flying: med(xs.map(x => x.flying)), tapToFlying: med(xs.map(x => x.tapAt != null && x.flying != null ? x.flying - x.tapAt : null)) };
}
console.log('median', JSON.stringify(summary, null, 1));
if (OUT) writeFileSync(OUT, JSON.stringify({ url, cpu: CPU, net: NET, runs: results, summary }, null, 1));
await chrome?.close();
process.exit(0);
