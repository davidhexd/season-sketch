// Animate parts of a heavy SVG without repainting it (the draw-in was choppy while scrolling). WebKit
// repaints a whole SVG whenever anything inside it changes: animating marks in place cost 100-150 ms
// a frame on an iPhone (measured while the marks still carried an SVG grain filter; they are plain
// paths now, media.mjs). Instead, lift copies of the parts onto a
// temporary layer above the SVG: each copy is a small SVG in the same user coordinates (so a
// filter's noise lands on the same pixels) inside a div, and only the divs move, by transform and
// opacity, which the compositor animates off the main thread (WebKit repaints an animated <svg>
// element, but composites a div). Hide the originals meanwhile; when the motion is over and the
// page is still, show them and drop the layer in the same frame.
//
//   const L = lift(svg);                 // reads layout: lift everything first, then build
//   const el = L.copy([node], 'pen', node.getBBox(), 4, z);   // a positioned copy, stacked by z
//   el.animate(...);                     // transform / opacity only
//   const [clip, inner] = L.sweep([node], 'pen', box, 4, z);  // for a wipe (see sweep below)
//   L.attach(); ... L.drop();
//
// Also here: user-space geometry helpers, a scheduler that builds copies a few per frame just
// before their turn, and whenStill (no scroll for a moment). The draw-in (golf.js) uses all of it;
// test/perf/frame-check.mjs checks that nothing animates inside a chart's SVG or off screen.
const NS = 'http://www.w3.org/2000/svg';

