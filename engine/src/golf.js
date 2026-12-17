// The only script on first load. The live clock (the shown round's "… ago"), and a loader that
// fetches the 3D holes (three.js and rendered assets) only when someone taps one.
import { card, live, text } from './pencil.js';
import { lift, sweepFrames, schedule, cancel, whenStill, sinceScroll, box, len, ends, userBox, union } from './lift.js';
import { guard } from './fresh.js';
import { wind, pennantPath, aim, roll, lineD } from './wind.js';

document.documentElement.classList.add('js');
// A long course name shrinks to fit the Round cell (golf.css estimates it from
// its letter count, --n), in a line box of fixed height, so nothing below moves. This trims what
// the estimate leaves over, down to 11 px ("Lakeside Hills Tom Smith" on a 360 px phone). Only a
// line that overflows is touched.
const shrink = (el, floor) => { for (let f = parseFloat(getComputedStyle(el).fontSize); el.scrollWidth > el.clientWidth + .5 && f > floor; f -= .5) el.style.fontSize = `${f - .5}px`; };
const fitWhere = () => {
  const w = document.querySelector('.hd-where'); if (!w) return;
  w.style.fontSize = ''; shrink(w, 11);
  // the Score note keeps one line: the tees go first ("+22 · member" on a 360 px phone), then
  // "best of the year" (the score's ring says it), then it shrinks a little ("thru 16 · +25")
  const note = document.querySelector('.hd-s .hd-note');
  if (note) {
    note.classList.remove('no-tees', 'no-best'); note.style.fontSize = '';
    const over = () => note.scrollWidth > note.clientWidth + .5;
    if (over()) note.classList.add('no-tees');
    if (over()) note.classList.add('no-best');
    shrink(note, 10.5);
  }
};
(document.fonts?.ready || Promise.resolve()).then(fitWhere);
{ let fw = innerWidth; addEventListener('resize', () => { if (innerWidth !== fw) { fw = innerWidth; fitWhere(); } }); }
// The live clock, as rounds.js sees it: a past round moves it to that round's end.
const clock = { setLast: () => {}, latest: null };
// The page was built from golf.json; a newer round may have landed since. Refetched data is
// applied only when it is the page's own release (fresh.js): otherwise the page reloads once,
// so an old page (an old tab, Safari's back/forward cache) never shows new data in its layout.
let applyFresh = () => {};
const checkRelease = () => fetch('golf.json', { cache: 'no-cache' }).then(r => r.ok ? r.json() : null)
  .then(g => { if (g && guard(g.updated) === 'same') applyFresh(g); }).catch(() => {});
// The back/forward cache restores a page without fetching it: ask again.
addEventListener('pageshow', e => { if (e.persisted) checkRelease(); });
const svg = document.querySelector('svg.pv'), said = document.querySelector('.pv-text');
if (svg) {
  // To the minute: the ticker flips on wall-clock minutes, so seconds would make it lag.
  const toMin = t => Math.floor(t / 60000) * 60000;
  let last = toMin(Date.parse(svg.dataset.last));
  // Where follows a newer round too: its course, and its local calendar date and tee time (the
  // round's start, as written: local time with offset).
  const say = (sel, t) => { const el = document.querySelector(sel); if (el && t) el.textContent = t; };
  // The featured round (the one the page opens on), else the latest: as build-page drew it.
  const featured = g => (g.rounds || []).find(x => x.id === g.featured?.round) || (g.rounds || []).reduce((a, x) => (!a || Date.parse(x.start) > Date.parse(a.start) ? x : a), null);
  const sayRound = g => {
    const r = featured(g);
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(r?.start || ''); if (!m) return;
    say('.hd-date', new Date(Date.UTC(+m[1], m[2] - 1, +m[3])).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }));
    say('.hd-tee', `${(+m[4] % 12) || 12}:${m[5]} ${+m[4] < 12 ? 'am' : 'pm'}`);
    const name = (g.courses?.[r.course]?.short || '').replace(/^The\s+/, ''), w = document.querySelector('.hd-where');
    if (name && w) { w.textContent = name; w.style.setProperty('--n', [...name].length); } fitWhere();
  };
  const sayIt = v => { said.textContent = text(v) === 'just now' ? 'just now' : text(v); };
  // rounds.js: the clock counts from the shown round's end (null: back to the page's own round).
  // Set here, not once the fonts are in: a ?round= link swaps the round before the clock starts.
  let ctl = null;
  clock.latest = last;
  clock.setLast = t => { last = t == null ? clock.latest : toMin(t); ctl?.setLast(last); };
  document.fonts.ready.then(() => {
    // The first write plays when the clock is on screen, so it's seen; then every minute.
    const begin = () => { ctl = live(card(svg, { size: +svg.dataset.size, base: +svg.dataset.base, gap: +(svg.dataset.gap || 9) }), last, { onChange: sayIt }); };
    const io = 'IntersectionObserver' in window ? new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); begin(); } }, { threshold: .6 }) : null;
    io ? io.observe(svg) : begin();
  });
  // The featured round's own end (main's rule); while the picker shows another round, only the
  // page's own round is updated (rounds.js puts it back when that round is shown again).
  applyFresh = g => {
    const r = featured(g), t = r && toMin(Date.parse(r.end || r.start)); if (!t) return;
    clock.latest = t;
    if (document.documentElement.dataset.round) return;
    last = t; ctl?.setLast(t); sayRound(g);
  };
}
(document.fonts?.ready || Promise.resolve()).then(checkRelease);

// The 3D holes ("as fast as possible"). The still is the poster: the
// whole-hole overview. Right after first paint, three.js and the holes load (the first is
// built and its shaders compiled ahead); the hole most in view then crossfades to live 3D at
// the same framing and rests there. A click plays the flyover; a click before the 3D is ready
// waits for it. Save-Data or a slow connection loads nothing until a tap. No WebGL: the stills
// stay, and three.js is never fetched.
// A hole rendered without a still (.past: every round's since 2026-12-16, the featured round's too)
// shows its pencil sketch first; its 3D overview is painted here (hole3d.js still()) once the page
// is quiet, before the hole most in view opens live. No WebGL, or Save-Data: the sketch stays.
let viewer = null, mod = null, gl = null;
const scheme = matchMedia('(prefers-color-scheme: dark)');
const hasGL = () => gl ??= (() => {
  try { const c = document.createElement('canvas'), x = c.getContext('webgl2') || c.getContext('webgl'); x?.getExtension('WEBGL_lose_context')?.loseContext(); return !!x && 'DecompressionStream' in window; } catch { return false; }
})();
const figs = [...document.querySelectorAll('.holecard[data-hole]')];
const no3d = () => { for (const f of figs) f.classList.add('no3d'); };
const load = () => hasGL() ? (viewer ??= import(document.body.dataset.hole3d).then(m => (mod = m))) : Promise.reject(new Error('no WebGL'));
let want = null;   // the hole waiting to open live once the page is quiet (below)
const net = navigator.connection, frugal = !!(net && (net.saveData || /(^|-)2g|3g/.test(net.effectiveType || '')));
// Opening a hole waits for the overview being painted (one renderer: a paint would close it), and
// no paint starts while an open is pending (below); a failed open lets the held-back holes paint.
// A theme switch while a hole loads: the repaint it queued was dropped (an open was pending), and the
// hole may have opened in the old palette, so once the opens are done anything in the old palette is
// rethemed (retheme(), below), a tapped hole's flyover kept.
let opening = 0;
const start = (fig, opts) => { opening++; const was = scheme.matches; return painting.then(load).then(m => m.open(fig, opts)).catch(err => { if (!hasGL()) no3d(); else { fig.classList.add('no3d'); console.error(err); } })
  .finally(() => {
    opening--; if (opening) return;
    if (scheme.matches !== was || stale()) retheme(!!opts?.autoplay && fig.classList.contains('live'));
    else if (!anyLive()) paintPast();
  }); };
