#!/usr/bin/env node
// The featured round drawn live (2026-12-16): its holes have no rendered stills; the page shows each
// hole's pencil sketch at once and paints the 3D overview over it (golf.js, hole3d.js still()).
//
//   node engine/test/featured-live-check.mjs <page url> [--shots <dir>]
//
// With WebGL (SwiftShader): every featured hole (.block.holes .holecard[data-hole]) is a sketch-first
// card (.past, no <picture class="still">), and each gets its painted overview (img.snap, .painted)
// with the callouts showing. Without WebGL (--disable-3d-apis): the sketches stay, nothing is
// painted, and the play buttons are hidden (.no3d). --shots <dir>: screenshots of the holes block
// at 390 and 1280 px, light and dark, once painted (holes-<width>-<theme>.png).
// Also (review of part 2): opened on an earlier round (?round=), the home holes aren't painted
// while they're out of the page, and come back painted at full size; with rounds.js loaded, a
// theme switch repaints each home hole once; a hole open live stays live through a theme switch
// and every hole is repainted in the new palette, after two quick switches too;
// a tap while the overviews paint starts its flyover (layout-check found it closed by a paint).
// Loads emulate reduced motion except one (the fade path). Save-Data isn't emulated (golf.js's
// frugal path skips painting before it starts: the sketch until a tap).
// Exit 1 on any failure. Background priority (lib/browser.mjs politely); about a minute.
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../lib/browser.mjs';

const url = process.argv[2];
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
if (!url || url.startsWith('--')) { console.error('usage: featured-live-check.mjs <page url> [--shots <dir>]'); process.exit(2); }
const shots = arg('--shots');
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FIGS = `[...document.querySelectorAll('.block.holes .holecard[data-hole]')]`;
const state = `(${FIGS}).map(f => ({ past: f.classList.contains('past'), still: !!f.querySelector('picture.still'), sketch: !!f.querySelector('svg.sketch'),
  snap: !!f.querySelector('img.snap'), painted: f.classList.contains('painted'), no3d: f.classList.contains('no3d'),
  play: !!f.querySelector('.go3d') && getComputedStyle(f.querySelector('.go3d')).display !== 'none',
  notes: getComputedStyle(f.querySelector('.notes')).visibility }))`;

async function load(tab, width, theme, { reduce = true, query = '' } = {}) {
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 2, mobile: width < 700 });
  await media(tab, theme, reduce);
  await tab.send('Page.navigate', { url: `${url}${url.includes('?') ? '&' : '?'}${query}v=${Date.now()}` });
  for (let i = 0; i < 100 && await tab.ev('document.readyState') !== 'complete'; i++) await sleep(100);
  await tab.ev(`document.querySelector('.block.holes')?.scrollIntoView({ block: 'center' })`);
}
const media = (tab, theme, reduce = true) => tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
const waitFor = async (tab, expr, ms) => { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(250)) if (await tab.ev(expr)) return true; return false; };

