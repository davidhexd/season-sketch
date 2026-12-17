#!/usr/bin/env node
// Year switch check for the page (2026-12-14, past years; src/years.js). Headless Chrome as a phone
// (390 px, DPR 3, touch), CPU throttled, as frame-check. Exit 1 on any failure.
// On demand only: run it on an otherwise idle machine.
//
//   node engine/test/perf/switch-check.mjs http://127.0.0.1:8766/ [--cpu 4] [--budget 50]
//     [--p95 20] [--width 390] [--verbose]
//
// 1. Frames. With "The year" on screen: switch to each past year and back, interrupt a switch
//    half-way (to another year), then scroll to the tiles and switch there. Every frame's time
//    (rAF deltas) is recorded from each click through its motion (1.6 s), switches 4 s apart.
//    Fails if p95 is over --p95 ms or the median switch's worst frame is over --budget ms (one
//    stray frame in one switch, headless scheduling or a GC, isn't the page's). The budgets are
//    for the throttled CPU, as frame-check's. The copies are built ahead at idle (years.js
//    prepare); a switch attaches them a slot a frame in reading order, and the motion itself runs
//    on the compositor (transform and opacity).
// 2. Composited, and only on screen. A switch may move only transform and opacity, and only of
//    lift.js copies (.dl): never a mark inside a chart's SVG (WebKit repaints the whole SVG,
//    grain filter and all, every frame), and nothing for a chart that's off screen.
// 3. After each switch, once settled: no layer left, no SVG left hidden, the slots unchanged and
//    in the same place (a switch never moves a tile), the ringed year, the heading's year, the
//    URL (?year=) and the live-region line all say the year shown, every chart on screen drawn.
// 4. The tiles tween (2026-12-15: "animate each cell's data values between their currently
//    displayed value and the new values"): with the tiles on screen, mid-switch, their keyed
//    marks (g.tw) are copies carried by a transform that is neither where they were nor where
//    they go, and their numbers (text[data-k]) show values between the old year's and the new.
// 5. Reading order (2026-12-15: "left to right, top to bottom, with the user's scroll"): the
//    tiles on screen start one after another in reading order (each layer's first motion), over
//    30-300 ms; a tile off screen keeps the year it shows (its numbers unchanged) until it
//    scrolls into view, and then counts to the new year. A held tile that peeks onto the screen
//    (short of its trigger) and is switched again morphs then, and never later to an older year
//    (review 2026-12-15: it ended on 2025 with 2026 ringed).
//    The value axes are one scale for every year (2026-12-15): the charts' value-axis labels
//    and the longest drive's ruler read the same, in the same places, in every year.
// 7. The sticky year bar (2026-12-15): stuck at the top over the tiles, a switch keeps the
//    reader's place (scrollY) and the bar where it is; the tiles on screen morph, those under the
//    bar keep the year they show, and count to the new year when they come out from under it
//    (scrolling up). Throughout, a chart under the bar counts as off screen (it mustn't animate).
// 6. Reduced motion: a switch moves nothing (opacity only). A ?year= link opens on that year.
// Putting (when the page has it): the scatter's axes read the same in every scatter
// year, its dots only cross-fade (no transform); a shares year shows three bars and percentages.
import { launch } from '../../lib/browser.mjs';
const args = process.argv.slice(2), url = args.find(a => /^https?:/.test(a));
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
if (!url) { console.error('usage: switch-check.mjs <url> [--cpu 4] [--budget 50] [--p95 20] [--width 390] [--verbose]'); process.exit(2); }
const CPU = +opt('--cpu', 4), BUDGET = +opt('--budget', 50), P95 = +opt('--p95', 20), W = +opt('--width', 390), H = 844, VERBOSE = args.includes('--verbose');
const sleep = ms => new Promise(r => setTimeout(r, ms));
// One headless Chrome, one tab (a timing check: nothing else in the browser).
const browser = await launch({ timing: true }), tab = await browser.tab(), send = tab.send, ev = tab.evaluate, logs = [];
tab.on('Runtime.exceptionThrown', p => logs.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));