const warm = (fig, build) => load().then(m => m.prepare(fig, { build, quiet: () => new Promise(ok => whenQuiet(ok)) })).catch(() => { if (!hasGL()) no3d(); });
const bindHole = fig => {
  fig.dataset.bound = '1';   // (rounds.js binds the holes it puts in the page unless already bound)
  if (frugal) fig.classList.add('frugal');
  fig.querySelector('.go3d')?.addEventListener('click', e => {
    // the tapped hole opens now; a pending auto-open (of the other hole, say) is dropped, not hurried
    e.preventDefault(); fig.classList.add('loading'); want = null; hurry();
    start(fig, { autoplay: true }).finally(() => fig.classList.remove('loading'));
  });
};
for (const fig of figs) bindHole(fig);
// The 3D work (parsing three.js, building a hole, compiling its shaders, crossfading to live 3D)
// is long main-thread work. It waits for a quiet moment (2026-12-13, the draw-in was choppy while
// scrolling): no scroll for 250 ms and no chart drawing in, then idle time. A tap on a hole means
// someone wants it now: from then on nothing waits, and every pending wait is let go at once.
const drawing = new Set();   // charts and tiles mid draw-in (below)
let urgent = false;
const waiting = new Set();
const whenQuiet = fn => {
  if (urgent) return fn();
  let done = false;
  const go = () => { if (done) return; done = true; waiting.delete(go); fn(); };
  waiting.add(go);
  const idle = () => 'requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 400 }) : go();
  const check = () => { if (!done) drawing.size ? setTimeout(check, 150) : whenStill(() => done ? 0 : drawing.size ? check() : idle()); };
  check();
};
const hurry = () => { urgent = true; for (const go of [...waiting]) go(); };
// The sketch-first holes' 3D overviews (hole3d.js still()), painted by one painter: this page's
// holes here, the round picker's through api.holes.paint (rounds.js). Requests queue, so paints
// never overlap (one renderer) and a theme switch paints each hole once (data-painted: the
// palette and width it was painted at). Never a hole out of the page (rounds.js keeps the
// home round's holes detached while another round is shown: painted there they'd be 1 px), and
// nothing while a hole is open live (painting shares the renderer and would close it; the holes
// it held back are painted when it closes, golf3d:closed). A hole that can't be painted keeps
// its sketch. still(): whether the round asking is still shown.
const pastFigs = figs.filter(f => f.classList.contains('past'));
const paintKey = f => `${scheme.matches ? 'd' : 'l'}${Math.round(f.querySelector('.shot3d').clientWidth / 40)}`;
const anyLive = () => !!document.querySelector('.holecard.live');
const paintable = f => f.isConnected && f.querySelector('.shot3d').clientWidth > 0 && !f.classList.contains('no3d');
let painting = Promise.resolve();
const paintNow = async (list, still) => {
  if (!list.some(paintable) || frugal) return;
  if (!hasGL()) { for (const f of list) f.classList.add('no3d'); return; }   // the sketches stay, without the play buttons
  let m; try { m = await load(); } catch { return; }
  for (const f of list) {
    if (!still() || anyLive() || opening) return;   // held back: painted when the live hole closes
    if (!paintable(f) || f.dataset.painted === paintKey(f)) continue;
    const want = paintKey(f), stage = f.querySelector('.shot3d');
    let url; try { url = await m.still(f); } catch (e) { console.warn('golf: 3D paint failed', e); f.classList.add('no3d'); continue; }
    if (!still() || !f.isConnected) { URL.revokeObjectURL(url); return; }   // another round is shown now: painted when it's back
    let img = stage.querySelector('img.snap');
    const fresh = !img;
    if (fresh) { img = document.createElement('img'); img.className = 'snap'; img.alt = f.dataset.alt || ''; img.decoding = 'async'; stage.querySelector('.notes').before(img); }
    else URL.revokeObjectURL(img.src);
    img.src = url;
    try { await img.decode(); } catch {}
    f.dataset.painted = want;
    if (fresh && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const a = img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 320, easing: 'ease-out' });
      a.finished.then(() => f.classList.add('painted'), () => f.classList.add('painted'));
    } else f.classList.add('painted');
  }
};
const paintHoles = (list, still = () => true) => (painting = painting.then(() => paintNow(list, still)).catch(e => console.warn('golf: 3D paint failed', e)));
const paintPast = () => paintHoles(pastFigs);
if (pastFigs.length) document.addEventListener('golf3d:closed', () => paintPast());   // the holes a live one held back
// A theme switch (2026-12-16, David: "The hole previews don't adapt to dark mode"): every painted
// overview is repainted in the other palette, and a hole open live reopens in it, resting. Painting
// shares the renderer and waits while a hole is live, so the live hole is closed first and reopened
// once the paints are done. (Before, hole3d.js reopened it at once and the repaint waited for it to
// close: the other hole kept its old-palette overview until the live one was scrolled far away.)
// The repaint goes out as golf3d:closed, so the round picker's holes (rounds.js) are repainted too.
// The reopen waits until no paint is queued: a second switch mid-paint queues more, and the hole it
// closed (reopen) is kept for that wait. autoplay: the hole was tapped and loading (start()).
let reopen = null;
const stale = () => !frugal && [...document.querySelectorAll('.holecard.past[data-painted]')].some(f => paintable(f) && f.dataset.painted[0] !== (scheme.matches ? 'd' : 'l'));
function retheme(autoplay = false) {
  const f = document.querySelector('.holecard.live');
  if (f) { mod?.close(); reopen = { fig: f, autoplay }; }
  document.dispatchEvent(new Event('golf3d:closed'));
  const settled = () => { const p = painting; p.then(() => {
    if (p !== painting) return settled();   // more was queued meanwhile
    const r = reopen; reopen = null;
    if (r && r.fig.isConnected && !anyLive() && !opening) start(r.fig, { autoplay: r.autoplay });
  }); };
  setTimeout(settled);   // after every listener of this switch has queued its paint
}
scheme.addEventListener('change', () => retheme());
if (!frugal && figs.length && 'IntersectionObserver' in window) {
  const begin = async () => {
    await paintPast();   // the sketch-first holes' overviews first: painting closes a live hole
    figs.forEach((f, i) => warm(f, i === 0));   // the first hole built and compiled, the rest fetched
    const seen = new IntersectionObserver(es => {
      const best = es.filter(e => e.intersectionRatio >= .45).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (!best || want === best.target) return;
      want = best.target;
      whenQuiet(async () => {   // still mostly on screen once the page is quiet
        const f = want; if (!f) return;   // an earlier wait already took it (the best hole changed meanwhile)
        want = null;
        await painting;   // the overviews first (start() waits too; here so the visibility test is current)
        const r = f.getBoundingClientRect();
        if (f.isConnected && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= .45 * r.height) start(f);
      });
    }, { threshold: [.45, .7] });
    for (const fig of figs) seen.observe(fig);
  };
  const soon = () => whenQuiet(begin);
  // After the page has painted and loaded: on a slow phone, load can come first, and parsing
  // three.js then would hold up the first paint.
  const painted = new Promise(ok => { setTimeout(ok, 3000); try { new PerformanceObserver((l, o) => { o.disconnect(); ok(); }).observe({ type: 'paint', buffered: true }); } catch { ok(); } });
  painted.then(() => document.readyState === 'complete' ? soon() : addEventListener('load', soon, { once: true }));
}

