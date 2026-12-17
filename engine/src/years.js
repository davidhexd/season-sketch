// Past years: the stats of earlier years, animating nicely, above all the cells with a time-based
// x axis. The switcher (option A) is links
// (?year=2025) in "The year" heading; the current year is in the page, each past year a fragment
// built by build-page.mjs (year-<y>.<hash>.html) and fetched on intent. Every year has the same
// slots (figure[data-slot]), so a switch swaps each slot's figure in place and nothing moves.
//
// The tiles' morph (2026-12-15: "animate each cell's data values between their currently
// displayed value and the new values"): a tile isn't redrawn, its values tween. Every moving thing
// is a lift.js copy, animated by transform and opacity only; nothing inside a chart SVG animates
// (WebKit repaints the whole SVG for any change inside it). Per tile SVG on
// screen: the old year's marks are measured, the new figure goes in hidden, and a layer of copies
// plays over it (the marks are keyed at build time, charts.mjs tw and tk):
//   - a mark (g.tw) in both years is one pencil stroke carried onto its new geometry: a box moved
//     and stretched (the longest drive's flight squishes to the new carry, a bar grows, a spread
//     resizes and recentres), a segment turned and stretched along itself (the bias and miss
//     arrows), a point moved (the landing dot, an arrowhead). Only at the end does the new year's
//     own stroke (its pencil wobble differs a little) cross-fade in, travelling with it;
//   - a mark in one year only: a bar grows from nothing or shrinks away; anything else fades and
//     settles in (scale .92 to 1) or fades out;
//   - a number (text[data-k]) written the same way in both years counts from the old value to the
//     new while it slides to its new place (one copy; its text is rewritten as it counts). Written
//     differently (another club, "short" to "long"), it cross-fades;
//   - what is the same in both years (the printed rules, a target, a label) stays still;
//   - the rest cross-fades, the old out faster than the new comes in; a tile showing something
//     else (another nemesis hole, an empty slot: its data-id) cross-fades whole;
//   - the Earliest tee's sun (an HTML layer, not the SVG) rises or sets to the new tee time.
// Value motion: 400 ms on the strong ease-out (it answers the click at once and lands softly; the
// numbers count on the same curve, so a number always says what its bar shows). The sun: 520 ms
// (a longer travel, and a heavier thing). Fades: out 150 ms, in 220 ms after 90 ms (two
// words in one place overlap only briefly).
// Interruptible: a switch mid-flight freezes every copy where it is (commitStyles) and carries each
// moving mark and counting number on from there to the newest year (the same copy retargeted, its
// value counting on from the one it shows); the rest fades out. Handicap index and Every round
// don't morph: they slide, below. Reduced motion: the old year's tile fades off the new one
// (opacity only), as the charts do. Off screen: an instant swap, and a tile draws in when it comes
// into view (below, seen). When the motion is over and the page is still, the new SVGs show and
// the layer goes in the same frame (as the draw-in does).
// lift.js comes from golf.js (api.lift), not bundled again here: one instance, so the draw-in and a
// switch share its count of which hosts a layer holds positioned (two copies each thought the
// other's relative host was the page's own, and a switch's layer landed in the wrong box).
let lift, box, union, whenStill, sinceScroll;

const EASE = 'cubic-bezier(.23, 1, .32, 1)';
const T = 400, SUN = 520, OUT = 150, IN = 220, IN_AT = 90;
const SVGS = 'svg.chart, svg.tile-svg';
// The strong ease-out as a function, for the numbers (they count on the motion's own curve).
const bezier = (x1, y1, x2, y2) => t => {
  if (t <= 0) return 0; if (t >= 1) return 1;
  const f = (a, b, u) => ((1 - 3 * b + 3 * a) * u + (3 * b - 6 * a)) * u * u + 3 * a * u;   // one axis at parameter u
  let lo = 0, hi = 1, u = t;
  for (let k = 0; k < 24; k++) { u = (lo + hi) / 2; if (f(x1, x2, u) < t) lo = u; else hi = u; }
  return f(y1, y2, u);
};
const ease = bezier(.23, 1, .32, 1);

// ---- a tile's geometry, in its SVG's user units ----
// g: { v: [x, y, w, h] } a box, or { v: [x1, y1, x2, y2], line: true } a segment.
// An affine map is [a, b, c, d, e, f]: (x, y) -> (a x + c y + e, b x + d y + f).
const ID = [1, 0, 0, 1, 0, 0];
const apply = (U, [x, y]) => [U[0] * x + U[2] * y + U[4], U[1] * x + U[3] * y + U[5]];
const mapG = (U, g) => {
  if (g.line) return { line: true, v: [...apply(U, g.v.slice(0, 2)), ...apply(U, g.v.slice(2))] };
  const [x, y, w, h] = g.v, [p, q] = apply(U, [x, y]), [r, t] = apply(U, [x + w, y + h]);
  return { v: [p, q, r - p, t - q] };
};
const segLen = v => Math.hypot(v[2] - v[0], v[3] - v[1]);
// The map that carries geometry S onto R: a box moved and stretched (a side that is nothing isn't
// stretched); a segment turned about its start and stretched along itself only (so the pencil's
// width across it stays the same). null if it can't be done (a segment of no length).
function fit(S, R) {
  if (S.line) {
    const [x1, y1, x2, y2] = S.v, [u1, v1, u2, v2] = R.v, la = segLen(S.v), lb = segLen(R.v);
    if (la < .5) return null;
    const ta = Math.atan2(y2 - y1, x2 - x1), tb = Math.atan2(v2 - v1, u2 - u1), k = lb / la;
    // rotate(tb) . scaleX(k) . rotate(-ta)
    const ca = Math.cos(ta), sa = Math.sin(ta), cb = Math.cos(tb), sb = Math.sin(tb);
    const a = cb * k * ca + sb * sa, b = sb * k * ca - cb * sa, c = cb * k * sa - sb * ca, d = sb * k * sa + cb * ca;
    return [a, b, c, d, u1 - (a * x1 + c * y1), v1 - (b * x1 + d * y1)];
  }
  const [x, y, w, h] = S.v, [X, Y, W, H] = R.v, kx = Math.abs(w) > 1e-3 ? W / w : 1, ky = Math.abs(h) > 1e-3 ? H / h : 1;
  return [kx, 0, 0, ky, X - x * kx, Y - y * ky];
}
// A bar's nothing: its start, with no length.
const zero = (g, grow) => { const [x, y, w, h] = g.v; return { v: grow === 'y' ? [x, y + h, w, 0] : [x, y, 0, h] }; };
// A copy's transform (origin 0 0, on its box's corner (ux, uy), s px a unit) for a user-space map, and back.
const css = (U, c, s) => { const ux = +c.dataset.ux, uy = +c.dataset.uy, [p, q] = apply(U, [ux, uy]); return `matrix(${U[0]}, ${U[1]}, ${U[2]}, ${U[3]}, ${(p - ux) * s}, ${(q - uy) * s})`; };
// (read from the copy's inline style: a frozen copy has its place committed there, and is read
// while off the page, between two layers)
const opa = c => (c.style.opacity === '' ? 1 : +c.style.opacity);
const matOf = c => { const t = c.style.transform; return !t || t === 'none' ? null : new DOMMatrixReadOnly(t); };
const userOf = (c, s) => {
  const M = matOf(c); if (!M) return ID;
  const ux = +c.dataset.ux, uy = +c.dataset.uy;
  return [M.a, M.b, M.c, M.d, M.e / s + ux - (M.a * ux + M.c * uy), M.f / s + uy - (M.b * ux + M.d * uy)];
};