// Before the page's scripts: frame deltas, and every animation once: what it moves, and where.
const PROBE = `(() => {
  const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) ? null : g.call(this, k, o); };
  const F = window.__sw = { on: false, deltas: [], props: [], inside: 0, off: [], made: 0, moves: 0 };
  const seen = new WeakSet(), SVGS = 'svg.chart, svg.tile-svg', chartOf = el => el.closest('.dl') ? el.closest('.dl').previousElementSibling : el.closest(SVGS);
  let last = 0, n = 0;
  // the top of the screen the sticky year bar covers, for the charts under it (all are below it)
  const cover = () => { const b = document.querySelector('.block.year > .yh'); return b ? Math.max(0, b.getBoundingClientRect().bottom) : 0; };
  const loop = now => {
    // every frame's time; the animations are looked at every third frame (with hundreds running,
    // looking every frame at 4x CPU costs frames itself), and each new one once
    if (F.on) {
      if (last) F.deltas.push(now - last);
      if (n++ % 3 === 0) for (const a of document.getAnimations()) {
        if (a.playState !== 'running' || !a.effect?.target) continue;
        const el = a.effect.target;
        if (!seen.has(a)) {
          seen.add(a); F.made++;
          if (el.closest(SVGS)) F.inside++;
          else if (el.closest('.dl')) for (const kf of a.effect.getKeyframes()) { if (kf.transform && kf.transform !== 'none') F.moves++; for (const p of Object.keys(kf)) if (!['offset', 'easing', 'composite', 'computedOffset', 'transform', 'opacity'].includes(p)) F.props.push(p); }
        }
        const c = chartOf(el); if (!c) continue;
        const ct = a.effect.getComputedTiming(); if (ct.progress === null || ct.localTime >= ct.endTime) continue;
        const r = c.getBoundingClientRect(); if (r.bottom <= cover() || r.top >= innerHeight) F.off.push(c.getAttribute('aria-label')?.slice(0, 30) || '?');
      }
    }
    last = now; requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
})()`;
const STATE = `(() => {
  const figs = [...document.querySelectorAll('.block.year .year-grid > figure[data-slot], .block.numbers .tiles > figure[data-slot]')];
  const bar = document.querySelector('.block.year > .yh'), cover = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;   // (on screen: below the sticky year bar)
  return {
    year: document.querySelector('nav.ys a[aria-current]')?.dataset.year, heading: document.querySelector('.yr-n')?.textContent,
    url: new URLSearchParams(location.search).get('year'), said: document.getElementById('ys-said')?.textContent || '',
    layers: document.querySelectorAll('.dl').length, hidden: [...document.querySelectorAll('svg.chart, svg.tile-svg')].filter(s => s.style.visibility === 'hidden').length,
    slots: figs.map(f => f.dataset.slot).join(' '), boxes: figs.map(f => { const r = f.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)].join(','); }).join(' '),
    undrawn: document.documentElement.classList.contains('drawin') ? [...document.querySelectorAll('svg.chart, svg.tile-svg')].filter(s => { const r = s.getBoundingClientRect(); return s.getClientRects().length && r.bottom > (s.closest('.block.year') ? cover : 0) && r.top < innerHeight && !s.classList.contains('drawn'); }).length : 0,
    wait: document.documentElement.classList.contains('yr-wait'),
  };
})()`;
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p / 100 * s.length))] : 0; };
const problems = [];
await send('Page.enable'); await send('Runtime.enable');
await send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
const media = reduce => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
const open = async (extra = '') => {
  await send('Emulation.setCPUThrottlingRate', { rate: CPU });
  const loaded = tab.once('Page.loadEventFired');
  await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'sw=' + Date.now() + extra });
  await loaded; await ev('document.fonts.ready.then(() => 1)');
};
const years = async () => ev(`[...document.querySelectorAll('nav.ys a[data-year]')].map(a => a.dataset.year)`);
// To the switcher, as a person would: touch it (the year code and the past years load on intent).
const ready = async () => {
  await ev(`document.querySelector('.block.year').scrollIntoView({ block: 'start' }); scrollBy(0, -8); 1`);
  await sleep(3000);   // the draw-in plays and settles
  await ev(`document.querySelector('nav.ys').dispatchEvent(new PointerEvent('pointerenter')); 1`);
  await sleep(2500);   // years.js and the fragments (low priority)
};
const click = y => ev(`document.querySelector('nav.ys a[data-year="${y}"]').click(), 1`);
const check = async (label, y, cur, base) => {
  const s = await ev(STATE);
  const want = String(y), q = y === cur ? null : want;
  if (s.year !== want) problems.push(`${label}: ringed year ${s.year}, not ${want}`);
  if (s.heading !== want) problems.push(`${label}: heading says ${s.heading}`);
  if (s.url !== q) problems.push(`${label}: ?year= is ${s.url}, not ${q}`);
  if (!s.said.includes(want) && label !== 'load') problems.push(`${label}: live region says "${s.said}"`);
  if (s.layers) problems.push(`${label}: ${s.layers} layer(s) left behind: ${await ev(`[...document.querySelectorAll('.dl')].map(l => l.className + ' ' + (l.previousElementSibling?.getAttribute('aria-label') || '?').slice(0, 24) + (l.previousElementSibling?.isConnected ? '' : ' (detached)') + ' ' + [...l.querySelectorAll('*')].flatMap(e => e.getAnimations()).map(a => a.playState).join('/').slice(0, 40)).join('; ')`)}`);
  if (s.hidden) problems.push(`${label}: ${s.hidden} SVG(s) left hidden`);
  if (s.undrawn) problems.push(`${label}: ${s.undrawn} chart(s) on screen not drawn`);
  if (s.wait) problems.push(`${label}: the page still waits for the year (yr-wait)`);
  if (base && s.slots !== base.slots) problems.push(`${label}: the slots changed: ${s.slots}`);
  if (base && s.boxes !== base.boxes) problems.push(`${label}: a tile moved or resized`);
  if (VERBOSE) console.log(`  ${label}: ${JSON.stringify({ ...s, boxes: undefined, slots: undefined })}`);
  return s;
};
// The tiles' numbers as the real SVGs show them: slot -> key -> the first number in the text.
// (a clock time as minutes on its face, so the old, new and in-between read alike)
const FIRST = `const first = t => { const m = /\\d+(?:\\.\\d+)?/.exec(t.replace(/(\\d+):(\\d+)/, (x, h, mi) => String(+h * 60 + +mi))); return m ? +m[0] : null; };`;
const NUMS = `(() => { ${FIRST} const o = {}; for (const f of document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')) for (const t of f.querySelectorAll('svg.tile-svg > g.labels > text[data-k]')) { const v = first(t.textContent); if (v != null) (o[f.dataset.slot] ||= {})[t.dataset.k] = v; } return o; })()`;
// Mid-switch: the counting copies' numbers, and how many keyed mark copies are mid-transform.
const MID = `(() => { ${FIRST} const nums = [], moving = []; for (const L of document.querySelectorAll('.block.numbers .dl-sw')) { const slot = L.closest('figure')?.dataset.slot;
  for (const t of L.querySelectorAll('g.labels > text[data-k]')) { const v = first(t.textContent); if (v != null) nums.push([slot, t.dataset.k, v]); }
  for (const c of L.children) if (c.querySelector('g.tw')) { const tr = getComputedStyle(c).transform; if (tr && tr !== 'none' && !/^matrix\\(1, 0, 0, 1, 0, 0\\)$/.test(tr)) moving.push(slot + ':' + c.querySelector('g.tw').dataset.k); } }
  return { nums, moving }; })()`;