// Tap a data point for its details: one hand-lettered note at a time,
// placed by the point and kept inside the screen; tap elsewhere or press Escape to close.
const tipEl = document.createElement('div');
tipEl.className = 'tip'; tipEl.setAttribute('role', 'status'); tipEl.hidden = true;
document.body.append(tipEl);
let tipFor = null;
const hideTip = () => { tipEl.hidden = true; tipFor?.classList.remove('on'); tipFor = null; };
const showTip = el => {
  if (tipFor === el) return hideTip();
  hideTip(); tipFor = el; el.classList.add('on');
  for (const h of el.parentNode.querySelectorAll('[data-tip]')) h.tabIndex = h === el ? 0 : -1;
  tipEl.textContent = el.dataset.tip; tipEl.hidden = false;
  const b = el.getBoundingClientRect(), t = tipEl.getBoundingClientRect();
  const x = Math.max(8, Math.min(innerWidth - t.width - 8, b.left + b.width / 2 - t.width / 2));
  const above = b.top - t.height - 8 > 8 + (el.closest('.block.year') ? yearCover() : 0);   // (not under the sticky year bar)
  tipEl.style.left = `${x + scrollX}px`; tipEl.style.top = `${(above ? b.top - t.height - 8 : b.bottom + 8) + scrollY}px`;
};
document.addEventListener('click', e => { const el = e.target.closest?.('[data-tip]'); if (el) { e.preventDefault(); showTip(el); } else if (!e.target.closest?.('.tip')) hideTip(); });
// One tab stop per chart (roving tabindex): arrows move between its points, Home and End jump.
const KEYS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -Infinity, End: Infinity };
document.addEventListener('keydown', e => {
  if (e.key in KEYS && e.target.matches?.('[data-tip]')) {
    const all = [...e.target.parentNode.querySelectorAll('[data-tip]')], i = all.indexOf(e.target), k = KEYS[e.key];
    const next = all[Math.max(0, Math.min(all.length - 1, Number.isFinite(k) ? i + k : k < 0 ? 0 : all.length - 1))];
    e.preventDefault();
    if (next !== e.target) { next.focus(); showTip(next); }
    return;
  }
  if (e.key === 'Escape') hideTip();
  else if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-tip]')) { e.preventDefault(); showTip(e.target); }
});
addEventListener('resize', hideTip);