// 1. With WebGL
{
  const browser = await launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const tab = await browser.tab();
    await load(tab, 1280, 'light');
    const s0 = await tab.ev(state);
    check('the featured round has 3D holes', s0?.length > 0, JSON.stringify(s0));
    check('each is sketch-first: .past, a pencil sketch, no <picture> still', s0?.every(f => f.past && f.sketch && !f.still), JSON.stringify(s0));
    const done = await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000);
    const s1 = await tab.ev(state);
    check('each gets its painted 3D overview over the sketch (img.snap, .painted)', done, JSON.stringify(s1));
    check('with its callouts showing and its play button', s1?.every(f => f.notes === 'visible' && f.play), JSON.stringify(s1));
    // the fade path (no reduced motion)
    await load(tab, 1280, 'light', { reduce: false });
    check('without reduced motion too: painted (after the fade)', await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000));

    // Opened on an earlier round: the home holes are detached; back on the latest round they're
    // painted at full size, never a 1 px paint marked painted.
    const prev = await tab.ev(`(async () => { const nav = document.querySelector('.rp'); if (!nav) return null; const ix = await (await fetch(nav.dataset.index)).json(); return ix.rounds[ix.at - 1]?.id || null; })()`);
    if (!prev) check('an earlier round to open (?round=)', false, 'no rounds index or no earlier round');
    else {
      await load(tab, 1280, 'light', { query: `round=${encodeURIComponent(prev)}&` });
      await waitFor(tab, `document.documentElement.dataset.round === ${JSON.stringify(prev)}`, 30000);
      await sleep(12000);   // golf.js's quiet-time work (the paint) has run by now
      await tab.ev(`(() => { const b = document.querySelector('.rp button[data-step="1"]'); b?.click(); return 1; })()`);
      await waitFor(tab, `!document.documentElement.dataset.round`, 20000);
      const SMALL = `(${FIGS}).filter(f => f.classList.contains('painted') && (f.querySelector('img.snap')?.naturalWidth || 0) < 100).length`;
      let small = 0; for (let i = 0; i < 20; i++) { small = Math.max(small, await tab.ev(SMALL)); await sleep(150); }
      check('?round= then back to the latest: no home hole painted at 1 px', small === 0, `${small} small`);
      const OKF = `(${FIGS}).every(f => f.classList.contains('live') || (f.classList.contains('painted') && f.querySelector('img.snap')?.naturalWidth >= 100))`;
      const full = await waitFor(tab, OKF, 90000);
      const sizes = () => tab.ev(`(${FIGS}).map(f => [f.classList.contains('live') ? 'live' : '', f.querySelector('img.snap')?.naturalWidth || 0].join(''))`);
      check('...and each home hole is painted at full size or open live', full, JSON.stringify(await sizes()));
    }

    // With rounds.js loaded, a theme switch repaints each home hole once.
    await load(tab, 1280, 'light');
    await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000);
    await tab.ev(`(() => { const nav = document.querySelector('.rp'); nav?.dispatchEvent(new Event('pointerenter')); return 1; })()`);
    check('rounds.js loaded (on intent)', await waitFor(tab, `document.querySelector('.rp')?.dataset.ready === '1'`, 20000));
    await tab.ev(`(() => { window.__srcs = new Map(); for (const f of ${FIGS}) { const img = f.querySelector('img.snap'); window.__srcs.set(f, 0); new MutationObserver(() => window.__srcs.set(f, window.__srcs.get(f) + 1)).observe(img, { attributes: true, attributeFilter: ['src'] }); } return 1; })()`);
    await media(tab, 'dark');
    await waitFor(tab, `(${FIGS}).every(f => (f.dataset.painted || '').startsWith('d'))`, 90000);
    await sleep(2500);   // a second repaint, if any, would land by now
    const counts = await tab.ev(`[...window.__srcs.values()]`);
    check('a theme switch (rounds.js loaded) repaints each home hole once', counts?.length > 0 && counts.every(c => c === 1), JSON.stringify(counts));

    // A hole open live stays live through a theme switch.
    await load(tab, 1280, 'light');
    await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000);
    await tab.ev(`(() => { const f = (${FIGS})[0]; f.scrollIntoView({ block: 'center' }); return 1; })()`);
    const live = await waitFor(tab, `(${FIGS})[0].classList.contains('live')`, 30000) || (await tab.ev(`(() => { (${FIGS})[0].querySelector('.go3d').click(); return 1; })()`), await waitFor(tab, `(${FIGS})[0].classList.contains('live')`, 30000));
    await media(tab, 'dark');
    // the live hole is closed, every overview repainted in the dark palette (the other holes too:
    // 2026-12-16, they kept the light one while a hole was live), then the hole reopens, resting
    const back = await waitFor(tab, `(${FIGS})[0].classList.contains('live') && (${FIGS}).every(f => (f.dataset.painted || '').startsWith('d'))`, 60000);
    const painted = await tab.ev(`(${FIGS}).map(f => (f.classList.contains('live') ? 'live ' : '') + (f.dataset.painted || '-'))`);
    check('a hole open live stays live through a theme switch', live && await tab.ev(`(${FIGS})[0].classList.contains('live')`), `live before: ${live}`);
    check('...and every hole\'s overview is repainted in the new palette', back, JSON.stringify(painted));
    await media(tab, 'light');

    // Two switches in quick succession while a hole is live (review, 2026-12-16: the second one's
    // repaint was dropped behind the reopen, leaving an overview in the first switch's palette).
    for (const gap of [500, 2500]) {
      await load(tab, 1280, 'light');
      await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000);
      await tab.ev(`(() => { (${FIGS})[0].scrollIntoView({ block: 'center' }); return 1; })()`);
      await waitFor(tab, `(${FIGS})[0].classList.contains('live')`, 30000);
      await media(tab, 'dark'); await sleep(gap); await media(tab, 'light');
      const END = `(${FIGS})[0].classList.contains('live') && (${FIGS}).every(f => (f.dataset.painted || '').startsWith('l'))`;
      const ok = await waitFor(tab, END, 90000) && (await sleep(3000), await tab.ev(END));
      const got = await tab.ev(`(${FIGS}).map(f => (f.classList.contains('live') ? 'live ' : '') + (f.dataset.painted || '-'))`);
      check(`two switches ${gap} ms apart: every overview in the last palette, the hole live again`, ok, JSON.stringify(got));
    }

    // A tap while the overviews are still being painted: the flyover starts (a paint would close it).
    await load(tab, 1280, 'light');
    await tab.ev(`(() => { const f = (${FIGS})[0]; f.scrollIntoView({ block: 'center' }); f.querySelector('.go3d').click(); return 1; })()`);
    check('a tap while the overviews paint: its flyover starts and stays', await waitFor(tab, `(${FIGS})[0].classList.contains('flying')`, 30000)
      && (await sleep(3000), await tab.ev(`(${FIGS})[0].classList.contains('live')`)));

    if (shots) for (const width of [390, 1280]) for (const theme of ['light', 'dark']) {
      await load(tab, width, theme);
      const ok = await waitFor(tab, `(${state}).every(f => f.painted && f.snap)`, 90000);
      await sleep(400);
      const r = await tab.ev(`(() => { const b = document.querySelector('.block.holes').getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; })()`);
      const shot = await tab.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 } });
      const f = path.join(shots, `holes-${width}-${theme}.png`);
      fs.writeFileSync(f, Buffer.from(shot.result.data, 'base64'));
      check(`screenshot ${width} ${theme} (painted first)`, ok && fs.statSync(f).size > 10000, f);
    }
  } finally { await browser.close(); }
}

// 2. Without WebGL
{
  const browser = await launch({ args: ['--disable-3d-apis', '--disable-webgl', '--disable-gpu'] });
  try {
    const tab = await browser.tab();
    await load(tab, 1280, 'light');
    const marked = await waitFor(tab, `(${state}).every(f => f.no3d)`, 30000);
    const s = await tab.ev(state);
    check('no WebGL: the holes are marked no3d', marked, JSON.stringify(s));
    check('no WebGL: each keeps its pencil sketch, nothing painted, no play button', s?.every(f => f.sketch && !f.snap && !f.painted && !f.play), JSON.stringify(s));
  } finally { await browser.close(); }
}
console.log(failed ? `${failed} failed` : 'featured-live-check: all passed');
process.exit(failed ? 1 : 0);
