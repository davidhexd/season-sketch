#!/usr/bin/env node
// Layout check for the page: loads a built page in headless Chrome at several widths and reports
// text that overlaps other text, text outside its own chart or tile, HTML text that's cut off
// (ellipsis or overflow), and tiles whose drawing spills into a neighbour. Exit 1 on problems.
//   node engine/test/layout-check.mjs <url> [<url> ...] [<widths, e.g. 390,820> | all]
// e.g. http://127.0.0.1:8766/ "http://127.0.0.1:8766/?year=2025". Several URLs share one
// run and one browser (a per-round sweep is one launch, not one per round); each URL's report
// is headed "== <url>" when there's more than one.
// By default, the widths where golf.css changes layout and those around them: phones (360, 390,
// 430), each side of the 640, 700 and 1100 px breakpoints, a foldable (884, also a flyover
// width), the 1240 px card cap and a wide desktop. "all" (for integration, or on demand) adds
// 480-1024 px in 32 px steps and the common foldables (673, 717, 768).
// Widths run in a few tabs of one headless Chrome (lib/browser.mjs; GOLF_CHECK_CONCURRENCY,
// default 2), each tab reused for its next width; the report prints in width order.
import { launch, each, concurrency } from '../lib/browser.mjs';
const urls = process.argv.slice(2).filter(a => /^https?:/.test(a)), widthsArg = process.argv.slice(2).find(a => !/^https?:/.test(a)) || 'default';
if (!urls.length) { console.error('usage: layout-check.mjs <url> [<url> ...] [<widths> | all]'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Widths that keep full motion: the page loads with its draw-in and the flyover plays, sampled
// after fixed waits as people see it. Every other width loads under prefers-reduced-motion:
// reduce, which draws everything finished at once (the slots are held, so the layout is the
// same), and is sampled as soon as it has settled.
const FULL_MOTION = new Set([390, 884]);
// Settled: loaded, fonts and images ready, two frames painted, then no DOM change for 150 ms
// (capped at 3 s, as the live clock may tick).
const SETTLE = `(async () => {
  if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true }));
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.complete ? 0 : i.decode().catch(() => 0)));
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await new Promise(r => { let t = setTimeout(done, 150); const cap = setTimeout(done, 3000), mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(done, 150); });
    function done() { mo.disconnect(); clearTimeout(t); clearTimeout(cap); r(); }
    mo.observe(document, { subtree: true, childList: true, attributes: true, characterData: true }); });
  return true; })()`;
const CHECK = `(() => {
  const out = [], name = el => (el.closest('figure')?.querySelector('figcaption')?.textContent || el.closest('section')?.querySelector('h2')?.textContent || '?').trim().slice(0, 30);
  const R = el => el.getBoundingClientRect(), area = r => Math.max(0, r.width) * Math.max(0, r.height);
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  for (const svg of document.querySelectorAll('svg.chart, svg.tile-svg, svg.course')) {
    if (!svg.getClientRects().length) continue;
    const box = R(svg.closest('figure') || svg), texts = [...svg.querySelectorAll('text')].filter(x => x.textContent.trim());
    for (const tx of texts) { const r = R(tx); if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) out.push(['outside', name(svg), tx.textContent.trim()]); }
    for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
      const a = R(texts[i]), b = R(texts[j]), o = inter(a, b);
      if (o > .12 * Math.min(area(a), area(b))) out.push(['overlap', name(svg), texts[i].textContent.trim() + ' / ' + texts[j].textContent.trim()]);
    }
  }
  // Selection outlines: with each element selected, its marks and labels sit
  // inside the outline with at least 3 px on every side, left and right (and top and bottom)
  // margins within 3 px of each other.
  for (const svg of document.querySelectorAll('svg.tile-svg, svg.chart')) {
    if (!svg.getClientRects().length) continue;
    const nm = (svg.closest('figure') && svg.closest('figure').querySelector('figcaption') ? svg.closest('figure').querySelector('figcaption').textContent : '?').trim().slice(0, 24);
    const ctm = svg.getScreenCTM(); if (!ctm) continue;
    const marks = [...svg.querySelectorAll('text, g.pen > *, circle:not(.hit), ellipse, path, polyline, polygon, line, rect:not(.hit)')]
      .filter(el => !el.closest('.hit') && !/grid/.test(el.getAttribute('class') || '') && el.getClientRects().length).map(el => el.getBoundingClientRect()).filter(r => r.width > .1 || r.height > .1);
    for (const rc of svg.querySelectorAll('rect.hit')) {
      if (!rc.dataset.ox) { out.push(['selection', nm, 'not fitted']); continue; }
      rc.classList.add('on');
      const p0 = new DOMPoint(+rc.dataset.ox, +rc.dataset.oy).matrixTransform(ctm), p1 = new DOMPoint(+rc.dataset.ox + +rc.dataset.ow, +rc.dataset.oy + +rc.dataset.oh).matrixTransform(ctm);
      const c = { l: Math.min(p0.x, p1.x), t: Math.min(p0.y, p1.y), r: Math.max(p0.x, p1.x), b: Math.max(p0.y, p1.y) }, ca = (c.r - c.l) * (c.b - c.t);
      let u = null;
      for (const m of marks) {
        const ma = Math.max(1e-6, m.width * m.height), ix = Math.max(0, Math.min(m.right, c.r) - Math.max(m.left, c.l)), iy = Math.max(0, Math.min(m.bottom, c.b) - Math.max(m.top, c.t));
        const inside = (m.width < .5 || m.height < .5) ? (m.left >= c.l - 1 && m.right <= c.r + 1 && m.top >= c.t - 1 && m.bottom <= c.b + 1) : ix * iy / ma >= .7;
        if (!inside || ma > ca * 4) continue;
        u = u ? { l: Math.min(u.l, m.left), t: Math.min(u.t, m.top), r: Math.max(u.r, m.right), b: Math.max(u.b, m.bottom) } : { l: m.left, t: m.top, r: m.right, b: m.bottom };
      }
      const R2 = rc.getBoundingClientRect();
      rc.classList.remove('on');
      if (!u) continue;
      const L = u.l - R2.left, Rr = R2.right - u.r, T = u.t - R2.top, B = R2.bottom - u.b, lab = (rc.getAttribute('aria-label') || '').slice(0, 30);
      if (Math.min(L, Rr, T, B) < 3 - .5) out.push(['selection tight', nm, lab + ' margins ' + [L, Rr, T, B].map(v => v.toFixed(1)).join('/')]);
      else if (Math.abs(L - Rr) > 3 || Math.abs(T - B) > 3) out.push(['selection uneven', nm, lab + ' margins ' + [L, Rr, T, B].map(v => v.toFixed(1)).join('/')]);
    }
  }
  // Header A: the live clock's first stroke lines up with the course and the
  // date above it (within 1 px; checked whenever the clock is drawn, mid-write too), and each line
  // of the header is one line that stays inside its cell ("white", not "white tees", never wraps).
  {
    const w = document.querySelector('.hd-w'), course = w && w.querySelector('.hd-where'), when = w && w.querySelector('.hd-when');
    const textLeft = el => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().left; };
    if (course && when) {
      const c = textLeft(course);
      if (Math.abs(textLeft(when) - c) > 1) out.push(['header', 'date not flush with course', (textLeft(when) - c).toFixed(1) + ' px']);
      const ink = [...document.querySelectorAll('svg.pv g.graphite:not([mask]) path')].map(q => q.getBoundingClientRect()).filter(r => r.width || r.height);
      if (!ink.length) out.push(['header', 'clock', 'not drawn']);
      else { const d = Math.min(...ink.map(r => r.left)) - c; if (Math.abs(d) > 1) out.push(['header', 'clock not flush with course', d.toFixed(1) + ' px']); }
    }
    for (const cell of document.querySelectorAll('.hd-strip > div')) {
      const cr = cell.getBoundingClientRect();
      for (const el0 of cell.querySelectorAll('dt, .hd-big, .hd-note, .hd-where')) {
        const el = el0.querySelector(':scope > .rl-t') || el0;   // the Round label: its text (the arrow buttons are checked below)
        const r = document.createRange(); r.selectNodeContents(el);
        const lines = new Set([...r.getClientRects()].filter(x => x.width > .5).map(x => Math.round(x.top))), rr = r.getBoundingClientRect();
        if (lines.size > 1) out.push(['header', 'wraps', el.textContent.trim()]);
        if (rr.right > cr.right + 1) out.push(['header', 'outside its cell', el.textContent.trim()]);
      }
    }
    // The round picker: the two arrow buttons sit on the label's line (centred
    // within 1.5 px of its text), inside the Round cell, and each chevron sits centred in its box
    // (ink box within 0.2 px across, 0.1 px down, from the outline's centre: one SVG each).
    const t = document.querySelector('.hd-w dt .rl-t');
    // The label is always "Round", whichever round is shown: never "Last round".
    if (document.querySelector('.hd-w') && t?.textContent.trim() !== 'Round') out.push(['header', 'label is not "Round"', t ? t.textContent.trim() : 'missing']);
    if (t) {
      const tr = t.getBoundingClientRect(), cr = t.closest('.hd-strip > div').getBoundingClientRect();
      for (const b of document.querySelectorAll('.hd-w .rp-b')) {
        const br = b.getBoundingClientRect();
        if (Math.abs((br.top + br.bottom) / 2 - (tr.top + tr.bottom) / 2) > 1.5) out.push(['header', 'round button off the label line', ((br.top + br.bottom) / 2 - (tr.top + tr.bottom) / 2).toFixed(1) + ' px']);
        if (br.right > cr.right + 1) out.push(['header', 'round button outside its cell', b.getAttribute('aria-label')]);
        const p = b.querySelector('path'), q = b.querySelector('rect');
        if (p && q) {
          const c = el => { const bb = el.getBBox(), m = el.getScreenCTM(), a = new DOMPoint(bb.x, bb.y).matrixTransform(m), z = new DOMPoint(bb.x + bb.width, bb.y + bb.height).matrixTransform(m); return [(a.x + z.x) / 2, (a.y + z.y) / 2]; };
          const [px, py] = c(p), [qx, qy] = c(q);
          if (Math.abs(px - qx) > .2 || Math.abs(py - qy) > .1) out.push(['header', 'round button chevron off centre', (px - qx).toFixed(2) + ', ' + (py - qy).toFixed(2) + ' px']);
        }
      }
    }
  }
  // No sideways scroll (margins on the card): the page is never wider than the screen.
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(['page overflow', 'horizontal', document.documentElement.scrollWidth + ' > ' + innerWidth + ' px']);
  // Best and worst holes side by side: titles share a top, and so do the frames (a wrapped score
  // used to push one card's title and frame down).
  for (const pair of document.querySelectorAll('.holes .pair')) {
    const cards = [...pair.querySelectorAll(':scope > .holecard')].filter(c => c.getClientRects().length);
    if (cards.length < 2) continue;
    const [a, b] = cards, side = Math.abs(R(a).top - R(b).top) < 2 || R(a).right <= R(b).left + 1;
    if (!side) continue;
    const ta = R(a.querySelector('figcaption')).top, tb = R(b.querySelector('figcaption')).top;
    const fa = R(a.querySelector('.shot3d')).top, fb = R(b.querySelector('.shot3d')).top;
    if (Math.abs(ta - tb) > 1) out.push(['hole titles', 'not aligned', (ta - tb).toFixed(1) + ' px']);
    if (Math.abs(fa - fb) > 1) out.push(['hole frames', 'not aligned', (fa - fb).toFixed(1) + ' px']);
  }
  // Tiles (course names were cut off): no text shortened with an ellipsis,
  // none clipped by its tile's drawing, and no HTML text overflowing its box.
  for (const fig of document.querySelectorAll('figure.tile')) {
    if (!fig.getClientRects().length) continue;
    const nm = (fig.querySelector('figcaption')?.textContent || '?').trim().slice(0, 30);
    for (const sv of fig.querySelectorAll('svg')) {
      if (!sv.getClientRects().length) continue;
      const sb = R(sv);
      for (const tx of sv.querySelectorAll('text')) {
        const t = tx.textContent.trim(); if (!t) continue;
        if (/[^ ]…/.test(t)) out.push(['tile text shortened', nm, t]);
        const r = R(tx); if (r.width && (r.left < sb.left - 1 || r.right > sb.right + 1 || r.top < sb.top - 1 || r.bottom > sb.bottom + 1)) out.push(['tile text clipped', nm, t]);
      }
    }
    for (const el of fig.querySelectorAll('*')) {
      if (el.closest('svg') || el.closest('.vh')) continue;
      const t = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim(); if (!t) continue;
      if (/[^ ]…/.test(t)) out.push(['tile text shortened', nm, t]);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') out.push(['tile text overflow', nm, t.slice(0, 40)]);
    }
  }
  for (const el of document.querySelectorAll('.page *')) {
    if (el.closest('.vh') || !el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    if ((cs.textOverflow === 'ellipsis' || cs.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 1) out.push(['cut off', el.className || el.tagName, el.textContent.trim().slice(0, 40)]);
  }
  // Hole callouts: never over each other or past the picture's edge.
  for (const st of document.querySelectorAll('.shot3d')) {
    const box = R(st), ns = [...st.querySelectorAll('.notes .note')].filter(n => n.getClientRects().length && +(getComputedStyle(n).opacity) > .5);   // not ones fading out
    for (const n of ns) { const r = R(n); if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) out.push(['note outside', 'hole', n.textContent.trim()]); }
    // beside its point (review B1): the box within 40 px of the point, in the 390 px frame
    for (const n of ns) { const pt = (n.dataset.pt || '').split(',').map(Number); if (pt.length !== 2 || !pt.every(Number.isFinite)) continue;
      const r = R(n), px = box.left + pt[0] * box.width, py = box.top + pt[1] * box.height, dx = Math.max(r.left - px, 0, px - r.right), dy = Math.max(r.top - py, 0, py - r.bottom), d = Math.hypot(dx, dy) * 390 / box.width;
      if (d > 40 && n.style.opacity !== '0') out.push(['note far from its point', 'hole', n.textContent.trim() + ' ' + d.toFixed(0) + ' px']); }
    for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) if (inter(R(ns[i]), R(ns[j])) > 0) out.push(['note overlap', 'hole', ns[i].textContent.trim() + ' / ' + ns[j].textContent.trim()]);
  }
  // Grids fill whole rows: no empty cell beside a tile, no lone tile on the last row (on a foldable). Rows are grouped by top edge; each must span the grid's width.
  for (const grid of document.querySelectorAll('.tiles, .year-grid')) {
    if (!grid.getClientRects().length) continue;
    const g = R(grid), cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length, rows = new Map();
    for (const t of grid.children) { const r = R(t), k = Math.round(r.top); rows.set(k, [...(rows.get(k) || []), r]); }
    const list = [...rows.values()];
    list.forEach((row, i) => {
      const w = row.reduce((a, r) => a + r.width, 0);
      if (w < g.width - 8) out.push(['grid hole', grid.className, 'row ' + (i + 1) + ': ' + row.length + ' tile(s) fill ' + Math.round(w) + ' of ' + Math.round(g.width) + ' px']);
    });
    if (cols > 1 && list.length > 1 && list[list.length - 1].length === 1 && list[list.length - 1][0].width < g.width - 8) out.push(['lone last row', grid.className, '']);
  }
  return out;
})()`;
const JUMPS = `(() => { const L = window.__golfLabels || [], last = new Map(), bad = [];
        for (const [t, k, x, y, ox, oy] of L) { const p = last.get(k);
          if (p && t - p.t < 400) { const vx = ox - p.ox, vy = oy - p.oy, dt = t - p.t;
            if (p.vx !== undefined && p.dt) { const s = dt / p.dt, j = Math.hypot(vx - p.vx * s, vy - p.vy * s), lim = 6 * Math.max(1, dt / 16.7); if (j > lim) bad.push(k.replace(/<[^>]+>/g, '') + ' ' + j.toFixed(1) + ' px change in ' + dt.toFixed(0) + ' ms'); }
            last.set(k, { t, ox, oy, vx, vy, dt }); } else last.set(k, { t, ox, oy }); }
        return [L.length, bad.slice(0, 5)]; })()`;
// golf.css breakpoints: min-width 640 (tile grid), 700 (wide layout), 1100 (desktop); the card
// stops growing at 1240. Keep this list in step with them.
const DEFAULT = [360, 390, 430, 639, 640, 699, 700, 884, 1099, 1100, 1240, 1440];
const ALL = [...new Set([...DEFAULT, ...Array.from({ length: 18 }, (_, i) => 480 + i * 32), 673, 717, 768])].sort((a, b) => a - b);
const widths = widthsArg === 'all' ? ALL : widthsArg === 'default' ? DEFAULT : widthsArg.split(',').map(Number);
const theme = 'light';
// The header after golf.js's golf.json refetch (data invariant, 2026-12-14: the clock once jumped
// to the newest round's end when the featured round was older): on each URL's first load per
// chain, the refetch is held (lc-hold=1, below) until the header and the clock have been read,
// then let go; the label, course, date, tee time, score and clock must read the same after.
const HOLD = `if (/[?&]lc-hold=1/.test(location.search) && !window.__lcHold) {
  const of = window.fetch; let go; const gate = new Promise(r => { go = r; });
  window.__lcHold = { seen: false, release: () => go() };
  window.fetch = function (u, o) { const p = of.call(this, u, o);
    if (!/(^|\\/)golf\\.json([?#]|$)/.test(String(u?.url || u))) return p;
    window.__lcHold.seen = true; return gate.then(() => p); };
}`;
const HEADER = `(() => { const q = s => document.querySelector(s)?.textContent.replace(/\\s+/g, ' ').trim() ?? null;
  return { label: q('.hd-w dt .rl-t'), course: q('.hd-w .hd-where'), when: q('.hd-w .hd-when'), score: q('.hd-s dd'), clock: q('.pv-text') }; })()`;
const held = new WeakSet();   // tabs with HOLD installed
// load: navigate first; otherwise the page in this tab (loaded under reduced motion, with the same
// mobile emulation) is resized to w, which lays out exactly as a fresh load at w (element boxes
// compared at all 27 widths, 2026-12-14).
async function checkWidth(url, w, tab, load = true) {
  const log = [];
  await tab.send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 2, mobile: w < 700 });
  const full = FULL_MOTION.has(w), hold = load && !full;
  if (hold && !held.has(tab)) { await tab.send('Page.enable'); await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD }); held.add(tab); }
  if (full || load) {
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: full ? 'no-preference' : 'reduce' }] });
    await tab.send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'lc=' + Date.now() + (hold ? '&lc-hold=1' : '') });
  }
  if (full) { await sleep(2500); await tab.ev('document.fonts.ready.then(() => true)'); }
  else { if (load) await sleep(100); await tab.ev('scrollTo(0, 0), 1'); await tab.ev(SETTLE); }   // (the navigation has begun before SETTLE looks at readyState)
  const refetch = [];
  if (hold) {
    // the clock has written its first value (the build's round), then the refetch lands
    for (let k = 0; k < 30 && !(await tab.ev(`!!document.querySelector('svg.pv path') || !document.querySelector('svg.pv')`)); k++) await sleep(100);
    const before = await tab.ev(HEADER), seen = await tab.ev('!!window.__lcHold?.seen');
    await tab.ev('window.__lcHold?.release(), 1'); await sleep(700); await tab.ev(SETTLE);
    const after = await tab.ev(HEADER);
    if (!seen) log.push(`${w}px: note: no golf.json refetch seen (the header's after-refetch check is moot)`);
    // the clock may tick over a minute while it waits (wall-clock minutes): that's not a change
    const mins = t => { const U = { yr: 525960, year: 525960, mo: 43830, month: 43830, week: 10080, wk: 10080, day: 1440, hr: 60, hour: 60, min: 1 }; let n = 0, any = false;
      for (const m of String(t || '').matchAll(/(\d+)\s*(year|yr|month|mo|week|wk|day|hour|hr|min)/g)) { n += +m[1] * U[m[2]]; any = true; } return any ? n : null; };
    const same = (k, a, b) => a === b || (k === 'clock' && mins(a) != null && mins(b) != null && Math.abs(mins(a) - mins(b)) <= 1);
    for (const k of Object.keys(before || {})) if (!same(k, before[k], after?.[k])) refetch.push(['header', `${k} changed after the golf.json refetch`, `${before[k]} -> ${after?.[k]}`]);
  }
  const res = [...refetch, ...await tab.ev(CHECK)];
  // During the flyover too, on every hole (reviewer follow-up): play each in turn and check its
  // callouts as they appear; then every hole that isn't live shows exactly its rendered notes.
  if (process.env.FLY !== '0' && (w === 390 || w === 884)) {
    const baked = await tab.ev(`[...document.querySelectorAll('.holecard[data-hole]')].map(f => +f.dataset.notes || 0)`);   // from the build, not the live DOM
    const n = baked.length;
    const jumpBad = []; let frames = 0;
    for (let hi = 0; hi < n; hi++) {
      await tab.ev(`window.__golfLabels = []; 1`);   // one hole's frames at a time (the buffer is capped)
      await tab.ev(`(() => { const f = document.querySelectorAll('.holecard[data-hole]')[${hi}]; f.scrollIntoView({ block: 'center' }); f.querySelector('.go3d').click(); return 1; })()`);
      let fl = false; for (let k = 0; k < 80 && !fl; k++) { fl = await tab.ev(`document.querySelectorAll('.holecard[data-hole]')[${hi}].classList.contains('flying')`); if (!fl) await sleep(250); }
      if (!fl) { res.push(['flyover', 'hole ' + (hi + 1), 'did not start']); continue; }
      for (let k = 0; k < 8; k++) { await sleep(1800); for (const r of await tab.ev(CHECK)) if (/^note/.test(r[0])) res.push([r[0] + ' (flying)', r[1], r[2]]); }
      const restored = await tab.ev(`[...document.querySelectorAll('.holecard[data-hole]')].map((f, i) => [i, f.classList.contains('live'), f.querySelector('.printed-label')?.textContent || '?', f.querySelectorAll('.notes .note').length])`);
      for (const [i, live, name, c] of restored) if (!live && c !== baked[i]) res.push(['still notes', 'hole', `${name}: ${c} of ${baked[i]}`]);
      const jr = await tab.ev(JUMPS); frames += jr[0]; jumpBad.push(...jr[1]);
    }
    // Smooth callouts: a label's offset from its point may ease, never jump.
    // A jump is a sudden change in its velocity: flag any frame where the per-frame movement
    // changes by more than 6 px from the previous frame's (scaled for long frames).
    const jumps = [frames, jumpBad.slice(0, 5)];
    if (!n) log.push(`${w}px: no 3D holes on this page (the fallback build?): the flyover isn't checked`);   // not a layout problem
    else if (!jumps[0]) res.push(['labels', 'flying', 'no label frames recorded']);
    for (const b of jumps[1]) res.push(['label jump (flying)', 'hole', b]);
  }
  log.push(`\n${w}px: ${res.length ? res.length + ' problems' : 'clean'}`);
  for (const r of res) log.push('  ' + r.join(' | '));
  return { log, bad: res.length };
}
// Work units, each run in one tab: a full-motion width on its own (fresh load; these are the
// long ones, so they go first), and the other widths as two chains, phone emulation (< 700 px)
// and not, each loaded once and then resized through its widths.
const units = [];
urls.forEach((url, u) => {
  const order = widths.map((w, j) => ({ url, w, i: u * widths.length + j }));
  units.push(...order.filter(x => FULL_MOTION.has(x.w)).map(x => [x]));
});
urls.forEach((url, u) => {
  const order = widths.map((w, j) => ({ url, w, i: u * widths.length + j }));
  units.push(...[order.filter(x => !FULL_MOTION.has(x.w) && x.w < 700), order.filter(x => !FULL_MOTION.has(x.w) && x.w >= 700)].filter(c => c.length));
});
const browser = await launch();
// Print each width as soon as it and every width before it are done.
const done = [], printed = { n: 0 };
const flush = () => { while (done[printed.n]) { if (urls.length > 1 && printed.n % widths.length === 0) console.log(`\n== ${urls[printed.n / widths.length]}`); for (const l of done[printed.n].log) console.log(l); printed.n++; } };
await each(units, concurrency(), async (unit, tab) => { for (const [k, { url, w, i }] of unit.entries()) { done[i] = await checkWidth(url, w, tab, k === 0); flush(); } }, browser);
await browser.close();
process.exit(done.some(r => r.bad) ? 1 : 0);   // Chrome and its profile go on this and every other exit (lib/tmpdir.mjs)