// Draw-in: the skeleton (rules, grid, axes, titles, text) is there
// from the start; only the data draws in, once per chart or tile as it comes into view. Points
// first, in order along the chart, then the lines draw through them, then the data labels
// ("broke 95", values) rise and fade in. Tiles that arrive together start in reading order (row,
// then column, from where they sit on screen), 75 ms apart and never more than 450 ms. Emil
// Kowalski's principles: a custom ease-out, interruptible, never blocking reading; reduced
// motion: nothing moves (the inline head script only hides the marks when motion is allowed, and
// shows everything after 3 s whatever happens).
//
// Smooth while scrolling (2026-12-13, "choppy when scrolling down after loading"): WebKit repaints
// a whole SVG whenever anything inside it changes, so animating the marks in place cost
// 100-150 ms a frame on an iPhone (then with a grain filter on the marks; since 2026-12-16 they are
// plain paths drawn at build time, lib/media.mjs). Instead, a chart or tile draws in on a temporary layer above
// it (lift.js, shared with anything else that animates parts of an SVG): each point, line and label is copied into its own small SVG (the same user coordinates,
// so the copy is the same pixels), and only those layers move, by transform and opacity, which the
// compositor animates off the main thread. Points pop in (scale and fade); a line is revealed by
// a clip that sweeps along its drawing direction (a box sliding one way while the line inside
// slides back, both transforms); labels rise and fade. Once the last has landed and the page is
// still, the chart's own marks are shown and the layer removed in the same frame (the one repaint,
// never mid-scroll). The 3D holes' long main-thread work waits for the same quiet (whenQuiet).
// Measured on the iPhone simulator, scrolling after load: frames p95 103-136 ms before, 27-36 ms
// after on the main thread, and the draw-ins themselves off it. Only what's on screen animates: a
// chart starts when 30% of it is in view (scrolling either way), and one that leaves the screen
// mid-draw jumps to its end. The small scorecard marks stay as they were (each is its own tiny
// SVG, cheap to repaint).
// The draw-in as the year switch (years.js) sees it: a new year's SVGs draw in like the page's own.
const drawin = { on: false, live: () => false, finish: () => {}, observe: () => {}, forget: () => {}, now: () => null };
{
  const root = document.documentElement;
  if (root.classList.contains('drawin')) {
    root.dataset.drawin = 'ready';   // the head script's 3 s failsafe stands down
    const OUT = 'cubic-bezier(.23, 1, .32, 1)', INOUT = 'cubic-bezier(.65, 0, .35, 1)';
    const live = new Map();   // scorecard -> its animations; chart or tile -> its draw-in
    const finish = t => { const j = live.get(t); if (j?.finish) j.finish(); else for (const a of j || []) a.finish(); };
    const timing = (points, lines, delay) => {
      const step = Math.min(40, 520 / Math.max(1, points.length));
      const t1 = delay + (points.length ? Math.min(560, points.length * step) : 0);
      return { step, t1, t2: t1 + (lines.length ? 220 : 0) };
    };
    const track = (t, anims, end) => {
      if (!anims.length) return end();
      live.set(t, anims); drawing.add(t);
      Promise.all(anims.map(a => a.finished)).catch(() => {}).then(() => { end(); live.delete(t); drawing.delete(t); });
    };
    // The scorecard: its marks animate in place, as before (tiny separate SVGs).
    const runCard = (t, delay) => {
      const lines = [], points = [];
      for (const el of t.querySelectorAll('svg.mk path')) { const L = len(el), b = box(el); (L < 40 || (b.width < 9 && b.height < 9) ? points : lines).push([el, L, b.x]); }
      const byX = (a, b) => a[2] - b[2]; lines.sort(byX); points.sort(byX);
      const { step, t1 } = timing(points, lines, delay), anims = [];
      t.classList.add('drawn');   // marks become visible; the animations hold each at its start until it plays
      points.forEach(([el], i) => { el.style.transformBox = 'fill-box'; el.style.transformOrigin = 'center';
        anims.push(el.animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: delay + i * step, easing: OUT, fill: 'backwards' })); });
      lines.forEach(([el, L], i) => { el.style.strokeDasharray = `${L} ${L}`;
        const a = el.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: Math.min(560, 240 + L), delay: t1 + i * 30, easing: INOUT, fill: 'backwards' });
        a.finished.then(() => { el.style.strokeDasharray = ''; }, () => {}); anims.push(a); });
      track(t, anims, () => {});
    };
    // A chart or tile's marks in its user units, measured ahead at idle, one chart at a time
    // (getTotalLength on a sketchy path is slow); a chart that arrives first is measured then.
    const geo = new WeakMap();
    const shape = t => {
      let g = geo.get(t);
      if (!g) geo.set(t, g = {
        // a watercolour wash (g.w, media.mjs) is one mark, swept along its longer side; a pencil
        // stroke (.pc) is outlines out and back, so its length is half the outlines'
        marks: [...t.querySelectorAll('g.pen path, g.pen g.w')].filter(el => el.tagName === 'g' || !el.closest('g.w')).map((el, z) => {
          const b = box(el);
          if (el.tagName === 'g') return { el, z, L: 2 * (b.width + b.height), b, d: b.width >= b.height ? [1, 0] : [0, -1] };
          const L = len(el); return { el, z, L: el.classList.contains('pc') ? L / 2 : L, b, d: ends(el, L) };
        }),
        labels: [...t.querySelectorAll('g.labels text:not(.axis)')].map((el, z) => ({ el, z: 1e4 + z, b: userBox(el) })),
      });
      return g;
    };
    // Each copy is built just before its turn (lift.js schedule) and animates from where its
    // schedule says it is. A finished chart holds its copies (fill: both) until the page has been
    // still for a moment, then shows its own marks and drops the layer: that repaint never lands
    // mid-scroll. A chart that leaves the screen swaps at once (nothing to see there).
    const settle = (t, job) => {
      if (job.over) return; job.over = true; cancel(job);
      t.classList.add('drawn'); job.L.drop(); live.delete(t); drawing.delete(t);
      refit();   // the real marks never moved, but fit the selection outlines again once they show (cheap; belt and braces)
    };
    const runChart = (t, delay, L) => {
      if (!L) { t.classList.add('drawn'); return; }
      const m = shape(t), lines = [], points = [];
      for (const k of m.marks) (k.L < 40 || (k.b.width < 9 && k.b.height < 9) ? points : lines).push(k);
      const byX = (a, b) => a.b.x - b.b.x; lines.sort(byX); points.sort(byX);
      const labels = [...m.labels].sort(byX);
      const { step, t1, t2 } = timing(points, lines, delay);
      const job = { L, anims: [], waiting: 0, over: false, finish: () => settle(t, job) };
      const t0 = performance.now();
      const later = (at, make) => { job.waiting++; schedule(job, t0 + at, d => {
        job.anims.push(...make(d));
        if (!--job.waiting) Promise.all(job.anims.map(a => a.finished)).then(() => whenStill(() => settle(t, job), 250, () => !job.over), () => {});
      }); };
      const pop = (k, group, p, kf, o) => later(o.delay, d => [L.copy([k.el], group, k.b, p, k.z).animate(kf, { ...o, delay: d, fill: 'both' })]);
      points.forEach((k, i) => pop(k, 'pen', 4, [{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: delay + i * step, easing: OUT }));
      // Lines: each swept open along its drawing direction. Many (a dense chart) sweep together,
      // left to right, over the time their staggered draws would have taken.
      const sweep = (nodes, b, dir, duration, at, z) => later(at, d => {
        const [clip, inner] = L.sweep(nodes, 'pen', b, 4, z), [kc, ki] = sweepFrames(dir), o = { duration, delay: d, easing: INOUT, fill: 'both' };
        return [clip.animate(kc, o), inner.animate(ki, o)];
      });
      if (lines.length > 16) sweep(lines.map(k => k.el), union(lines.map(k => k.b)), [1, 0], Math.min(1600, (lines.length - 1) * 30 + 420), t1, Math.min(...lines.map(k => k.z)));
      else lines.forEach((k, i) => sweep([k.el], k.b, k.d, Math.min(560, 240 + k.L), t1 + i * 30, k.z));
      labels.forEach((k, i) => pop(k, 'labels', 3, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: t2 + i * 45, easing: OUT }));
      if (!job.waiting) { t.classList.add('drawn'); return; }
      L.attach(); live.set(t, job); drawing.add(t);
      t.parentNode.classList.contains('sr') && t.parentNode.classList.add('rise');   // Earliest tee: the sunrise starts with the draw-in (golf.css, .sky), not at settle()
    };
    const els = [...document.querySelectorAll('svg.chart, svg.tile-svg, .sc')];
    const io = new IntersectionObserver(es => {
      // the batch that arrived together, in reading order by where each sits on screen
      // (once per target: a batch can hold more than one entry for the same chart)
      const seenNow = new Set();
      const now = es.filter(e => e.isIntersecting && !e.target.classList.contains('drawn') && !live.has(e.target) && !seenNow.has(e.target) && seenNow.add(e.target))
        .map(e => { io.unobserve(e.target); const r = e.boundingClientRect; return { t: e.target, row: Math.round(r.top / 24), x: r.left }; });
      now.sort((a, b) => a.row - b.row || a.x - b.x);
      const ms = now.map(q => q.t.matches('svg') ? lift(q.t) : null);   // all layout reads, then all writes
      now.forEach((q, i) => {
        if (q.t.classList.contains('drawn') || live.has(q.t)) return;   // already drawn or drawing: never twice
        const d = Math.min(450, i * 75); q.t.matches('svg') ? runChart(q.t, d, ms[i]) : runCard(q.t, d);
      });
    }, { threshold: .3 });
    // Off screen mid-draw: jump to the end rather than animate where no one sees it.
    // The Earliest tee sunrise (CSS, in the tile's host, golf.css .sky) too, drawing in or not: it
    // runs on past settle(), so a tile that leaves mid-rise jumps to its last frame here.
    const skyEnd = t => { for (const i of t.parentNode.querySelectorAll(':scope > .sky > i')) for (const a of i.getAnimations()) a.finish(); };
    const gone = new IntersectionObserver(es => { for (const e of es) if (!e.isIntersecting) { if (live.has(e.target)) finish(e.target); skyEnd(e.target); } }, { threshold: 0 });
    for (const t of els) { io.observe(t); gone.observe(t); }
    Object.assign(drawin, { on: true, live: t => live.has(t), finish: t => { if (live.has(t)) finish(t); },
      observe: t => { io.observe(t); gone.observe(t); }, forget: t => { io.unobserve(t); gone.unobserve(t); },
      // draw in now, after `delay` ms (a year switch's slide, years.js): returns the layer its
      // copies go on, so the switch can move the whole drawing in from the side, or null
      now: (t, delay) => {
        if (live.has(t)) return null;
        t.classList.remove('drawn'); runChart(t, delay, lift(t)); gone.observe(t);
        return live.get(t)?.L?.layer || null;
      } });
    // A new width mid-draw: the layer's copies were placed for the old one, so end now (the
    // chart's own marks reflow with the page).
    let drawW = innerWidth;
    addEventListener('resize', () => { if (innerWidth === drawW) return; drawW = innerWidth; for (const [t, j] of [...live]) if (j.finish) finish(t); });
    // measure the charts ahead, one per idle moment
    const ahead = els.filter(t => t.matches('svg'));
    const next = d => { while (ahead.length && (!d || d.timeRemaining() > 4)) shape(ahead.shift()); if (ahead.length) idle(next); };
    const idle = f => 'requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 2000 }) : setTimeout(f, 200);
    idle(next);
  }
}