const arm = () => ev('(() => { const F = window.__sw; F.deltas = []; F.props = []; F.inside = 0; F.off = []; F.made = 0; F.moves = 0; F.on = true; return 1; })()');
const disarm = () => ev('(() => { const F = window.__sw; F.on = false; return { deltas: F.deltas, props: [...new Set(F.props)], inside: F.inside, off: [...new Set(F.off)], made: F.made, moves: F.moves }; })()');

// 1-3. Switches, with motion.
await media(false);
await open();
const Y = (await years()).map(Number), cur = Number(await ev(`document.querySelector('.block.year').dataset.current`));
if (Y.length < 2) { console.log('one year only: nothing to switch'); process.exit(0); }
await ready();
const base = await ev(STATE);
const past = Y.filter(y => y !== cur).sort((a, b) => b - a);
const all = [], worsts = [];
// A switch as measured: from the click through the motion (1.6 s); then the page settles and,
// idle, readies the next switches (years.js prepare) before the next click, as a person's pace.
const measured = async (label, y, b, between = 4000) => { await arm(); await click(y); await sleep(1600); const r = await disarm(); all.push(...r.deltas); worsts.push(Math.max(0, ...r.deltas));
  if (VERBOSE) console.log(`  ${label}: frames ${r.deltas.length}, worst ${Math.round(Math.max(...r.deltas))} ms, first ${r.deltas.slice(0, 8).map(Math.round).join(' ')}`); await sleep(between - 1600); await check(label, y, cur, b); return r; };