// ---------- geometry, in the SVG's user units (independent of layout and scroll) ----------
export const box = el => { try { return el.getBBox(); } catch { return { x: 0, y: 0, width: 0, height: 0 }; } };
export const len = el => { try { return el.getTotalLength(); } catch { return 0; } };
// The direction a path is drawn in: its end minus its start. A pencil stroke (media.mjs, .pc) is
// filled outlines, each running out along a pass and back, usually two passes: a quarter of its
// length is the first pass's far end (or, with one pass, its middle: the same direction).
export const ends = (el, L = len(el)) => { try { const a = el.getPointAtLength(0), b = el.getPointAtLength(el.classList.contains('pc') ? L / 4 : L); return [b.x - a.x, b.y - a.y]; } catch { return [1, 0]; } };
// An element's box including its own transform (a rotated label, say).
export const userBox = el => {
  const b = box(el), m = el.transform?.baseVal?.consolidate()?.matrix;
  if (!m) return b;
  const xs = [], ys = [];
  for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { xs.push(m.a * x + m.c * y + m.e); ys.push(m.b * x + m.d * y + m.f); }
  return { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
};
export const union = boxes => {
  const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
  return { x: x0, y: y0, width: Math.max(...boxes.map(b => b.x + b.width)) - x0, height: Math.max(...boxes.map(b => b.y + b.height)) - y0 };
};

// ---------- the layer ----------
// A static host is made position: relative while it holds a layer (the layer is placed in its
// box), and its own inline position is restored when its last layer goes.
const held = new WeakMap();
const hold = host => { const h = held.get(host); if (h) h.n++; else { held.set(host, { n: 1, was: host.style.position }); host.style.position = 'relative'; } };
const release = host => { const h = held.get(host); if (h && !--h.n) { host.style.position = h.was; held.delete(host); } };
// Reads the SVG's placement in its parent (layout reads: call for every SVG before building any).
// Returns null if the SVG isn't laid out. The layer is a div.dl placed after the SVG (golf.css).
export function lift(svg) {
  const M = svg.getScreenCTM(), host = svg.parentNode, hr = host.getBoundingClientRect();
  if (!M || !M.a) return null;
  const s = M.a, ox = M.e - hr.left - host.clientLeft, oy = M.f - hr.top - host.clientTop;   // user (0,0) in the host's box
  const positioned = !held.has(host) && getComputedStyle(host).position !== 'static';   // (relative only because another layer holds it: count this one too)
  let held_ = null;   // the host this layer holds positioned, while attached
  const layer = document.createElement('div');
  layer.className = 'dl'; layer.setAttribute('aria-hidden', 'true');
  // Padded, and snapped to whole device pixels from the SVG's origin, so a copy lands on the same
  // pixel grid as the original and the swap back doesn't shift an edge.
  const q = 1 / (s * devicePixelRatio), snap = v => Math.floor(v / q) * q;
  const pad = (b, p) => { const x = snap(b.x - p), y = snap(b.y - p); return [x, y, Math.ceil((b.x + b.width + p - x) / q) * q, Math.ceil((b.y + b.height + p - y) / q) * q]; };
  const place = (el, [x, y, w, h]) => { el.style.cssText = `left:${ox + x * s}px;top:${oy + y * s}px;width:${w * s}px;height:${h * s}px`; };
  // Stacked as in the original (a ring over its dot, an outline over its fill): z is the order.
  const put = (el, z) => { el.dataset.z = z; layer.insertBefore(el, [...layer.children].find(c => +c.dataset.z > z) || null); };
  // A div holding a small SVG over the box r, with copies of nodes in a <g class="group">, so the
  // page's CSS (the media's opacities, .labels' halo) applies as it does to the originals.
  const svgOf = (nodes, group, [x, y, w, h]) => {
    const sv = document.createElementNS(NS, 'svg'), g = document.createElementNS(NS, 'g');
    sv.setAttribute('viewBox', `${x} ${y} ${w} ${h}`); g.setAttribute('class', group);
    // a filter's region is the group's box: span the whole copy so no stroke is cut
    const r = document.createElementNS(NS, 'rect'); for (const [k, v] of [['x', x], ['y', y], ['width', w], ['height', h], ['fill', 'none']]) r.setAttribute(k, v); g.append(r);
    for (const n of nodes) { const c = n.cloneNode(true); c.removeAttribute('id'); g.append(c); }
    sv.append(g);
    const d = document.createElement('div'); d.append(sv); return d;
  };
  return {
    layer,
    // A positioned copy of nodes over box b (padded by p user units), stacked by z.
    // (its box's corner in user units, as data-ux/uy: years.js maps a mark's geometry through it)
    copy(nodes, group, b, p = 4, z = 0) { const r = pad(b, p), el = svgOf(nodes, group, r); place(el, r); put(el, z); el.dataset.ux = r[0]; el.dataset.uy = r[1]; return el; },
    // A wipe: a clipping box and the copy inside it. Animate the clip from translate(-100%) and
    // the inner from translate(100%) to none, with the same timing, and the copy stays put while
    // the window over it slides open (both transforms, so composited). sweepFrames gives them.
    sweep(nodes, group, b, p = 4, z = 0) {
      const r = pad(b, p), clip = document.createElement('div'), inner = svgOf(nodes, group, r);
      place(clip, r); clip.className = 'dl-clip'; clip.append(inner); put(clip, z);
      return [clip, inner];
    },
    // after `at` (default the SVG lifted): a year switch builds a layer over the old SVG ahead of
    // time and attaches it after the new one, in the same place (years.js)
    attach(at = svg) { at.after(layer); if (!positioned) hold(held_ = at.parentNode); },
    drop() { layer.remove(); if (held_) { release(held_); held_ = null; } },   // connected or not (a figure that has left the page keeps no layer)
  };
}
// Keyframes for sweep's clip and inner, opening along [dx, dy] (a path's drawing direction).
export const sweepFrames = ([dx, dy]) => {
  const v = Math.abs(dy) > 1.5 * Math.abs(dx), sgn = (v ? dy : dx) < 0 ? -1 : 1, f = p => v ? `translateY(${p}%)` : `translateX(${p}%)`;
  return [[{ transform: f(-100 * sgn) }, { transform: 'none' }], [{ transform: f(100 * sgn) }, { transform: 'none' }]];
};

// ---------- building copies a few per frame ----------
// Painting a copy (with its filter) costs main-thread time; built all at once, a chart's copies
// land in one long frame. schedule(job, at, make): make(delay) runs in a frame shortly before the
// time `at` (performance.now() ms), at most 3 per frame, and is told how long until `at` (so its
// animation starts on time). cancel(job) drops a job's unbuilt items.
const queue = []; let pumping = 0;
const pump = () => {
  pumping = 0; const now = performance.now(); let n = 0;
  queue.sort((a, b) => a.at - b.at);
  while (queue.length && queue[0].at - now <= 120 && n < 3) { const it = queue.shift(); it.make(Math.max(0, it.at - performance.now())); n++; }
  if (queue.length) pumping = requestAnimationFrame(pump);
};
export const schedule = (job, at, make) => { queue.push({ job, at, make }); pumping ||= requestAnimationFrame(pump); };
export const cancel = job => { for (let k = queue.length; k--;) if (queue[k].job === job) queue.splice(k, 1); };

// ---------- stillness ----------
let lastScroll = 0;
addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });
export const sinceScroll = () => performance.now() - lastScroll;
// fn once the page hasn't scrolled for ms (and while ok() stays true; check again otherwise).
export const whenStill = (fn, ms = 250, ok = () => true) => { const check = () => ok() ? (sinceScroll() < ms ? setTimeout(check, 120) : fn()) : 0; check(); };