// Selection outlines ("must enclose the whole data element, with enough even
// padding"). Each tappable rectangle in a chart or tile was a fixed cell; here it is refitted to
// the element itself: the union of the marks and labels inside its cell (grid lines left out),
// padded evenly by about 7 px on all four sides. The padding shrinks evenly where the box would
// leave its tile, and toward a neighbour's down to about 4 px (only one outline shows at a time).
const PAD_PX = 7, MIN_PX = 4;
function fitSelections() {
  for (const svg of document.querySelectorAll('svg.tile-svg, svg.chart')) {
    const rects = [...svg.querySelectorAll('rect.hit')];
    if (!rects.length || !svg.getClientRects().length) continue;
    const ctm = svg.getScreenCTM(); if (!ctm) continue;
    const inv = ctm.inverse(), toUser = (x, y) => new DOMPoint(x, y).matrixTransform(inv);
    const unit = 1 / Math.hypot(ctm.a, ctm.b), pad = PAD_PX * unit, floor = MIN_PX * unit;   // SVG units per px (the drawing may be letterboxed in a wide tile)
    // the limit is the tile (the drawing may spill into its padding), else the drawing
    const host = svg.closest('figure') || svg, hr = host.getBoundingClientRect(), h0 = toUser(hr.left + 1, hr.top + 1), h1 = toUser(hr.right - 1, hr.bottom - 1);
    const lim = { x0: Math.min(h0.x, h1.x), y0: Math.min(h0.y, h1.y), x1: Math.max(h0.x, h1.x), y1: Math.max(h0.y, h1.y) };
    const marks = [...svg.querySelectorAll('text, g.pen > *, circle:not(.hit), ellipse, path, polyline, polygon, line, rect:not(.hit)')]
      .filter(el => !el.closest('.hit') && !/\bgrid/.test(el.getAttribute('class') || '') && el.getClientRects().length)
      .map(el => { const r = el.getBoundingClientRect(), a = toUser(r.left, r.top), b = toUser(r.right, r.bottom); return { x0: Math.min(a.x, b.x), y0: Math.min(a.y, b.y), x1: Math.max(a.x, b.x), y1: Math.max(a.y, b.y) }; })
      .filter(m => m.x1 - m.x0 > .01 || m.y1 - m.y0 > .01);
    const boxes = rects.map(rc => {
      const d = rc.dataset;
      if (!d.ox) Object.assign(d, { ox: rc.getAttribute('x'), oy: rc.getAttribute('y'), ow: rc.getAttribute('width'), oh: rc.getAttribute('height') });
      const c = { x0: +d.ox, y0: +d.oy, x1: +d.ox + +d.ow, y1: +d.oy + +d.oh }, ca = (c.x1 - c.x0) * (c.y1 - c.y0);
      let u = null;
      for (const m of marks) {   // a mark belongs to this element when nearly all of it sits in the cell
        const ma = Math.max(1e-6, (m.x1 - m.x0) * (m.y1 - m.y0)), ix = Math.max(0, Math.min(m.x1, c.x1) - Math.max(m.x0, c.x0)), iy = Math.max(0, Math.min(m.y1, c.y1) - Math.max(m.y0, c.y0));
        const inside = (m.x1 - m.x0 < .01 || m.y1 - m.y0 < .01) ? (m.x0 >= c.x0 - .5 && m.x1 <= c.x1 + .5 && m.y0 >= c.y0 - .5 && m.y1 <= c.y1 + .5) : ix * iy / ma >= .7;
        if (!inside || ma > ca * 4) continue;
        u = u ? { x0: Math.min(u.x0, m.x0), y0: Math.min(u.y0, m.y0), x1: Math.max(u.x1, m.x1), y1: Math.max(u.y1, m.y1) } : { ...m };
      }
      return { rc, u, p: u ? Math.max(0, Math.min(pad, u.x0 - lim.x0, lim.x1 - u.x1, u.y0 - lim.y0, lim.y1 - u.y1)) : 0 };
    });
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {   // neighbours: shrink evenly so they don't meet
      const A = boxes[i], B = boxes[j]; if (!A.u || !B.u) continue;
      const gx = Math.max(B.u.x0 - A.u.x1, A.u.x0 - B.u.x1), gy = Math.max(B.u.y0 - A.u.y1, A.u.y0 - B.u.y1), gap = Math.max(gx, gy);
      if (gap > 0 && A.p + B.p > gap - .5 * unit) { const q = Math.max(floor, (gap - .5 * unit) / 2); A.p = Math.min(A.p, q); B.p = Math.min(B.p, q); }
    }
    // Only what changed: a refit that lands mid-scroll and finds the same boxes writes nothing, so
    // WebKit doesn't repaint the chart's SVG for no change.
    const put = (rc, k, v) => { if (rc.getAttribute(k) !== v) rc.setAttribute(k, v); };
    for (const { rc, u, p } of boxes) {
      if (!u) continue;
      put(rc, 'x', (u.x0 - p).toFixed(2)); put(rc, 'y', (u.y0 - p).toFixed(2));
      put(rc, 'width', (u.x1 - u.x0 + 2 * p).toFixed(2)); put(rc, 'height', (u.y1 - u.y0 + 2 * p).toFixed(2));
      put(rc, 'rx', Math.min(3 * unit, p).toFixed(2));
    }
  }
}
// Refitted whenever the measurements can change, once per frame at most: when the hand font
// arrives (fonts.ready can resolve before the SVG text has even asked for it, and a fit with the
// fallback font's metrics left a selection 0.3 px from its mark), when the page has loaded, and
// when any chart's box changes size (layout settling, the width changing).
let fitQueued = false;
const refit = () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitSelections(); }); } };
(document.fonts?.ready || Promise.resolve()).then(refit);
document.fonts?.addEventListener?.('loadingdone', refit);
addEventListener('load', refit);
const ro = window.ResizeObserver ? new ResizeObserver(refit) : null;
if (ro) for (const svg of document.querySelectorAll('svg.tile-svg, svg.chart')) ro.observe(svg);
else addEventListener('resize', refit);