const verdict = (label, r) => {
  if (r.inside) problems.push(`${label}: ${r.inside} animation(s) inside a chart SVG`);
  for (const p of r.props) problems.push(`${label}: a switch animates ${p} (only transform and opacity are composited)`);
  for (const o of r.off.slice(0, 3)) problems.push(`${label}: animating off screen: ${o}`);
};
let made = 0;
for (const y of [...past, cur]) { const r = await measured(`switch to ${y}`, y, base); verdict(`switch to ${y}`, r); made += r.made; }
// an interrupt: on to the oldest year, and half-way there, back to the current one
await arm();
await click(past[past.length - 1]); await sleep(280); await click(past[0]); await sleep(240); await click(cur); await sleep(2400);
let r = await disarm(); verdict('interrupted', r);
await check('interrupted twice', cur, cur, base);
if (!made) problems.push('no animations during the switches');
// with the tiles on screen
await ev(`document.querySelector('.block.numbers').scrollIntoView({ block: 'start' }); 1`); await sleep(3500);
const base2 = await ev(STATE);
await sleep(2500);   // the tiles' own draw-in is over and the page idle again
for (const y of [past[0], cur]) verdict(`tiles, ${y}`, await measured(`tiles, switch to ${y}`, y, base2));
// 4. the tiles tween: sampled a few times mid-switch (from the click: the slots start a frame or so apart)
{
  const before = await ev(NUMS), y = past[past.length - 1], mids = [];
  await click(y);
  for (const t of [90, 160, 230]) { await sleep(t - (mids.length ? [90, 160, 230][mids.length - 1] : 0)); mids.push(await ev(MID)); }
  await sleep(2600); await check(`tiles tween to ${y}`, y, cur, base2);
  const after = await ev(NUMS);
  let between = 0, changed = 0;
  for (const [slot, ks] of Object.entries(after)) for (const [k, b] of Object.entries(ks)) {
    const a = before[slot]?.[k]; if (a == null || a === b) continue; changed++;
    if (mids.some(m => m.nums.some(([s2, k2, v]) => s2 === slot && k2 === k && v > Math.min(a, b) && v < Math.max(a, b)))) between++;
  }
  const moving = new Set(mids.flatMap(m => m.moving));
  if (VERBOSE) console.log(`  tiles tween: ${between} of ${changed} changed numbers seen in between; ${moving.size} keyed marks moving: ${[...moving].slice(0, 12).join(' ')}`);
  if (changed && between < Math.min(3, changed)) problems.push(`tiles tween: only ${between} of ${changed} changed numbers were seen counting (in between) mid-switch`);
  if (moving.size < 3) problems.push(`tiles tween: only ${moving.size} keyed mark(s) seen moving mid-switch`);
  await click(cur); await sleep(3000);
}
// the value axes don't move between years
{
  const AXIS = `JSON.stringify([...document.querySelectorAll('figure[data-slot=hcp] svg.chart, figure[data-slot=every] svg.chart, figure[data-slot=drive] svg.tile-svg')].filter(s => s.getClientRects().length).map(s => [s.closest('figure').dataset.slot, [...s.querySelectorAll('g.labels > text.axis')].filter(t => /^\\d+$/.test(t.textContent)).map(t => t.textContent + '@' + t.getAttribute('x') + ',' + t.getAttribute('y')).join(' ')]))`;
  await ev(`document.querySelector('.block.year').scrollIntoView({ block: 'start' }); scrollBy(0, -8); 1`); await sleep(2000);
  const a0 = await ev(AXIS); await click(past[past.length - 1]); await sleep(3000);
  const a1 = await ev(AXIS);
  if (VERBOSE) console.log(`  axis: ${a0.slice(0, 160)}`);
  if (a0 !== a1) problems.push(`axis: the value axis differs between ${cur} and ${past[past.length - 1]}: ${a0.slice(0, 120)} vs ${a1.slice(0, 120)}`);
  if (!/\d@/.test(a0)) problems.push('axis: no value-axis labels found');
  await click(cur); await sleep(3000);
}
// Putting (2026-12-15, two forms 2026-12-16): a year with first-putt distances shows the Distance x
// putts scatter (data-id v), whose axes stay still through a switch between
// scatter years (one scale, the same strokes every year) and whose dots, which have no counterpart in
// another year, only cross-fade (opacity, never a transform). A year without enough distances shows
// the 1 / 2 / 3+ putt shares (data-id shares): three bars and three percentages that add up to 100,
// with the flag in its hole drawn at the bar end (the same drawing every year). A switch between the
// two forms cross-fades the tile whole (no transform); only a switch between two shares years tweens.
if (await ev(`!!document.querySelector('figure[data-slot=putts] svg.tile-svg')`)) {
  const PT = `(() => { const s = document.querySelector('figure[data-slot=putts] svg.tile-svg'); return JSON.stringify({ id: s.dataset.id, axis: [...s.querySelectorAll('g.labels > text.axis')].map(t => t.textContent + '@' + t.getAttribute('x') + ',' + t.getAttribute('y')).join(' '),
    curve: [...s.querySelectorAll(':scope > g.pen > path')].map(p => p.getAttribute('d')).join('').length, dots: s.querySelectorAll('g.dots circle').length,
    bars: s.querySelectorAll('g.pen > g.tw[data-k^="pr:"]').length, pcts: [...s.querySelectorAll('g.labels > text[data-k^="pp:"]')].map(t => t.textContent), flag: s.querySelector('g.wcp')?.innerHTML.length || 0 }); })()`;
  await ev(`document.querySelector('figure[data-slot=putts]').scrollIntoView({ block: 'center' }); 1`); await sleep(2500);
  const yrs = [cur, ...past], seen = [];
  let was = JSON.parse(await ev(PT)).id;
  for (const y of yrs.slice(1).concat(cur)) {
    await click(y); await sleep(200);
    const to = await ev(`document.querySelector('figure[data-slot=putts] svg.tile-svg')?.dataset.id`);
    const moved = await ev(`(() => { const L = document.querySelector('figure[data-slot=putts] .dl-sw'); if (!L) return -1; return [L, ...L.querySelectorAll('*')].flatMap(e => e.getAnimations()).filter(a => a.effect.target?.querySelector?.(':scope > svg > g.pen') && a.effect.getKeyframes().some(k => k.transform && k.transform !== 'none')).length; })()`);   // (pencil copies; numbers slide as they count)
    if (moved > 0 && !(was === 'shares' && to === 'shares')) problems.push(`putts: ${moved} mark(s) moved by a transform switching to ${y} (${was} to ${to}: only two shares years tween; the dots cross-fade, the axes and curve stay still)`);
    await sleep(2800); const v = JSON.parse(await ev(PT)); seen.push([y, v]); was = v.id;
  }
  if (VERBOSE) console.log(`  putts: ${seen.map(([y, v]) => v.id === 'shares' ? `${y} shares ${v.pcts.join('/')}` : `${y} ${v.dots} dots`).join(', ')}`);
  const sc = seen.filter(([, v]) => v.id !== 'shares');
  for (const [y, v] of sc) if (v.axis !== sc[0][1].axis || v.curve !== sc[0][1].curve) problems.push(`putts: the scatter's axes differ in ${y}`);
  for (const [y, v] of seen) if (v.id === 'shares' && (v.bars !== 3 || v.pcts.length !== 3 || !v.pcts.every(t => /^\d+%$/.test(t)))) problems.push(`putts: ${y}'s shares show ${v.bars} bars and ${v.pcts.join(', ') || 'no percentages'}`);
  if (!seen.some(([, v]) => v.dots > 0 || v.id === 'shares')) problems.push('putts: no year shows any putts');
  // the shares add up to 100, and the flag in its hole (watercolour, outside g.pen) is the same drawing every shares year
  const sh = seen.filter(([, v]) => v.id === 'shares');
  for (const [y, v] of sh) if (v.pcts.reduce((a, t) => a + parseInt(t, 10), 0) !== 100) problems.push(`putts: ${y}'s shares add up to ${v.pcts.join(' + ')}, not 100`);
  for (const [y, v] of sh) if (!v.flag || v.flag !== sh[0][1].flag) problems.push(`putts: ${y}'s flag drawing is ${v.flag ? 'not the same as other years\'' : 'missing'}`);
}
// 5. reading order, and the tiles off screen waiting for the scroll
{
  await ev(`document.querySelector('.block.numbers').scrollIntoView({ block: 'start' }); 1`); await sleep(2500);
  await click(past[0]); await sleep(260);
  const starts = await ev(`[...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')].map(f => { const L = f.querySelector('.dl-sw'); if (!L) return null; const r = f.getBoundingClientRect();
    const t = Math.min(...[L, ...L.querySelectorAll('*')].flatMap(e => e.getAnimations()).map(a => a.startTime + a.effect.getTiming().delay)); return [f.dataset.slot, r.top, r.left, t]; }).filter(Boolean)`);
  starts.sort((a, b) => (Math.abs(a[1] - b[1]) > 8 ? a[1] - b[1] : a[2] - b[2]));
  for (let i = 1; i < starts.length; i++) if (starts[i][3] < starts[i - 1][3] - 4) problems.push(`reading order: ${starts[i][0]} starts before ${starts[i - 1][0]} (${Math.round(starts[i][3] - starts[i - 1][3])} ms)`);
  const spread = starts.length > 1 ? starts[starts.length - 1][3] - starts[0][3] : 0;
  if (VERBOSE) console.log(`  reading order: ${starts.map(x => `${x[0]}+${Math.round(x[3] - starts[0][3])}`).join(' ')}`);
  if (starts.length > 2 && (spread < 30 || spread > 300)) problems.push(`reading order: the tiles on screen start over ${Math.round(spread)} ms (want 30-300)`);
  if (starts.length < 2) problems.push(`reading order: only ${starts.length} tile(s) switching on screen`);
  await sleep(2500); await click(cur); await sleep(3000);
  // off screen: switch with "The year" on screen, the tiles below
  await ev(`document.querySelector('.block.year').scrollIntoView({ block: 'start' }); scrollBy(0, -8); 1`); await sleep(2000);
  const off = await ev(`[...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')].filter(f => f.getBoundingClientRect().top > innerHeight).map(f => f.dataset.slot)`);
  const held0 = await ev(NUMS);
  await click(past[0]); await sleep(2500);
  const held = await ev(NUMS);
  const pick = (o, slots) => JSON.stringify(Object.fromEntries(slots.map(k => [k, o[k]])));
  if (pick(held, off) !== pick(held0, off)) problems.push(`scroll: a tile off screen changed before it was seen: ${off.filter(k => JSON.stringify(held[k]) !== JSON.stringify(held0[k])).join(' ')}`);
  await ev(`document.querySelector('.block.numbers').scrollIntoView({ block: 'start' }); 1`);
  const mids = []; for (const t of [120, 90, 90]) { await sleep(t); mids.push(await ev(MID)); }
  await sleep(2600);
  await check('scrolled to the tiles', past[0], cur, base2);
  const fin = await ev(NUMS);
  let moved = 0, counted = 0;
  for (const slot of off) for (const [k, b] of Object.entries(fin[slot] || {})) { const a = held[slot]?.[k]; if (a == null || a === b) continue; moved++; if (mids.some(m => m.nums.some(([s2, k2, v]) => s2 === slot && k2 === k && v > Math.min(a, b) && v < Math.max(a, b)))) counted++; }
  if (VERBOSE) console.log(`  scroll: ${off.length} tiles off screen held their year; on scrolling in, ${counted} of ${moved} changed numbers seen counting`);
  if (off.length && !moved) problems.push(`scroll: the tiles that were off screen never changed to ${past[0]}`);
  if (moved && !counted) problems.push(`scroll: the tiles coming into view changed without counting`);
  await click(cur); await sleep(3000);
  // a held tile peeking onto the screen, switched again, then back to the year it showed
  if (past.length > 1) {
    await ev(`document.querySelector('.block.year').scrollIntoView({ block: 'start' }); scrollBy(0, -8); 1`); await sleep(2000);
    const slot = (await ev(`[...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')].filter(f => f.getBoundingClientRect().top > innerHeight).map(f => f.dataset.slot)`)).pop();
    if (slot) {
      const TILE = `(() => { const s = document.querySelector('.tiles > figure[data-slot="${slot}"] svg.tile-svg'); return { label: s.getAttribute('aria-label'), nums: [...s.querySelectorAll('g.labels > text[data-k]')].map(t => t.textContent).join(' | ') }; })()`;
      const home0 = await ev(TILE);
      await click(past[0]); await sleep(1500);
      await ev(`(() => { const s = document.querySelector('.tiles > figure[data-slot="${slot}"] svg.tile-svg'); scrollBy(0, s.getBoundingClientRect().top - innerHeight + 30); return 1; })()`); await sleep(600);
      await click(past[1]); await sleep(2500);
      await ev(`document.querySelector('.tiles > figure[data-slot="${slot}"]').scrollIntoView({ block: 'center' }); 1`); await sleep(2500);
      await click(cur); await sleep(2500);
      await ev(`document.querySelector('.tiles > figure[data-slot="${slot}"]').scrollIntoView({ block: 'center' }); 1`); await sleep(3000);
      const back = await ev(TILE);
      if (VERBOSE) console.log(`  peek: ${slot} back on ${cur}: ${back.label.slice(0, 48)}`);
      if (back.label !== home0.label || back.nums !== home0.nums) problems.push(`peek: ${slot} shows "${back.label.slice(0, 50)}" after switching back to ${cur} (a stale wait morphed it to an older year)`);
      await check('peek, back', cur, cur, null);
    }
  }
}
// 7. The sticky year bar: a switch while it's stuck over the tiles
{
  const BAR = `(() => { const b = document.querySelector('.block.year > .yh'), r = b.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), stuck: b.classList.contains('stuck'), stickTop: Math.round(parseFloat(getComputedStyle(b).top) || 0), y: Math.round(scrollY) }; })()`;
  // a shorter screen (a phone in landscape, or with its keyboard up): the tiles end the page, and
  // at 844 px it can't scroll far enough to put a row under the bar
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: 520, deviceScaleFactor: 3, mobile: true }); await sleep(800);
  // the first row of tiles just under the bar (their bottoms 2 px above its bottom), the rest below it
  await ev(`(() => { const b = document.querySelector('.block.year > .yh'), t = document.querySelector('.block.numbers .tiles > figure[data-slot]'); scrollBy(0, t.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom + 2 + Math.max(0, b.getBoundingClientRect().top - (parseFloat(getComputedStyle(b).top) || 0))); return 1; })()`);
  await sleep(2500);
  const b0 = await ev(BAR);
  const under = await ev(`(() => { const c = document.querySelector('.block.year > .yh').getBoundingClientRect().bottom; return [...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')].filter(f => { const r = f.getBoundingClientRect(); return r.bottom <= c && r.bottom > 0; }).map(f => f.dataset.slot); })()`);
  const shown = await ev(`(() => { const c = document.querySelector('.block.year > .yh').getBoundingClientRect().bottom; return [...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')].filter(f => { const r = f.getBoundingClientRect(); return r.top >= c && r.bottom < innerHeight; }).map(f => f.dataset.slot); })()`);
  if (!b0.stuck || b0.top !== b0.stickTop) problems.push(`sticky: over the tiles the bar isn't stuck at the top (${JSON.stringify(b0)})`);
  if (!under.length) problems.push('sticky: no tile under the bar to test with');
  const n0 = await ev(NUMS);
  const rs = await measured('stuck, switch', past[0], null, 3000); verdict('stuck, switch', rs);
  const b1 = await ev(BAR), n1 = await ev(NUMS);
  if (b1.y !== b0.y) problems.push(`sticky: a switch while stuck moved the page (scrollY ${b0.y} → ${b1.y})`);
  if (b1.top !== b0.top || !b1.stuck) problems.push(`sticky: a switch while stuck moved the bar (${JSON.stringify(b0)} → ${JSON.stringify(b1)})`);
  const same = k => JSON.stringify(n0[k]) === JSON.stringify(n1[k]);
  if (under.some(k => !same(k))) problems.push(`sticky: a tile under the bar changed before it was seen: ${under.filter(k => !same(k)).join(' ')}`);
  if (shown.length && shown.every(same)) problems.push(`sticky: no tile on screen below the bar changed (${shown.join(' ')})`);
  // scrolling up: the tiles come out from under the bar and count to the year shown
  await ev(`scrollBy(0, -Math.round(innerHeight * .3)); 1`);
  const mids = []; for (const t of [140, 90, 90]) { await sleep(t); mids.push(await ev(MID)); }
  await sleep(2600);
  const n2 = await ev(NUMS), b2 = await ev(BAR);
  let moved = 0, counted = 0;
  for (const slot of under) for (const [k, b] of Object.entries(n2[slot] || {})) { const a = n1[slot]?.[k]; if (a == null || a === b) continue; moved++; if (mids.some(m => m.nums.some(([s2, k2, v]) => s2 === slot && k2 === k && v > Math.min(a, b) && v < Math.max(a, b)))) counted++; }
  if (VERBOSE) console.log(`  sticky: bar ${JSON.stringify(b0)}; ${under.length} tile(s) under it held (${under.join(' ')}), ${shown.length} on screen morphed; scrolling up, ${counted} of ${moved} changed numbers seen counting; bar then ${JSON.stringify(b2)}`);
  if (under.length && !moved) problems.push(`sticky: the tiles under the bar never changed to ${past[0]} once out from under it`);
  if (moved && !counted) problems.push('sticky: the tiles coming out from under the bar changed without counting');
  await check('stuck, scrolled up', past[0], cur, null);
  await click(cur); await sleep(3000);
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 3, mobile: true }); await sleep(500);
}
const res = { frames: all.length, p50: +pct(all, 50).toFixed(1), p95: +pct(all, 95).toFixed(1), max: +Math.max(0, ...all).toFixed(1), worst: +pct(worsts, 50).toFixed(1), over33: all.filter(x => x > 33.4).length, over50: all.filter(x => x > 50).length };
console.log(JSON.stringify(res));
if (res.p95 > P95) problems.push(`frames: p95 ${res.p95} ms > ${P95} ms`);
if (res.worst > BUDGET) problems.push(`frames: the median switch's worst frame ${res.worst} ms > ${BUDGET} ms`);