// ---- numbers that count ----
// A number's values and how it is written: data-f clock (minutes) or sun (degrees), else every
// number in its text, each with its own decimals. The shape is the text with its numbers taken
// out (and its place): two texts of the same shape count, one into the other.
const NUM = /\d+(?:\.\d+)?/g;
const textNodes = el => { const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); while (w.nextNode()) out.push(w.currentNode); return out; };
const fmt = {
  clock: m => { m = Math.round(m); const h = Math.floor(m / 60) % 24, mi = m % 60; return `${(h % 12) || 12}:${String(mi).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; },
  sun: e => { const v = Math.abs(e), r = v < 9.95 ? v.toFixed(1) : String(Math.round(v)); return `sun ${r}° ${e < 0 ? 'down' : 'up'}`; },
};
function numOf(el) {
  if (el.dataset.f && fmt[el.dataset.f]) return { f: el.dataset.f, vals: [+el.dataset.v], decs: [] };
  const vals = [], decs = [];
  for (const n of textNodes(el)) for (const m of n.data.matchAll(NUM)) { vals.push(+m[0]); decs.push(m[0].includes('.') ? m[0].split('.')[1].length : 0); }
  return vals.length ? { f: null, vals, decs } : null;
}
const shapeOf = el => {
  const c = el.cloneNode(true);
  for (const n of [c, ...c.querySelectorAll('*')]) for (const a of ['x', 'y', 'dy', 'transform', 'data-v']) n.removeAttribute(a);
  if (c.dataset.f) c.textContent = ''; else for (const n of textNodes(c)) n.data = n.data.replace(NUM, m => (m.includes('.') ? `#.${m.split('.')[1].length}` : '#'));
  return c.outerHTML;
};
// Write values into a text copy (its text nodes as the new year writes them, the numbers between).
function writeNum(el, N, vals) {
  if (N.f) { el.textContent = fmt[N.f](vals[0]); return; }
  let i = 0;
  for (const n of textNodes(el)) {
    const t = n.data.replace(NUM, () => { const v = vals[i], d = N.decs[i++]; return d ? v.toFixed(d) : String(Math.round(v)); });
    if (t !== n.data) n.data = t;
  }
}
const anchorOf = el => [+(el.getAttribute('x') || 0), +(el.getAttribute('y') || 0)];

// What a morph needs from a tile's SVG, read while it is laid out (getBBox needs layout): its marks,
// numbers and printed parts, each with its box, so copies can be made after it has left the page.
// All in user units, so a reading holds for as long as the SVG exists (cached: readOf).
function read(svg) {
  const top = [...svg.children], pen = svg.querySelector(':scope > g.pen');
  const tw = [], other = [];
  for (const el of pen ? pen.children : []) {
    if (el.tagName === 'g' && el.classList.contains('tw')) tw.push({ el, b: box(el), k: el.dataset.k, g: { v: el.dataset.g.split(' ').map(Number), line: el.dataset.m === 'line' }, grow: el.dataset.grow || '' });
    else other.push({ el, b: box(el), html: el.outerHTML });
  }
  const texts = [...svg.querySelectorAll(':scope > g.labels > text')].map(el => ({ el, b: box(el), html: el.outerHTML, k: el.dataset.k || null }));
  const printed = top.filter(n => n.tagName === 'path');
  // the putting tile's painted flag in its hole (charts.mjs flagInHole): the same in every year
  const sk = top.find(n => n.classList.contains('wcp')), sketch = sk ? { nodes: [sk], b: box(sk) } : null;
  // a clipped printed group (the nemesis hole's map): copied whole, clipped by its copy's own box
  const clipped = top.filter(n => n.tagName === 'g' && n.querySelector(':scope > [clip-path]')).map(n => {
    const r = svg.querySelector(`${n.querySelector('[clip-path]').getAttribute('clip-path').slice(4, -1)} rect`);
    return { el: n, b: r ? box(r) : box(n), html: n.outerHTML };
  });
  return { svg, id: svg.dataset.id ?? null, tw, other, texts, clipped, sketch, printed: printed.length ? { nodes: printed, b: union(printed.map(box)), html: printed.map(n => n.outerHTML).join('') } : null };
}

const readings = new WeakMap();
const readOf = svg => { let r = readings.get(svg); if (!r) readings.set(svg, r = read(svg)); return r; };
// A new year's figure isn't on the page yet: measure it off screen, at the width of the one it
// will replace (getBBox needs it rendered; its user units don't depend on where).
function readAway(T, width) {
  const box = document.createElement('div');
  box.style.cssText = `position:absolute;left:-10000px;top:0;width:${width}px;visibility:hidden;contain:layout`;
  box.setAttribute('aria-hidden', 'true');
  const mark = document.createComment(''); T.replaceWith?.(mark);
  box.append(T); document.body.append(box);
  for (const svg of T.querySelectorAll(SVGS)) readOf(svg);
  box.remove(); if (mark.parentNode) mark.replaceWith(T); else T.remove();
}

export function initYears(api) {
  ({ lift, box, union, whenStill, sinceScroll } = api.lift);
  const nav = document.querySelector('nav.ys'), sec = document.querySelector('.block.year');
  if (!nav || !sec) return;
  const links = [...nav.querySelectorAll('a[data-year]')], said = document.getElementById('ys-said'), yrN = [...document.querySelectorAll('.yr-n')];   // the title's year and "<year>, in numbers"
  const home = +sec.dataset.current, root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const slotsOnPage = () => new Map([...document.querySelectorAll('.block.year .year-grid > figure[data-slot], .block.numbers .tiles > figure[data-slot]')].map(f => [f.dataset.slot, f]));
  // year -> Promise of its figures by slot. The year on the page is its own figures (kept when it
  // leaves, so coming back reuses them, drawn and fitted).
  const years = new Map([[home, Promise.resolve(slotsOnPage())]]);
  const linkOf = y => links.find(a => +a.dataset.year === y);
  const fetchYear = y => {
    if (years.has(y)) return years.get(y);
    const src = linkOf(y)?.dataset.src; if (!src) return Promise.reject(new Error(`no year ${y}`));
    const p = fetch(src, { priority: 'low' }).then(r => { if (!r.ok) throw new Error(`${src}: ${r.status}`); return r.text(); }).then(html => {
      const t = document.createElement('template'); t.innerHTML = html;
      return new Map([...t.content.querySelectorAll('figure[data-slot]')].map(f => [f.dataset.slot, document.importNode(f, true)]));
    });
    p.catch(() => years.delete(y));   // a failed fetch is retried next time
    years.set(y, p); return p;
  };
  // Fetched on intent (the switcher hovered, focused or touched), or once "The year" is near the
  // screen and the page is still: never on the critical path, a few tens of KB each.
  // This module loads on intent (golf.js); the past years come with it, at low priority.
  const prefetch = () => { for (const a of links) if (a.dataset.src) fetchYear(+a.dataset.year).catch(() => {}); };

  let shown = home, want = home;
  const runs = new Map();   // slot svg position key -> the morph playing there

  // ---- the switcher's state: aria-current, the ring (it slides), the heading, the URL ----
  const ring = nav.querySelector('.ys-ring');
  function mark(y, animate) {
    for (const a of links) if (+a.dataset.year === y) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    for (const n of yrN) n.textContent = y;
    const to = linkOf(y);
    if (ring && to && ring.parentNode !== to) {
      const before = ring.getBoundingClientRect();
      for (const a of ring.getAnimations()) { a.commitStyles?.(); a.cancel(); }
      const mid = ring.getBoundingClientRect();   // where it is now (mid-slide, after an interrupt)
      ring.style.transform = '';
      to.prepend(ring);
      const after = ring.getBoundingClientRect(), dx = (animate ? mid : before).left - after.left;
      if (animate && Math.abs(dx) > .5) ring.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 380, easing: EASE });
    }
    const q = new URLSearchParams(location.search);
    if (y === home) q.delete('year'); else q.set('year', y);
    const qs = q.toString();
    history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }

  // ---- one tile SVG: the old year's (read before it left) into the new one's place ----
  // A kit: the layer's copies (built now: the costly part), the animations and the counts to play
  // (started by play, at the switch). Built ahead at idle for each year one could switch to
  // (prepare, below), or at the switch itself when there is none or after an interrupt (carry: the
  // frozen copies of the morph it interrupts, which carry on from where they are).
  function morph(A, B, L, s, key, carry) {
    const reqs = [], counts = [], made = new Map();   // made: key -> this morph's moving copies, for an interrupt
    const an = (el, kf, o) => { reqs.push([el, kf, { duration: T, easing: EASE, fill: 'both', ...o }]); };
    const fade = (el, from, to, delay, duration) => an(el, [{ opacity: from }, { opacity: to }], { delay, duration, easing: 'linear' });
    const out = el => { const o = opa(el); if (o > .01) fade(el, o, 0, 0, OUT); else el.remove(); };
    const one = (m, group, z, p = 4) => L.copy([m.el], group, m.b, p, z);
    const many = (ms, group, z, p = 4) => (ms.length ? L.copy(ms.map(m => m.el), group, union(ms.map(m => m.b)), p, z) : null);
    // the frozen copies of an interrupted morph: what moved or counted carries on; the rest fades out
    const reuse = new Map();
    if (carry) {
      const kept = new Set();
      for (const [k, m] of carry.made) {   // (keys: w: a mark, t: a number)
        if (m.num) { reuse.set(k, m); kept.add(m.c); continue; }
        // a mark: carry on with whichever of its two copies shows more; the other fades out
        const [cur, other] = [m.src, m.dst].filter(Boolean).sort((x, y) => opa(y.c) - opa(x.c));
        reuse.set(k, { ...cur, grow: m.grow }); kept.add(cur.c);
        if (other) kept.add(other.c), out(other.c);
      }
      for (const c of [...carry.el.children]) { L.layer.append(c); if (!kept.has(c)) out(c); }
    }
    // A tile that shows something else this year (another hole, an empty slot): cross-fade it whole.
    if (A.id !== B.id) {
      for (const m of reuse.values()) out(m.c);
      const side = (R, z) => [R.printed && L.copy(R.printed.nodes, 'printed', R.printed.b, 2, z), R.sketch && L.copy(R.sketch.nodes, 'printed', R.sketch.b, 2, z),
        ...R.clipped.map(m => { const c = one(m, 'printed', z, 0); c.style.overflow = c.firstChild.style.overflow = 'hidden'; return c; }),
        many([...R.other, ...R.tw], 'pen', z + 1), many(R.texts, 'labels', z + 2, 3)].filter(Boolean);
      if (!carry) for (const c of side(A, 1)) fade(c, 1, 0, 0, OUT);   // (after an interrupt the old is what was carried, fading out above)
      for (const c of side(B, 4)) fade(c, 0, 1, IN_AT, IN);
      return { L, reqs, counts, made, key };
    }
    // 1. printed rules and the hole's map: the same in both years stays still, else cross-fades
    if (A.printed && B.printed && A.printed.html === B.printed.html) L.copy(B.printed.nodes, 'printed', B.printed.b, 2, 0);
    else {
      if (A.printed) fade(L.copy(A.printed.nodes, 'printed', A.printed.b, 2, 0), 1, 0, 0, OUT);
      if (B.printed) fade(L.copy(B.printed.nodes, 'printed', B.printed.b, 2, 1), 0, 1, IN_AT, IN);
    }
    // the putting sketch: in both years it stays still (it doesn't change); else it fades in or out
    if (B.sketch) { const c = L.copy(B.sketch.nodes, 'printed', B.sketch.b, 2, 1); if (!A.sketch) fade(c, 0, 1, IN_AT, IN); }
    else if (A.sketch) fade(L.copy(A.sketch.nodes, 'printed', A.sketch.b, 2, 1), 1, 0, 0, OUT);
    for (const m of B.clipped) { const c = one(m, 'printed', 2, 0); c.style.overflow = c.firstChild.style.overflow = 'hidden'; if (!A.clipped.some(a => a.html === m.html)) fade(c, 0, 1, IN_AT, IN); }
    for (const m of A.clipped) if (!B.clipped.some(b => b.html === m.html)) { const c = one(m, 'printed', 3, 0); c.style.overflow = c.firstChild.style.overflow = 'hidden'; fade(c, 1, 0, 0, OUT); }
    // 2. the pencil marks that don't move: the same stays still (a fairway, a target), the rest cross-fades
    const sameO = B.other.filter(m => A.other.some(a => a.html === m.html));
    many(sameO, 'pen', 4);
    const inO = many(B.other.filter(m => !sameO.includes(m)), 'pen', 5), outO = many(A.other.filter(a => !B.other.some(m => m.html === a.html)), 'pen', 6);
    // (the new marks wait IN_AT only for old ones to clear; with nothing fading out, they start at
    // once: the Distance x putts dots of a year after one without distances)
    if (inO) fade(inO, 0, 1, outO ? IN_AT : 0, IN);
    if (outO) fade(outO, 1, 0, 0, OUT);
    // 3. the marks that move: each the same stroke, carried onto its new geometry (a copy is the
    // same paths as the mark, texture and all: media.mjs draws it at build time, no filter)
    const mk = (m, z) => { const c = one(m, 'pen', z); c.style.transformOrigin = '0 0'; return c; };
    const bk = new Map(B.tw.map(m => [m.k, m])), done = new Set();
    let z = 10;
    const leave = (cur, U, grow) => {   // a mark this year doesn't have: a bar shrinks away, the rest fades out
      if (grow) { const to = fit(cur.S, zero(mapG(U, cur.S), grow)); an(cur.c, [{ transform: css(U, cur.c, s), opacity: 1 }, { transform: css(to, cur.c, s), opacity: 0 }], { easing: EASE }); }
      else an(cur.c, [{ transform: css(U, cur.c, s), opacity: opa(cur.c) }, { transform: css(U, cur.c, s), opacity: 0 }], { duration: OUT, easing: 'linear' });
    };
    for (const a of A.tw) if (!bk.has(a.k) && !carry) leave({ c: mk(a, z++), S: a.g }, ID, a.grow);
    for (const [k, m] of reuse) if (!m.num && !bk.has(k.slice(2))) { leave(m, userOf(m.c, s), m.grow); reuse.delete(k); }
    for (const b of B.tw) {
      const prev = reuse.get(`w:${b.k}`), a = carry ? null : A.tw.find(x => x.k === b.k);
      done.add(b.k);
      // where the mark shows now: the carried copy, mid-flight; or the old year's, at rest
      const cur = prev ? { c: prev.c, S: prev.S } : a ? { c: mk(a, z++), S: a.g } : null;
      const U = prev ? userOf(prev.c, s) : ID, now = cur && mapG(U, cur.S), there = cur && fit(cur.S, b.g), back = cur && fit(b.g, now);
      reuse.delete(`w:${b.k}`);
      const cb = mk(b, z++);
      if (cur && there && back) {
        // the shown stroke travels; the new year's own rides with it, and takes over at the end
        an(cur.c, [{ transform: css(U, cur.c, s) }, { transform: css(there, cur.c, s) }], {});
        fade(cur.c, opa(cur.c), 0, T * .6, T * .3);
        an(cb, [{ transform: css(back, cb, s) }, { transform: 'none' }], {});
        fade(cb, 0, 1, T * .45, T * .3);
        made.set(`w:${b.k}`, { src: cur, dst: { c: cb, S: b.g }, grow: b.grow });
      } else {
        if (cur) leave(cur, U, b.grow);
        if (b.grow) {   // a new bar grows from nothing at its start
          an(cb, [{ transform: css(fit(b.g, zero(b.g, b.grow)), cb, s), opacity: 0 }, { transform: 'none', opacity: 1, offset: .25 }, { transform: 'none', opacity: 1 }], {});
        } else {   // anything else settles in
          const cx = b.b.x + b.b.width / 2, cy = b.b.y + b.b.height / 2, k = .92;
          an(cb, [{ transform: css([k, 0, 0, k, cx * (1 - k), cy * (1 - k)], cb, s), opacity: 0 }, { transform: 'none', opacity: 1 }], { delay: IN_AT, duration: IN });
        }
        made.set(`w:${b.k}`, { src: null, dst: { c: cb, S: b.g }, grow: b.grow });
      }
    }
    // 4. text: the same stays still; a number of the same shape counts as it slides; the rest cross-fades
    const bt = new Map(B.texts.filter(t => t.k).map(t => [t.k, t]));
    const stillT = [], outT = [], inT = [];
    for (const t of A.texts) {
      if (carry) break;   // (after an interrupt the old is what was carried)
      const u = t.k ? bt.get(t.k) : null;
      if (u ? u.html === t.html : B.texts.some(x => x.html === t.html && !x.k)) continue;   // still: copied from B, below
      if (!(u && shapeOf(t.el) === shapeOf(u.el))) outT.push(t);   // (else it counts or slides, below)
    }
    for (const u of B.texts) {
      const t = u.k ? A.texts.find(x => x.k === u.k) : A.texts.find(x => x.html === u.html && !x.k);
      const prev = u.k && reuse.get(`t:${u.k}`), N = numOf(u.el), shape = u.k && shapeOf(u.el);
      if (prev && prev.shape === shape) {
        // interrupted mid-count: on from the value it shows, from where it is
        const M = matOf(prev.c), at = [prev.at[0] + (M ? M.e : 0) / s, prev.at[1] + (M ? M.f : 0) / s];
        count(u, N, shape, prev.vals.slice(), at); prev.c.remove(); reuse.delete(`t:${u.k}`);
      } else if (t && t.html === u.html) stillT.push(u);   // (after an interrupt too: the carried copy of it fades out over this one)
      else if (carry && !prev) inT.push(u);   // (after an interrupt: not counted from the year it was leaving)
      else if (t && u.k && shapeOf(t.el) === shape) count(u, N, shape, N ? numOf(t.el).vals : [], anchorOf(t.el));   // (no number: it only slides, "km" after a longer distance)
      else { if (prev) { out(prev.c); reuse.delete(`t:${u.k}`); } inT.push(u); }
    }
    function count(u, N, shape, from, at) {
      const c = one(u, 'labels', 300, 3), here = anchorOf(u.el);
      const el = c.querySelector('text'), st = { c, at: here, vals: from.slice(), shape, num: true };
      if (N) writeNum(el, N, from);
      an(c, [{ transform: `translate(${(at[0] - here[0]) * s}px, ${(at[1] - here[1]) * s}px)` }, { transform: 'none' }], {});
      if (N) counts.push({ el, N, from, to: N.vals, st });
      made.set(`t:${u.k}`, st);
    }
    for (const m of reuse.values()) out(m.c);   // (carried, with nothing left to become)
    const group = (ts, z) => (ts.length ? L.copy(ts.map(t => t.el), 'labels', union(ts.map(t => t.b)), 3, z) : null);
    group(stillT, 200);
    const o = group(outT, 201), i = group(inT, 202);
    if (o) fade(o, 1, 0, 0, OUT);
    if (i) fade(i, 0, 1, IN_AT, IN);
    return { L, reqs, counts, made, key };
  }
  // The counting: one loop a run, rewriting a copy's text only when what it says changes. Its time
  // is an animation's (run.clock, of nothing, with the run's delay), so the numbers keep step with
  // the marks, slowed down in DevTools too.
  const tick = run => {
    const step = () => {
      if (run.over) return;
      const p = ease(run.clock.effect.getComputedTiming().progress ?? 1);
      for (const k of run.counts) { k.st.vals = k.from.map((v, i) => v + (k.to[i] - v) * p); writeNum(k.el, k.N, k.st.vals); }
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  // lag: its turn in the reading order (the copies hold the old year's values until then)
  const play = (kit, B, lag = 0) => {
    B.style.visibility = 'hidden';
    kit.L.layer.classList.add('dl-sw');   // a switch's layer (the draw-in's are plain .dl)
    kit.L.attach(B);
    const run = { L: kit.L, B, made: kit.made, key: kit.key, counts: kit.counts, anims: kit.reqs.map(([el, kf, o]) => el.animate(kf, lag ? { ...o, delay: (o.delay || 0) + lag } : o)) };
    if (run.counts.length) { run.anims.push(run.clock = kit.L.layer.animate([], { duration: T, delay: lag, fill: 'both' })); tick(run); }
    return run;
  };

  // A run per SVG position: when its animations end and the page is still, show the real SVG.
  const settle = run => {
    if (run.over) return; run.over = true;
    run.B.style.visibility = ''; run.L.drop();
    if (gone) gone.unobserve(run.B);   // (a settled SVG needs no watching)
    if (runs.get(run.key) === run) runs.delete(run.key);
  };
  const freeze = run => {   // an interrupt: every copy stays where it is (and says what it says), for the next morph to carry on
    run.over = true;
    for (const a of run.anims) { try { a.commitStyles(); } catch {} a.cancel(); }
    run.B.style.visibility = '';
    return { el: run.L.layer, made: run.made, drop: () => run.L.drop() };
  };

  // On screen: below the sticky year bar (golf.css .yh; api.cover() is how much of the top of the
  // screen it covers) and above the bottom. A chart under the bar is off screen: it doesn't morph,
  // and waits to morph when it comes out from under it (the observers below share the same edge).
  const cover = () => api.cover?.() || 0;
  const onScreen = svg => { if (!svg.getClientRects().length) return false; const r = svg.getBoundingClientRect(); return r.bottom > cover() && r.top < innerHeight && r.width > 0; };
  // a chart that leaves the screen mid-switch (or goes under the bar), or a new width: end its morph now
  const goneIO = () => new IntersectionObserver(es => { for (const e of es) if (!e.isIntersecting) for (const run of [...runs.values()]) if (run.B === e.target) settle(run); }, { rootMargin: `${-cover()}px 0px 0px 0px` });
  let gone = 'IntersectionObserver' in window && goneIO();
  let w0 = innerWidth;
  addEventListener('resize', () => { if (innerWidth !== w0) { w0 = innerWidth; for (const run of [...runs.values()]) settle(run); for (const k of [...slides.keys()]) stopSlide(k, 0); dropKits(); prepare(); } watchers(); });

  // ---- kits, ahead of time: for each SVG on the page that shows, and each year it could switch
  // to, its morph's copies, built a slot at a time at idle once the page is still. A switch then
  // only swaps, attaches and starts (building ~60 copies a chart was ~80 ms at 4x CPU). ----
  let kits = new WeakMap(), kitList = [], prep = 0;
  const dropKits = () => { kits = new WeakMap(); kitList = []; prep++; };
  const idle = f => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(() => f({ timeRemaining: () => 8 }), 50));
  function prepare() {
    const my = ++prep, at = shown;
    Promise.all(links.filter(a => +a.dataset.year !== at).map(a => fetchYear(+a.dataset.year).then(m => [+a.dataset.year, m]))).then(list => whenStill(() => {
      if (my !== prep || shown !== at) return;
      const jobs = [];
      // a tile waiting off screen: its morph to the year it will show, first
      for (const [slot, { F, T }] of pending) { const olds = [...F.querySelectorAll(SVGS)], news = [...T.querySelectorAll(SVGS)]; olds.forEach((a, i) => { if (news[i] && a.getClientRects().length) jobs.push({ slot, F, T, a, b: news[i], i }); }); }
      for (const [, next] of list) for (const [slot, F] of slotsOnPage()) {
        const T = next.get(slot); if (!T || T === F || SLIDE.has(slot)) continue;   // (the time-axis charts slide: no kit)
        const olds = [...F.querySelectorAll(SVGS)], news = [...T.querySelectorAll(SVGS)];
        olds.forEach((a, i) => { const b = news[i]; if (b && a.getClientRects().length) jobs.push({ slot, F, T, a, b, i }); });
      }
      const step = dl => {
        if (my !== prep || shown !== at || runs.size || slides.size) return;
        if (sinceScroll() < 250) return whenStill(() => idle(step), 250, () => my === prep);   // never while scrolling
        while (jobs.length && dl.timeRemaining() > 4) {
          const { slot, F, T, a, b, i } = jobs.shift();
          if (!a.isConnected || kits.get(a)?.get(b) || api.drawin.live(a)) continue;   // (drawing in: built after a switch)
          if (!readings.has(b)) readAway(T, F.getBoundingClientRect().width);
          const L = lift(a); if (!L) continue;
          const kit = morph(readOf(a), readOf(b), L, a.getScreenCTM().a, `${slot}:${i}`, null);
          (kits.get(a) || (kits.set(a, new Map()), kits.get(a))).set(b, kit);
        }
        if (jobs.length) idle(step);
      };
      idle(step);
    }, 250, () => my === prep)).catch(() => {});
  }

  // Off screen at a switch ("the cells that aren't on screen should still
  // animate to the 2025 data only when the user scrolls them into view"): the new figure goes in
  // at once (its text, labels and aria are the new year's), but its marks wait in the draw-in's
  // pre-draw state (opacity 0, golf.css) and draw in, as on first load, when it comes into view.
  // Only if it differs from what that place last showed drawn: several switches unseen draw in
  // once, to the newest year; back to the year it still shows (or one drawn the same) is no change.
  const seen = new Map();   // slot svg position key -> signature of what it last showed drawn
  const sigs = new WeakMap();   // the drawing only: the selection outlines (g.hits) are refitted in place
  const sig = svg => { let s = sigs.get(svg); if (s == null) sigs.set(svg, s = [...svg.children].filter(n => !n.classList.contains('hits')).map(n => n.outerHTML).join('')); return s; };

  // ---- the time-axis charts (Handicap index, Every round: they slide left and right,
  // and new data is drawn in instead of reusing drawn data points) ----
  // On screen at a switch, the old year's data (marks and their labels) slides out sideways and
  // fades, the way the years run (a later year: to the left), while the new year's draws in with
  // the page's own draw-in (golf.js drawin.now), its layer travelling in from the other side. The
  // printed grid and axis labels stay still (one scale for every year; they cross-fade if they
  // differ). Copies
  // only, by transform and opacity (lift.js), as everywhere. Reduced motion: the old cross-fades
  // out over the new, nothing moves. A switch mid-slide: what is left of the older year fades out
  // fast, the drawing-in finishes at once and slides away in turn.
  const SLIDE = new Set(['hcp', 'every']);
  const slides = new Map();   // slot svg position key -> { L, copies, anims }
  // the old SVG's parts, read while it is laid out
  const grab = svg => {
    const part = (nodes, b) => (nodes.length ? { nodes, b: b || union(nodes.map(box)) } : null);
    const pen = svg.querySelector(':scope > g.pen'), labs = [...svg.querySelectorAll(':scope > g.labels > text')];
    return {
      frame: part([...svg.children].filter(n => n.tagName === 'path')),
      axis: part(labs.filter(t => t.classList.contains('axis'))),
      pen: pen ? part([...pen.children], box(pen)) : null,
      data: part(labs.filter(t => !t.classList.contains('axis'))),
    };
  };
  function stopSlide(key, ms = 120) {
    const r = slides.get(key); if (!r) return;
    slides.delete(key);
    for (const a of r.anims) { try { a.commitStyles(); } catch {} a.cancel(); }
    if (!ms) { r.L.drop(); return; }
    const out = r.copies.map(c => c.animate([{ opacity: +getComputedStyle(c).opacity }, { opacity: 0 }], { duration: ms, easing: 'linear', fill: 'both' }));
    Promise.all(out.map(a => a.finished)).then(() => r.L.drop(), () => r.L.drop());
  }
  function slideIn({ b, key, mode, S }, dir) {
    if (mode === 'slide') seen.set(key, sig(b));   // it draws in now: what this place shows next
    const L = lift(b);
    if (!L) { b.classList.add('drawn'); return; }
    // the printed grid and the axes: one scale for every year (charts.mjs shared), so they are the
    // same in both years and stay still (no copy: the new SVG's own show); if not, they cross-fade
    const N = grab(b), html = p => (p ? p.nodes.map(n => n.outerHTML).join('') : '');
    const frame = [S.frame && html(S.frame) !== html(N.frame) && L.copy(S.frame.nodes, 'printed', S.frame.b, 2, 0), S.axis && html(S.axis) !== html(N.axis) && L.copy(S.axis.nodes, 'labels', S.axis.b, 4, 1)].filter(Boolean);
    const data = [S.pen && L.copy(S.pen.nodes, 'pen', S.pen.b, 4, 2), S.data && L.copy(S.data.nodes, 'labels', S.data.b, 6, 3)].filter(Boolean);
    L.layer.classList.add('dl-sw');
    L.attach(b);
    const fadeOut = (c, duration) => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: 'linear', fill: 'both' });
    const anims = [];
    if (mode === 'fade') {   // reduced motion: the new year is there; the old fades off it
      b.classList.add('drawn');
      for (const c of [...frame, ...data]) anims.push(fadeOut(c, 240));
    } else {
      const dx = dir * Math.min(40, b.getBoundingClientRect().width * .08);
      for (const c of frame) anims.push(fadeOut(c, 220));
      for (const c of data) anims.push(c.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${dx}px)` }], { duration: 280, easing: EASE, fill: 'both' }));
      const layer = api.drawin.now(b, 90);
      if (layer) layer.animate([{ transform: `translateX(${-dx}px)` }, { transform: 'none' }], { duration: 560, delay: 90, easing: EASE, fill: 'backwards' });
    }
    const r = { L, copies: [...frame, ...data], anims };
    slides.set(key, r);
    Promise.all(anims.map(a => a.finished)).then(() => { if (slides.get(key) === r) { slides.delete(key); L.drop(); } }, () => {});
  }

  // One slot: freeze or end what plays there, read the old year's marks, put the new figure in,
  // and (on screen, with motion) play the morph over it; off screen, hold it for a draw-in.
  // at: when its motion starts (performance.now() time; the reading order's stagger), else now
  function swapSlot({ F, T, vis, slot, dir, at = 0 }, motion, first, ready) {
    const lag = () => Math.max(0, at - performance.now());
    const olds = [...F.querySelectorAll(SVGS)], news = [...T.querySelectorAll(SVGS)];
    const pairs = olds.map((a, i) => {
      const key = `${slot}:${i}`, run = runs.get(key), b = news[i];
      stopSlide(key);
      if (api.drawin.live(a)) api.drawin.finish(a);
      const drawn = !api.drawin.on || a.classList.contains('drawn');
      if (api.drawin.on && a.classList.contains('drawn')) seen.set(key, sig(a));
      // the time-axis charts on screen slide (or, with reduced motion, cross-fade) instead of
      // morphing; with reduced motion a tile cross-fades too (opacity only, nothing moves)
      const shown = b && vis && !first && drawn && onScreen(a);
      const mode = SLIDE.has(slot) && shown ? (motion && api.drawin.on ? 'slide' : 'fade') : !motion && shown ? 'fade' : null;
      if (mode) { if (run && !run.over) settle(run); return { a, b, key, mode, S: grab(a) }; }
      const live = vis && motion && b && onScreen(a);
      const carry = run && !run.over ? (live ? freeze(run) : (settle(run), null)) : null;
      const kit = live && drawn && !carry ? ready.get(a)?.get(b) : null;
      return { a, b, key, carry, kit, A: live && drawn && !kit ? readOf(a) : null, drawn, morphs: live && drawn };
    });
    // the old SVGs leave unwatched: a ResizeObserver seeing them go would refit every chart's
    // selection outlines in the next frame (25 ms at 4x CPU, a frame at a time through the switch)
    for (const p of pairs) { api.drawin.forget(p.a); api.unwatch(p.a); }
    // the Earliest tee's sun (an HTML layer under the tile): where it is now, mid-rise or mid-switch
    const skyA = F.querySelector('.sky'), sunFrom = motion && !first && skyA && T.querySelector('.sky') && pairs.some(p => p.A || p.kit || p.carry)
      ? [...skyA.children].map(i => { const cs = getComputedStyle(i); return { transform: cs.transform, opacity: cs.opacity }; }) : null;
    F.replaceWith(T);
    for (const p of pairs) {
      if (!p.b) continue;
      fresh.add(p.b);
      if (p.mode) { slideIn(p, dir); continue; }
      if (api.drawin.on && motion && !p.morphs && !first) {   // off screen (or not yet drawn in): held for a draw-in
        if (seen.get(p.key) === sig(p.b)) { p.b.classList.add('drawn'); continue; }
        p.b.classList.remove('drawn'); api.drawin.observe(p.b);
        if (p.b.parentNode.classList.contains('sr')) p.b.parentNode.classList.add('rise');   // its sky as it was: no second sunrise
      } else if (p.drawn && !first) p.b.classList.add('drawn'); else if (!p.b.classList.contains('drawn')) api.drawin.observe(p.b);
    }
    // the sunrise tile: the new figure's sky is already up (no second sunrise on a switch)
    if (!first) for (const i of T.querySelectorAll('.sky i')) for (const a of i.getAnimations()) a.finish();
    // and the sun rises or sets from there to the new tee time's height (transform and opacity of
    // the sky's layers: composited, outside the SVG)
    if (sunFrom) [...T.querySelector('.sky').children].forEach((i, k) => {
      const cs = getComputedStyle(i), to = { transform: cs.transform, opacity: cs.opacity }, from = sunFrom[k];
      if (from && (from.transform !== to.transform || from.opacity !== to.opacity)) i.animate([from, to], { duration: SUN, delay: pairs.some(p => p.carry) ? 0 : lag(), easing: EASE, fill: 'backwards' });
    });
    const go = [];   // layout reads for its morphs, then the copies
    for (const p of pairs) {
      if (p.kit) { go.push([p, p.kit]); continue; }
      const L = p.A && p.b ? lift(p.b) : null;
      if (L) go.push([p, null, readOf(p.b), L, p.b.getScreenCTM().a]); else p.carry?.drop();
    }
    for (const [p, kit, Bp, L, s] of go) {
      // (a carried morph goes on at once: it is already moving, and a pause mid-air would read as a stall)
      const run = play(kit || morph(p.A, Bp, L, s, p.key, p.carry), p.b, p.carry ? 0 : lag());
      p.carry?.drop();
      runs.set(p.key, run);
      if (gone) gone.observe(run.B);
      Promise.all(run.anims.map(a => a.finished)).then(() => whenStill(() => settle(run), 250, () => !run.over), () => {});
    }
  }
  // A switch, slot by slot: those on screen one or two a frame in reading order (building a chart's
  // copies costs main-thread time, and all at once they land in one long frame), so the new year
  // ripples in as the draw-in does; then everything off screen at once (a plain swap, cheap).
  let queue = [], pumping = 0;
  const pump = () => {
    pumping = 0; const t0 = performance.now();
    while (queue.length && (performance.now() - t0 < 6 || performance.now() === t0)) { const job = queue.shift(); job(); }
    if (queue.length) pumping = requestAnimationFrame(pump);
  };
  // once the motion is over: the new SVGs' selection outlines fitted (fitting every chart's at the
  // start cost frames), then kits for the year now shown
  const fresh = new Set();
  const after = () => {
    if (runs.size || slides.size || queue.length) return setTimeout(after, 300);
    for (const svg of fresh) api.watch(svg);
    fresh.clear(); api.refit(); prepare();
  };
  // ---- reading order (2026-12-15: "animate and update the tiles left to right, top to
  // bottom, with the user's scroll") ----
  // The tiles on screen start one after another in reading order: by row (top), then left to
  // right, as laid out at this width (one column on a phone: top to bottom). The delays shrink
  // (0, 48, 86, 117, 142 … ms, at most 240): the order reads at once and the last tile still
  // lands within 640 ms. The time-axis charts above them slide at once (they come first anyway).
  const STAGGER = k => Math.round(240 * (1 - .8 ** k));
  const reading = items => items.map(i => [i, i.F.getBoundingClientRect()]).sort(([, a], [, b]) => (Math.abs(a.top - b.top) > 8 ? a.top - b.top : a.left - b.left)).map(([i]) => i);
  const stagger = (items, t0) => { let k = 0; for (const i of items) i.at = SLIDE.has(i.slot) ? 0 : t0 + STAGGER(k++); return items; };
  // A tile off screen at a switch (and drawn before) keeps showing the year it shows, values and
  // all, until it scrolls into view; then it morphs to the year now shown, there and then, in
  // reading order with any others coming in with it. Another switch first: it morphs from what it
  // still shows to the newest year (or stays, if that is the year it shows). Its box never
  // changes (every year has the same slots). It morphs once at least 30% of it is in view and it
  // is clear of the bottom tenth of the screen: where the eye already is, not at the very edge.
  // Its accessible name is the new year's meanwhile (only the drawing waits).
  const pending = new Map();   // slot -> { F, T }: the figure on the page and the one it becomes
  const named = new WeakMap();   // an old SVG's own name, while it carries the new year's
  const rename = (F, T) => [...F.querySelectorAll(SVGS)].forEach((a, i) => {
    const b = T && T.querySelectorAll(SVGS)[i];
    if (!named.has(a)) named.set(a, a.getAttribute('aria-label'));
    const l = b ? b.getAttribute('aria-label') : named.get(a);
    if (l != null) a.setAttribute('aria-label', l);
  });
  const unpend = slot => { const p = pending.get(slot); if (!p) return; pending.delete(slot); PEND?.unobserve(p.F); rename(p.F, null); };
  // (its top edge is the sticky year bar's bottom: a tile coming out from under the bar, scrolling
  // up, morphs once 30% of it shows below the bar)
  const pendIO = () => new IntersectionObserver(es => {
    const due = [];
    for (const e of es) {
      const slot = e.target.dataset.slot, p = pending.get(slot);
      if (!e.isIntersecting || !p || p.F !== e.target || !p.F.isConnected) continue;
      unpend(slot); due.push({ slot, F: p.F, T: p.T, dir: 1, vis: true });
    }
    if (!due.length) return;
    // one a frame, as a switch's (building a morph without a kit costs a few ms)
    const motion = !reduce.matches, jobs = stagger(reading(due), performance.now() + 16).map(i => () => swapSlot(i, motion, false, kits));
    const go = () => { jobs.shift()?.(); if (jobs.length) requestAnimationFrame(go); else setTimeout(after, 1200); };
    requestAnimationFrame(go);
  }, { rootMargin: `${-cover()}px 0px -10% 0px`, threshold: .3 });
  let PEND = 'IntersectionObserver' in window && pendIO();
  // The observers' top edge is the bar's: made again if the bar's height or top changes (a new
  // width can wrap it; the safe area turns with the phone), watching what they watched.
  let edge = cover();
  function watchers() {
    if (!PEND || cover() === edge) return; edge = cover();
    PEND.disconnect(); PEND = pendIO(); for (const { F } of pending.values()) PEND.observe(F);
    gone.disconnect(); gone = goneIO(); for (const run of runs.values()) gone.observe(run.B);
  }
  async function show(y, { animate = true, first = false } = {}) {
    want = y;
    let next;
    try { next = await fetchYear(y); } catch { if (want === y) { want = shown; mark(shown, false); } return; }
    if (want !== y) return;   // a newer switch came in while this one loaded
    const motion = animate && !reduce.matches && !first;
    api.hideTip();
    mark(y, motion);
    if (said) said.textContent = `Showing ${linkOf(y)?.dataset.sum || y}`;
    const ready = kits;   // this switch's kits; the next ones are built once it's over
    const dir = y > shown ? -1 : 1;   // a later year: the old slides out to the left, the new comes in from the right
    shown = y; dropKits();
    // a newer switch replaces the queue: slots not yet swapped go straight to the newest year
    const items = [];
    for (const [slot, F] of slotsOnPage()) {
      const T = next.get(slot);
      // every slot this switch touches drops its wait (re-held below if it is off screen still): one
      // that peeked onto the screen without reaching the trigger morphs now, and must not be
      // morphed to the older year later when its old figure comes back (review, 2026-12-15)
      unpend(slot);
      if (T && T !== F) items.push({ slot, F, T, dir, vis: (motion || (animate && !first)) && [...F.querySelectorAll(SVGS)].some(onScreen) });
    }
    const vis = stagger(reading(items.filter(i => i.vis)), performance.now() + 16), rest = [];
    for (const i of items.filter(i => !i.vis)) {
      // off screen: held at the year it shows if it has been seen drawn (else it draws in when seen, as before)
      const svgs = [...i.F.querySelectorAll(SVGS)];
      if (motion && PEND && api.drawin.on && !SLIDE.has(i.slot) && svgs.length && svgs.every(a => a.classList.contains('drawn'))) {
        pending.set(i.slot, { F: i.F, T: i.T }); rename(i.F, i.T); PEND.observe(i.F);
      } else rest.push(i);
    }
    queue = [...vis.map(i => () => swapSlot(i, motion, first, ready)), () => { for (const i of rest) swapSlot(i, motion, first, ready); }];
    if (!motion) { while (queue.length) queue.shift()(); after(); return; }
    pumping ||= requestAnimationFrame(pump);   // from the next frame: the click's own frame only marks the year
    setTimeout(after, 1200);
  }

  nav.addEventListener('click', e => {
    const a = e.target.closest('a[data-year]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const y = +a.dataset.year; if (y === want) return;
    show(y);
  });
  // ←/→ move along the years (and show them), Home and End jump
  nav.addEventListener('keydown', e => {
    const i = links.indexOf(document.activeElement); if (i < 0) return;
    const k = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: links.length - 1 }[e.key];
    if (k == null || k < 0 || k >= links.length || k === i) return;
    e.preventDefault(); links[k].focus(); links[k].click();
  });
  // a shared or reloaded ?year= link: that year from the start (the head kept it hidden meanwhile)
  const q = +new URLSearchParams(location.search).get('year');
  if (q && q !== home) {
    if (linkOf(q)?.dataset.src) show(q, { first: true }).finally(() => root.classList.remove('yr-wait'));
    else { mark(home, false); root.classList.remove('yr-wait'); }
  } else if (new URLSearchParams(location.search).has('year')) mark(home, false);
  ('requestIdleCallback' in window ? requestIdleCallback : setTimeout)(prefetch);
  prepare();
  return { show: y => (y === want ? Promise.resolve() : show(y)) };
}