// The sticky year bar (golf.css .yh). .stuck once it has reached the top of the screen (for its
// hairline): a 1 px marker just above it (no height in the layout) leaves the top of the screen,
// less the bar's own top (--yh-top), as the bar sticks. --yh-h is its height, for the
// scroll-margin of what is under it. yearCover() is how much of the top of the screen it covers
// for the charts and tiles under it (its stuck top and height: they are always below it, so this
// holds stuck or not), for the tips here and for years.js (what's under it is off screen).
let yearBar = document.querySelector('.block.year > .yh nav.ys')?.closest('.yh') || null;   // (one year: no switcher, nothing sticks)
if (yearBar && getComputedStyle(yearBar).position !== 'sticky') yearBar = null;   // (a browser without :has(): it stays in place)
const yearCover = () => yearBar ? (parseFloat(getComputedStyle(yearBar).top) || 0) + yearBar.offsetHeight : 0;
if (yearBar) {
  const sec = yearBar.parentNode, setH = () => sec.style.setProperty('--yh-h', `${yearBar.offsetHeight}px`);
  let watch = null;
  setH(); if (window.ResizeObserver) new ResizeObserver(() => { setH(); watch?.(); }).observe(yearBar);
  if ('IntersectionObserver' in window) {
    const mark = document.createElement('i');
    mark.setAttribute('aria-hidden', 'true'); mark.style.cssText = 'display:block;height:1px;margin-bottom:-1px;visibility:hidden';
    yearBar.before(mark);
    // "<year>, in numbers" cut by the stuck bar's bottom edge (.cut): its text is under the bar, so
    // its pencil underline, peeking out below it right under the bar's own, fades (golf.css;
    // 2026-12-16: two underlines under "The year").
    const heads = [...sec.querySelectorAll(':scope > .block.numbers > .printed-h')];
    let io = null, cut = null, key0 = null;
    watch = () => {   // (the safe area's top changes with the orientation, the bar's height with the width)
      const top = parseFloat(getComputedStyle(yearBar).top) || 0, h = yearBar.offsetHeight, key = `${top} ${h}`;
      if (key === key0) return; key0 = key;
      io?.disconnect(); cut?.disconnect();
      // (the root runs from the bar's stuck top far down the page, so the marker crossing that top
      // edge always notifies: with a screen-high root, a jump from below the screen to above it, a
      // link or a fast fling, crossed no edge and the bar stayed unstuck, as on iOS 2026-12-16)
      io = new IntersectionObserver(es => { const e = es[es.length - 1]; yearBar.classList.toggle('stuck', !e.isIntersecting && e.boundingClientRect.top < top); }, { rootMargin: `${-top}px 0px 100000px 0px` });
      io.observe(mark);
      // (the same kind of root, from the bar's bottom: a heading is cut while only part of it is in)
      cut = new IntersectionObserver(es => { for (const e of es) e.target.classList.toggle('cut', e.isIntersecting && e.intersectionRatio < 1); }, { rootMargin: `${-(top + h)}px 0px 100000px 0px`, threshold: [0, 1] });
      for (const n of heads) cut.observe(n);
    };
    watch(); addEventListener('resize', watch);
  }
}

// Past years: the switcher in "The year" heading. Its code (years.js, its own module) loads only
// when wanted: the switcher hovered, focused or touched, a ?year= link, or "The year" near the
// screen once the page has loaded and is still and idle (never during the page load: the years
// are about 64 KB). A click before then waits for it.
{
  const nav = document.querySelector('nav.ys');
  if (nav) {
    let ctl = null;
    const api = { lift: { lift, box, union, sweepFrames, whenStill, sinceScroll }, drawin, refit, hideTip, cover: yearCover, watch: svg => { ro?.observe(svg); refit(); puttWatch(svg); }, unwatch: svg => { ro?.unobserve(svg); puttUnwatch(svg); } };
    const load = () => ctl ??= import(nav.dataset.js).then(m => m.initYears(api));
    let ready = false;
    nav.addEventListener('click', e => {
      const a = e.target.closest('a[data-year]');
      if (ready || !a || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); load().then(c => c?.show(+a.dataset.year)).catch(() => { location.href = a.href; });
    });
    // years.js failed: the page stays on the current year, so the URL drops ?year= to agree with
    // it (as years.js does for a fragment that fails), and nothing stays hidden
    const failed = () => {
      document.documentElement.classList.remove('yr-wait');
      const q = new URLSearchParams(location.search);
      if (!q.has('year')) return;
      q.delete('year'); const qs = q.toString();
      history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
    };
    const go = () => load().then(() => { ready = true; }, failed);
    if (new URLSearchParams(location.search).has('year')) go();
    else if ('IntersectionObserver' in window) {
      const watch = () => {
        const near = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { near.disconnect(); whenStill(() => ('requestIdleCallback' in window ? requestIdleCallback(go, { timeout: 2000 }) : setTimeout(go, 200))); } }, { rootMargin: '400px 0px' });
        near.observe(nav.closest('section'));
      };
      if (document.readyState === 'complete') watch(); else addEventListener('load', watch, { once: true });
    }
    nav.addEventListener('pointerenter', go, { once: true }); nav.addEventListener('focusin', go, { once: true }); nav.addEventListener('touchstart', go, { once: true, passive: true });
  }
}