// 6. Reduced motion: the old year fades off the new one, nothing moves. A ?year= link: that year from the start.
await media(true);
await open();
await ready();
await arm(); await click(past[0]); await sleep(600);
r = await disarm();
// (the old year fades off the new one; nothing moves)
for (const p of r.props) problems.push(`reduced motion: a switch animates ${p}`);
if (r.moves) problems.push(`reduced motion: ${r.moves} keyframe(s) move a copy (transform)`);
await check('reduced motion', past[0], cur);
await media(false);
for (const y of past) { await open(`&year=${y}`); await sleep(3500); await check('load', y, cur, base.slots ? { slots: base.slots, boxes: (await ev(STATE)).boxes } : null); }
await open('&year=1999'); await sleep(1500);
const bad = await ev(STATE);
if (bad.url !== null || bad.year !== String(cur) || bad.wait) problems.push(`an unknown ?year= isn't dropped: ${JSON.stringify(bad)}`);

await browser.close();   // also on every other exit (lib/tmpdir.mjs)
for (const l of logs) problems.push(`page error: ${l}`);
console.log(`\nswitches at ${CPU}x CPU, ${W} px: p95 ${res.p95} ms (budget ${P95}), the median switch's worst frame ${res.worst} ms (budget ${BUDGET}; the worst of all ${res.max} ms)`);
for (const p of problems) console.log('  FAIL ' + p);
console.log(problems.length ? `${problems.length} problem(s)` : 'ok');
process.exit(problems.length ? 1 : 0);