// Past rounds: the two arrow buttons after "Round" in the header. Their code
// (rounds.js, its own module) loads only when wanted: a button hovered, focused or touched, or a
// ?round= link (the head keeps what follows the round hidden, at most 3 s, until it's swapped in).
// A click before then waits for it. Nothing is fetched on a plain page load.
{
  const nav = document.querySelector('.rp');
  if (nav) {
    let ctl = null, ready = false;
    const holes = {
      bind: bindHole,
      viewer: () => hasGL() ? load() : Promise.reject(new Error('no WebGL')),
      paint: paintHoles,
      leave: () => { want = null; viewer?.then(m => m.close(), () => {}); },
    };
    const api = { lift: { lift, box, union, whenStill, sinceScroll }, drawin, refit, hideTip, clock, fitWhere, holes, frugal, recheck: checkRelease };
    const load2 = () => ctl ??= import(nav.dataset.js).then(m => m.initRounds(api));
    const failed = () => {
      document.documentElement.classList.remove('rd-wait');
      const q = new URLSearchParams(location.search);
      if (!q.has('round')) return;
      q.delete('round'); const qs = q.toString();
      history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
    };
    const go = () => load2().then(() => { ready = true; }, failed);
    nav.addEventListener('click', e => {
      const b = e.target.closest('button[data-step]');
      if (ready || nav.dataset.ready || !b || b.getAttribute('aria-disabled') === 'true') return;
      e.preventDefault(); load2().then(c => c?.step(+b.dataset.step)).catch(failed);
    });
    if (new URLSearchParams(location.search).has('round')) go();
    nav.addEventListener('pointerenter', go, { once: true }); nav.addEventListener('focusin', go, { once: true }); nav.addEventListener('touchstart', go, { once: true, passive: true });
  } else document.documentElement.classList.remove('rd-wait');
}
// The Putts per hole flag's ball: an endless run of missed putts, with a putt's physics. Each rolls
// in from a random point just off the green, fading in as it comes, toward the cup, fast and
// slowing evenly (rolling friction, A). Never a make: it lips out (lipOut), stops short, runs long
// past the cup, misses left or right, or dies right on the edge, stopping dead. It rests a second
// where it stopped and fades out there. Each is set up with its orange alignment line on top,
// pointing at the hole, and the line turns with the distance rolled (wind.js aim, roll). It runs
// while the tile is on screen and the tab is shown; a tap (not on a bar's tip) strikes the next one
// at once. With reduced motion the ball stays where the page drew it (charts.mjs lipRest). Only the
// ball's transform and opacity change, from requestAnimationFrame. Inches on the green from the cup
// centre (x right, z toward the camera), the cup and ball 1.75x as drawn.
const PI = Math.PI, A = 28, RIM = 3.65, CUP = 3.72;
const inGreen = (x, z) => ((x + 3.5) / 25) ** 2 + ((z - 3.2) / 25) ** 2 < 1;
// a stretch of constant acceleration a from speed v over distance L: its time and its distance at t
const leg = (v, a, L) => { const v1 = Math.sqrt(Math.max(0, v * v + 2 * a * L)); return { T: a ? (v1 - v) / a : L / v, s: t => v * t + a * t * t / 2 }; };
// a putt that rolls straight from P0 along w and stops dead after d, slowing evenly
const rollTo = (P0, w, d) => {
  const r = leg(Math.sqrt(2 * A * d), -A, d);
  return { T: r.T, at: t => { const s = r.s(Math.min(t, r.T)); return [P0[0] + w[0] * s, P0[1] + w[1] * s, 0]; } };
};
// A lip-out: the ball catches the lip on its tangent, its centre riding just outside the cup's edge,
// picks up a little speed as it drops onto it (the first stretch, to 1.35x), then slows evenly round
// the rest of its ride (anywhere from 60 to 330 degrees) and leaves on the tangent at the speed it
// still has, rolling out to rest. A longer ride needs more pace going in: the speeds are worked back
// from the exit (vx), so it never stops on the rim.
const lipOut = (q, P0) => {
  const R = CUP + .2, dir = q() < .5 ? -1 : 1, turn = (60 + q() * 270) * PI / 180, LIP = Math.min(PI / 3, turn / 3), ar = 40, vx = 14 + q() * 8;
  // where it catches the lip: the point whose tangent runs back to the start
  let w = [-P0[0], -P0[1]], th0 = 0, E = [0, 0];
  for (let i = 0; i < 6; i++) { th0 = Math.atan2(w[1], w[0]) - dir * PI / 2; E = [R * Math.cos(th0), R * Math.sin(th0)]; const m = Math.hypot(E[0] - P0[0], E[1] - P0[1]); w = [(E[0] - P0[0]) / m, (E[1] - P0[1]) / m]; }
  const L1 = Math.hypot(E[0] - P0[0], E[1] - P0[1]), sUp = R * LIP, sDown = R * (turn - LIP);
  const vp = Math.sqrt(vx * vx + 2 * ar * sDown), ve = vp / 1.35;
  const roll = leg(Math.sqrt(ve * ve + 2 * A * L1), -A, L1), drop = leg(ve, (vp * vp - ve * ve) / (2 * sUp), sUp), ride = leg(vp, -ar, sDown);
  const th1 = th0 + dir * turn, o = [R * Math.cos(th1), R * Math.sin(th1)], tx = [-dir * Math.sin(th1) + .3 * Math.cos(th1), dir * Math.cos(th1) + .3 * Math.sin(th1)], tn = Math.hypot(...tx), x = [tx[0] / tn, tx[1] / tn];
  let v = vx; while (v > 8 && !inGreen(o[0] + x[0] * v * v / (2 * A), o[1] + x[1] * v * v / (2 * A))) v -= 1;   // it rolls out on the green
  const out = leg(v, -A, v * v / (2 * A)), rim = drop.T + ride.T;
  const onRim = (s, t) => { const g = th0 + dir * s / R; return [R * Math.cos(g), R * Math.sin(g), .35 * Math.sin(PI * t / rim)]; };
  return { T: roll.T + rim + out.T, at: t => {
    if (t < roll.T) { const s = roll.s(t); return [P0[0] + w[0] * s, P0[1] + w[1] * s, 0]; }
    if ((t -= roll.T) < drop.T) return onRim(drop.s(t), t);
    if (t < rim) return onRim(sUp + ride.s(t - drop.T), t);
    const s = out.s(Math.min(t - rim, out.T)); return [o[0] + x[0] * s, o[1] + x[1] * s, 0];
  } };
};
// every kind of miss as likely as the others
const KINDS = ['short', 'long', 'left', 'right', 'lip', 'edge'];
const miss = (q = Math.random) => {
  const kind = KINDS[Math.floor(q() * KINDS.length)];   // kept while a start that won't stay on the green is redrawn
  for (;;) {
    const ph = q() * 2 * PI, P0 = [-3.5 + 31 * Math.cos(ph), 3.2 + 31 * Math.sin(ph)];
    if (kind === 'lip') return lipOut(q, P0);
    const D = Math.hypot(...P0), u = [-P0[0] / D, -P0[1] / D], n = [-u[1], u[0]], side = q() < .5 ? -1 : 1;
    // the miss: how far off line it passes the cup (b) and how far it rolls (d)
    const [b, d] = kind === 'short' ? [(q() - .5) * 2, D - CUP - 2 - q() * 6]
      : kind === 'edge' ? [(q() - .5) * 1.5, D - CUP - .3]
      : kind === 'long' ? [side * (CUP + 1.5 + q() * 3), D + 8 + q() * 10]
      : [(kind === 'left' ? -1 : 1) * (CUP + 2.5 + q() * 7), D - 3 + q() * 10];
    const aim = [u[0] * D + n[0] * b, u[1] * D + n[1] * b], m = Math.hypot(...aim), w = [aim[0] / m, aim[1] / m];
    if (inGreen(P0[0] + w[0] * d, P0[1] + w[1] * d)) return rollTo(P0, w, d);
  }
};
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const OUT = .3, BEAT = .15, IN = .4, REST = 1;   // fade out where it stopped, a beat with no ball, fade in as it rolls on
const ease = (() => {   // cubic-bezier(.23, 1, .32, 1), the page's ease-out
  const cx = .69, bx = -.06, ax = .37, cy = 3, by = -3, ay = 1, X = t => ((ax * t + bx) * t + cx) * t;
  return x => { let t = x; for (let i = 0; i < 6; i++) { const d = (3 * ax * t + 2 * bx) * t + cx; t -= (X(t) - x) / d; } return ((ay * t + by) * t + cy) * t; };
})();
// the transform is measured from where the page drew the ball (data-putt: scale, the camera's sine
// and cosine, that rest point and the ball's radius in px); the mark rolls with each step it takes
const show = (b, p, k) => {
  const [U, sq, up, rx, rz, br] = b._d, o = b._at;
  if (o && k && Math.hypot(p[0] - o[0], p[1] - o[1]) < 3) {
    roll(b._mk, p[0] - o[0], p[1] - o[1], br / U); b._m.setAttribute('d', lineD(b._mk, br, sq, up));
  }
  b._at = p; b._k = k;
  b.setAttribute('transform', `translate(${((p[0] - rx) * U).toFixed(2)} ${((p[1] - rz) * U * sq + p[2] * U * up).toFixed(2)})`);
  b.setAttribute('opacity', k.toFixed(2));
};
const again = b => { clearTimeout(b._next); if (b._on && !document.hidden) b._next = setTimeout(() => putt(b), REST * 1000); };
const putt = b => {
  if (reduced()) return;
  cancelAnimationFrame(b._raf); clearTimeout(b._next);
  const from = b._at || [b._d[3], b._d[4], 0], k0 = b._k ?? 1, p = miss(), t0 = performance.now(), go = OUT + BEAT, end = go + p.T;
  let set = false;   // the new ball's line, on top and pointing at the hole, once it has moved there
  const setUp = () => { if (set) return; set = true; const [, sq, up, , , br] = b._d, s = p.at(0); b._mk = aim(-s[0], -s[1]); b._at = null; b._m.setAttribute('d', lineD(b._mk, br, sq, up)); };
  const step = now => {
    const t = (now - t0) / 1000;
    if (t < OUT) show(b, from, k0 * (1 - ease(t / OUT)));
    else if (t < go) { setUp(); show(b, p.at(0), 0); }
    else { setUp(); show(b, p.at(Math.min(t - go, p.T)), ease(Math.min(1, (t - go) / IN))); }
    if (t < end) b._raf = requestAnimationFrame(step); else { b._raf = 0; again(b); }
  };
  b._raf = requestAnimationFrame(step);
};
const ballIO = 'IntersectionObserver' in window ? new IntersectionObserver(es => {
  for (const e of es) {
    const b = e.target.querySelector('.wcb'); if (!b) continue;
    b._on = e.isIntersecting; clearTimeout(b._next);
    if (b._on && !b._raf) b._next = setTimeout(() => putt(b), 500);
  }
}, { threshold: .6 }) : null;
document.addEventListener('click', e => {
  if (e.target.closest?.('[data-tip]')) return;   // a bar's tip, not the putt
  const b = e.target.closest?.('svg')?.querySelector('.wcb'); if (b?._d) putt(b);
});
document.addEventListener('visibilitychange', () => { for (const b of document.querySelectorAll('.wcb')) if (b._d && !b._raf) again(b); });
// The flag waves in the wind (wind.js), gusting on and off, while its tile is on screen and the tab
// is shown; at most 30 frames a second, and still with reduced motion.
const flags = new Set(), blow = wind();
let flagRaf = 0, flagLast = 0;
const flap = now => {
  flagRaf = flags.size && !document.hidden ? requestAnimationFrame(flap) : 0;
  if (now - flagLast < 31) return;
  const { g, ph } = blow(Math.min(.1, (now - flagLast) / 1000)); flagLast = now;
  for (const f of flags) { const [x, y, w, h] = f._d; f.setAttribute('d', pennantPath(x, y, w, h, g, ph)); }
};
const flapOn = () => { if (!flagRaf && flags.size && !document.hidden) { flagLast = performance.now(); flagRaf = requestAnimationFrame(flap); } };
const flagIO = 'IntersectionObserver' in window ? new IntersectionObserver(es => { for (const e of es) for (const f of e.target.querySelectorAll('.wcf')) e.isIntersecting ? flags.add(f) : flags.delete(f); flapOn(); }) : null;
document.addEventListener('visibilitychange', flapOn);
// The putting tile's SVG (this page's, or one a year switch swaps in: api.watch and unwatch)
function puttWatch(svg) {
  if (reduced()) return;
  const b = svg.querySelector('.wcb'), fs = svg.querySelectorAll('.wcf');
  if (b) { b._d = b.dataset.putt.split(' ').map(Number); b._m = b.querySelector('.wcm'); b._mk ??= aim(-b._d[3], -b._d[4]); ballIO?.observe(svg); }
  for (const f of fs) f._d = f.dataset.flag.split(' ').map(Number);
  if (fs.length) flagIO?.observe(svg);
}
function puttUnwatch(svg) {
  const b = svg.querySelector('.wcb'), fs = svg.querySelectorAll('.wcf');
  if (b) { ballIO?.unobserve(svg); b._on = false; cancelAnimationFrame(b._raf); b._raf = 0; clearTimeout(b._next); }
  if (fs.length) { flagIO?.unobserve(svg); for (const f of fs) flags.delete(f); }
}
for (const n of document.querySelectorAll('.wcb, .wcf')) puttWatch(n.ownerSVGElement);
