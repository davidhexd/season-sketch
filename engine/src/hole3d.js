// The live 3D holes. golf.js imports this right after the page's first paint. One shared
// WebGL renderer is moved into whichever hole is open. A hole opens resting on its whole-hole
// overview, the same framing as its still; a click (or the play button) plays the flyover, and
// any drag, pinch or wheel takes over from the current pose (orbit, zoom and pan). Frames
// render only while flying or interacting. A hole that leaves the viewport pauses; one that is
// far away is closed and its GPU memory released. Any failure (no WebGL, a lost context, a
// missing asset) leaves the still in place.
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildHole, placeCamera, layoutNotes, ASPECT } from './scene.js';
import { plan, at } from './flyover.js';
import { Painterly } from './post.js';
import { decodeMaps } from './ground.js';
THREE.ColorManagement.enabled = false;

const dark = matchMedia('(prefers-color-scheme: dark)');
const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer = null, active = null, broken = false, opening = null;

function fail(err) {
  if (err) console.warn('golf 3D unavailable:', err);
  for (const f of document.querySelectorAll('.holecard')) f.classList.add('no3d');
  broken = true;
  if (active) close();
}

function ensureRenderer() {
  if (renderer) return renderer;
  const canvas = document.createElement('canvas');
  canvas.className = 'gl';
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('context lost'); });
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setClearColor(0, 0);   // Painterly clears to the card's paper colour each frame
  return renderer;
}

// A hole's files: scene data, heights and the ground's maps; the same for every screen and theme
// (the ground is painted here, ground.js).
const urls = fig => {
  const dir = new URL(fig.dataset.hole, location.href), f = JSON.parse(fig.dataset.files), at = name => new URL(f[name], dir).href;
  return { json: at('hole.json'), terrain: at('terrain.bin'), maps: at('maps.bin') };
};
// Ahead of the hole being seen: fetch its files (cheap; nothing touches the GPU), or with
// build, also build the scene and compile its shaders (and the gouache pass's), so open() is instant.
const warmed = new Set(), built = new Map();
export function prepare(fig, { build = false, quiet = null } = {}) {
  if (broken) return;
  const theme = dark.matches ? 'dark' : 'light';
  if (!warmed.has(fig)) { warmed.add(fig); for (const u of Object.values(urls(fig))) fetch(u).catch(() => {}); }
  if (build && !built.has(fig)) {
    const p = (async () => {
      await quiet?.();   // golf.js: never while the page scrolls or a chart draws in (long main-thread work)
      const r = ensureRenderer(), hole = await load(fig, theme);
      await quiet?.();
      const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000); cam.layers.enableAll();
      placeCamera(cam, hole.views.final);
      if (r.extensions.has('KHR_parallel_shader_compile')) await r.compileAsync(hole.scene, cam); else r.compile(hole.scene, cam);   // Safari has no parallel compile
      // the gouache pass's shaders too (a cold Safari compiles each program on first use)
      const fx = new Painterly(r, 'kuwahara', theme);
      for (const m of Object.values(fx.mats)) { fx.quad.material = m; r.compile(fx.qs, fx.qcam); }
      // and one tiny frame: Safari (ANGLE on Metal) defers the real shader compile to the first
      // draw, about half a second on a cold visit, so pay it here at idle, not on the tap
      if (!active) { r.setPixelRatio(1); r.setSize(4, 3, false); fx.render(hole.scene, cam); }
      return { hole, theme, fx };
    })();
    p.catch(() => built.delete(fig));
    built.set(fig, p);
  }
}

// Terrain: Uint16 centimetres, each row stored as differences from the previous value (wrapping),
// gzipped by the course-renderer (the CDN doesn't compress binary). maps.bin: the same, as bytes (ground.js).
const inflate = res => new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
async function load(fig, theme) {
  const u = urls(fig), ok = r => { if (!r.ok) throw new Error(r.status); return r; };
  const [data, tbuf, mbuf] = await Promise.all([
    fetch(u.json).then(ok).then(r => r.json()), fetch(u.terrain).then(ok).then(inflate), fetch(u.maps).then(ok).then(inflate)]);
  const n = data.gw * data.gh, all = new Uint16Array(tbuf, 0, n), w = data.gw;
  for (let k = 0; k < n; k += w) for (let x = 1; x < w && k + x < n; x++) all[k + x] = (all[k + x] + all[k + x - 1]) & 0xffff;
  const heights = Float32Array.from(all, v => v / 100);
  return buildHole(data, { heights, maps: decodeMaps(mbuf, data.gw, data.gh), theme });
}

export function close() {
  const a = active; active = null;
  if (!a) return;
  cancelAnimationFrame(a.raf);
  a.io.disconnect(); a.ro.disconnect(); a.ctl.dispose(); a.hole.dispose();
  renderer?.renderLists.dispose();
  renderer?.domElement.remove();
  a.fig.classList.remove('live', 'flying', 'flown');
  a.notesEl.innerHTML = a.stillNotes; a.notesEl.removeAttribute('aria-hidden');
  a.measure.remove(); a.fx?.dispose();
}

// A past round's hole has no rendered still (rounds.js): paint its whole-hole overview once, in the
// framing the live view opens on, and hand it back as an image URL (WebP). Uses the shared
// renderer, so an open hole is closed first. The caller owns the URL (revokeObjectURL).
export async function still(fig) {
  if (broken) throw new Error('3D unavailable');
  if (opening) await opening.catch(() => {});
  if (active) close();
  const stage = fig.querySelector('.shot3d'), theme = dark.matches ? 'dark' : 'light';
  const w = Math.max(1, stage.clientWidth), h = Math.round(w / ASPECT), dpr = Math.min(devicePixelRatio, 2);
  const r = ensureRenderer(), hole = await load(fig, theme);
  let fx = null;
  try {
    const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000); cam.layers.enableAll();
    placeCamera(cam, hole.views.final);
    r.setPixelRatio(dpr); r.setSize(w, h, false);
    hole.shared.res.value.set(w, h); hole.shared.dpr.value = dpr; hole.shared.focus.value.copy(hole.views.final.target);
    hole.sizeBall(cam);
    fx = new Painterly(r, 'kuwahara', theme); fx.render(hole.scene, cam);
    // read back in the same task as the draw (no preserveDrawingBuffer needed)
    const c = document.createElement('canvas'); c.width = r.domElement.width; c.height = r.domElement.height;
    c.getContext('2d').drawImage(r.domElement, 0, 0);
    const blob = await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('no image')), 'image/webp', .92));
    return URL.createObjectURL(blob);
  } finally { fx?.dispose(); hole.dispose(); r.renderLists.dispose(); }
}

// Play (or replay) the flyover of the hole that's open live; false if it isn't.
export function play(fig) { if (active?.fig !== fig) return false; active.flyover(); return true; }

// Open a hole live, resting on the whole-hole overview (the same framing as its still, so the
// swap doesn't move). autoplay: then play the flyover (a click on the still that loaded it).
export async function open(fig, { autoplay = false } = {}) {
  if (broken) return;
  if (opening) { await opening.catch(() => {}); return open(fig, { autoplay }); }   // one at a time, none dropped
  if (active?.fig === fig) { if (autoplay) play(fig); return; }
  if (!autoplay && active?.fly) return;   // never cut away from a flyover someone is watching
  return (opening = (async () => {
    if (active) close();
    const stage = fig.querySelector('.shot3d');
    fig.classList.add('loading');
    try {
      const r = ensureRenderer(), theme = dark.matches ? 'dark' : 'light';
      const pre = built.get(fig) && await built.get(fig).catch(() => null); built.delete(fig);
      const reuse = pre && pre.theme === theme;
      if (pre && !reuse) { pre.hole.dispose(); pre.fx.dispose(); }
      const hole = reuse ? pre.hole : await load(fig, theme);
      if (broken) { hole.dispose(); return; }
      const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000);
      stage.prepend(r.domElement);
      const ctl = new OrbitControls(cam, r.domElement);
      ctl.enableDamping = true; ctl.dampingFactor = .085;   // momentum: a drag coasts to rest (physical, Emil's principles)
      ctl.minDistance = 35; ctl.maxDistance = Math.max(hole.lineLen * 1.35 + 120, hole.views.final.r * 1.25);
      ctl.minPolarAngle = .25; ctl.maxPolarAngle = 1.32; ctl.zoomToCursor = true;
      // Pan as well as orbit and zoom: two fingers, or right-drag / shift-drag;
      // across the ground, held to the hole by clampTarget below.
      ctl.enablePan = true; ctl.screenSpacePanning = false;
      // The live callouts are redrawn every frame; the still's alt text already lists the shots.
      const notesEl = fig.querySelector('.notes'), measure = document.createElement('span');
      measure.className = 'note'; measure.style.visibility = 'hidden'; notesEl.after(measure);
      const stillNotes = notesEl.innerHTML;   // the still's callouts, restored on close (save before clearing)
      notesEl.setAttribute('aria-hidden', 'true'); notesEl.innerHTML = '';
      const widthOf = html => { measure.innerHTML = html; return measure.offsetWidth; };
      const a = active = { fig, hole, cam, ctl, theme, notesEl, measure, stillNotes, dpr: Math.min(devicePixelRatio, 2), shown: 1e9, raf: 0, fly: null, fx: reuse ? pre.fx : null };
      const size = () => {
        const w = stage.clientWidth, h = Math.round(w / ASPECT);
        r.setPixelRatio(a.dragging || a.fly ? Math.min(a.dpr, 1.5) : a.dpr); r.setSize(w, h, false);
        hole.shared.res.value.set(w, h); hole.shared.dpr.value = r.getPixelRatio(); hole.shared.focus.value.copy(ctl.target);
        return [w, h];
      };
      // Callouts (they jumped and stuttered as the camera zoomed). Each keeps
      // a DOM label that follows its point's projection every rendered frame, by sub-pixel
      // transform. Where it sits beside the point is solved only when the framing changes (a new
      // flyover segment, the end of a drag, new notes), then eased there (~200 ms); labels fade
      // in and out instead of popping. Reduced motion: no easing.
      const labels = new Map(), v3 = new THREE.Vector3();
      let solveKey = '', lastT = 0, settleRaf = 0;
      const solve = (w, h, instant) => {
        const live = hole.notes.filter(n => n.shot === undefined || n.shot <= a.shown), keys = new Set();
        // Laid out in the course-renderer's 390 px reference frame (review B1), so the rest view matches the
        // still exactly and phone-sized holes (about 170 px each) don't over-merge; then scaled.
        const W0 = 390, H0 = W0 / ASPECT;
        const prev = {};   // where each label sits now, in the 390 px frame (for hysteresis)
        for (const [k, L] of labels) prev[k] = [L.tgt.x * W0 / w, L.tgt.y * W0 / w - 15];   // the box top-left (y is its bottom)
        for (const n of layoutNotes(live, cam, W0, H0, html => widthOf(html) * W0 / w, hole.avoid, prev)) {
          keys.add(n.html);
          let L = labels.get(n.html);
          if (!L) {
            const el = document.createElement('span'); el.className = 'note'; el.innerHTML = n.html; el.style.opacity = '0'; notesEl.append(el);
            L = { el, p: n.p, off: { x: (n.x - n.ax) * w, y: (n.y - n.ay) * h }, v: { x: 0, y: 0 }, alpha: instant ? 1 : 0, after: instant ? 0 : performance.now() + 160 };   // a short beat after the landing
            labels.set(n.html, L);
          }
          L.p = n.p; L.tgt = { x: (n.x - n.ax) * w, y: (n.y - n.ay) * h }; L.want = 1;
          if (instant) L.off = { ...L.tgt };
        }
        for (const [k, L] of labels) if (!keys.has(k)) L.want = 0;
      };
      const stepLabels = (w, h, now) => {
        const dt = Math.min(.1, Math.max(0, (now - (lastT || now)) / 1000)); lastT = now;
        const still = reduce(), ka = still ? 1 : 1 - Math.exp(-dt / .12);
        let moving = false;
        for (const [k, L] of labels) {
          // a critically damped spring (settles in about 250 ms, starts from rest: no jump)
          if (still) { L.off.x = L.tgt.x; L.off.y = L.tgt.y; L.v.x = L.v.y = 0; }
          else for (const c of ['x', 'y']) {   // the exact critically damped step: stable at any frame time
            const W = 16, e = Math.exp(-W * dt), d = L.off[c] - L.tgt[c], v = L.v[c];
            L.off[c] = L.tgt[c] + (d + (v + W * d) * dt) * e; L.v[c] = (v - W * (v + W * d) * dt) * e;
          }
          const q = v3.copy(L.p).project(cam), x = (q.x + 1) / 2 * w + L.off.x, y = (1 - q.y) / 2 * h + L.off.y;
          const on = q.z < 1 && x > 14 && x + L.el.offsetWidth < w - 14 && y - 16 > 14 && y < h - 14;   // fade out before reaching the edge
          if (!(L.after > now)) L.alpha += ((L.want && on ? 1 : 0) - L.alpha) * ka;
          if (L.want === 0 && L.alpha < .02) { L.el.remove(); labels.delete(k); continue; }
          L.el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) translateY(-100%)`;
          L.el.style.opacity = L.alpha.toFixed(3); L.el.dataset.pt = `${((q.x + 1) / 2).toFixed(4)},${((1 - q.y) / 2).toFixed(4)}`;
          if (Math.abs(L.tgt.x - L.off.x) > .3 || Math.abs(L.tgt.y - L.off.y) > .3 || Math.abs((L.want && on ? 1 : 0) - L.alpha) > .01) moving = true;
          (window.__golfLabels ??= []).push([now, fig.dataset.hole + k, x, y, L.off.x, L.off.y]);   // for the layout check
          if (window.__golfLabels.length > 4000) window.__golfLabels.shift();
        }
        return moving;
      };
      const draw = () => {
        if (active !== a) return;
        const t0 = performance.now(), [w, h] = size();
        hole.sizeBall(cam);
        (a.fx ??= new Painterly(r, 'kuwahara', theme)).render(hole.scene, cam);   // gouache pass, ball paths and the ball on top
        const key = `${a.fly ? a.seg : 'rest'}|${a.shown}|${a.dragging ? 'drag' : ''}|${w}x${h}`;
        if (key !== solveKey && !a.dragging) { solve(w, h, !solveKey); solveKey = key; }
        // keep easing the labels after the scene stops (no flyover, no drag)
        if (stepLabels(w, h, performance.now())) { if (!a.raf && !settleRaf) settleRaf = requestAnimationFrame(() => { settleRaf = 0; draw(); }); }
        else if (!a.raf && !a.coastRaf) lastT = 0;   // idle: the next frame starts from rest, not from a long gap
        (window.__golfFrames ??= []).push(performance.now() - t0);   // frame cost, for measuring
        if (window.__golfFrames.length > 600) window.__golfFrames.shift();
      };
      const setView = v => { placeCamera(cam, v); ctl.target.copy(v.target); };
      // The flyover (on a click, never on its own): from wherever the view is,
      // into the tee shot, along the shots, and back out to the whole hole. A requestAnimationFrame
      // loop that runs only while it plays. Under reduced motion it steps from framing to framing.
      let segs = null;
      const stop = () => { cancelAnimationFrame(a.raf); a.raf = 0; };
      const finish = () => { stop(); a.fly = null; a.shown = 1e9; hole.reveal(1e9, 1); hole.setBall(null); fig.classList.remove('flying'); fig.classList.add('flown'); draw(); };
      const stepEnd = t => { let acc = 0; for (const s of segs) { acc += s.dur; if (t <= acc) return acc - 1e-3; } return segs.duration; };
      const tick = now => {
        if (active !== a || !a.fly) return;
        const t = (now - a.fly.t0) / 1000, tt = Math.min(reduce() ? stepEnd(t) : t, segs.duration);
        if (reduce() && tt === a.lastStep && t < segs.duration) { a.raf = requestAnimationFrame(tick); return; }   // same framing: nothing to draw
        a.lastStep = tt;
        const st = at(hole, segs, tt);
        if (reduce()) { hole.reveal(1e9, 1); st.ball = null; }   // reduced motion: cuts between framings, paths shown complete
        setView(st.cam); a.shown = st.shown; a.seg = st.seg; hole.setBall(st.ball); draw();
        if (t >= segs.duration) finish(); else a.raf = requestAnimationFrame(tick);
      };
      a.play = () => { a.fly = { t0: performance.now(), elapsed: 0 }; fig.classList.add('flying'); fig.classList.remove('flown'); stop(); a.raf = requestAnimationFrame(tick); };
      a.pause = () => { if (a.fly && a.raf) { a.fly.elapsed = (performance.now() - a.fly.t0) / 1000; stop(); } };
      a.resume = () => { if (a.fly && !a.raf) { a.fly.t0 = performance.now() - a.fly.elapsed * 1000; a.raf = requestAnimationFrame(tick); } };
      a.flyover = () => {
        const off = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctl.target));
        segs = plan(hole, { target: ctl.target.clone(), r: off.radius, theta: off.theta, phi: off.phi });
        hole.reveal(-1, 0); a.shown = -1; a.play();
      };
      // A click (no drag) plays it; any drag, pinch or wheel interrupts and takes over from the
      // current pose (the target and position are already the flyover's, so nothing jumps).
      // Damped controls need update() every frame while dragging or coasting; the loop runs only
      // then, and also lets a target past the corridor spring back softly.
      const coast = () => {
        if (active !== a || a.fly) { a.coastRaf = 0; return; }
        const moved = ctl.update(), out = clampTarget(!a.dragging);
        if (a.dragging || moved || out > .3) a.coastRaf = requestAnimationFrame(coast); else { a.coastRaf = 0; draw(); }
      };
      ctl.addEventListener('start', () => { a.dragging = true; if (!a.coastRaf) a.coastRaf = requestAnimationFrame(coast); });
      ctl.addEventListener('end', () => { a.dragging = false; if (!a.coastRaf) a.coastRaf = requestAnimationFrame(coast); });
      r.domElement.addEventListener('wheel', () => { if (a.fly) finish(); }, { passive: true });
      r.domElement.addEventListener('pointerdown', e => { a.down = { x: e.clientX, y: e.clientY, t: performance.now(), moved: false }; });
      // a drag is real pointer travel (damped controls report tiny changes even on a plain press)
      r.domElement.addEventListener('pointermove', e => { const d = a.down; if (d && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) >= 8) { d.moved = true; if (a.fly) { finish(); if (!a.coastRaf) a.coastRaf = requestAnimationFrame(coast); } } });
      r.domElement.addEventListener('pointerup', e => {
        const d = a.down; a.down = null;
        if (d && !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8 && performance.now() - d.t < 600) a.flyover();
      });
      // Keep the view on the hole with a soft boundary (rubber-band, not a wall): past 1.1x the
      // corridor half-width a drag meets growing resistance, and on release the view eases back.
      const clampTarget = (release = false) => {
        const { cor, hw } = hole.corridor, t = ctl.target; let best = null;
        for (let i = 1; i < cor.length; i++) { const p = cor[i - 1], q = cor[i], dx = q.x - p.x, dz = q.y - p.y, L2 = dx * dx + dz * dz || 1, u = Math.max(0, Math.min(1, ((t.x - p.x) * dx + (t.z - p.y) * dz) / L2)), c = [p.x + dx * u, p.y + dz * u], d = Math.hypot(t.x - c[0], t.z - c[1]); if (!best || d < best.d) best = { d, c }; }
        const lim = hw * 1.1, ex = best ? best.d - lim : 0;
        if (ex > 0) {
          const back = release ? ex * .18 : ex * .5 / (1 + ex / 20), k = (best.d - back) / best.d;   // dragging: resist; released: ease back
          const off = new THREE.Vector3(best.c[0] + (t.x - best.c[0]) * k - t.x, 0, best.c[1] + (t.z - best.c[1]) * k - t.z);
          t.add(off); cam.position.add(off);
        }
        return Math.max(0, ex);
      };
      ctl.addEventListener('change', () => { if (a.fly && a.down?.moved) finish(); if (!a.fly) draw(); });
      a.ro = new ResizeObserver(() => { if (!a.raf) draw(); }); a.ro.observe(stage);
      // Off screen: pause the flyover. Far away (beyond about a screen and a half): release it.
      a.io = new IntersectionObserver(es => { for (const e of es) {
        if (e.isIntersecting) { a.resume(); continue; }
        const b = e.boundingClientRect;
        // Far away: closed. Holes left unpainted while this one was live (golf.js, rounds.js wait
        // for no hole to be live, since painting shares the renderer) are painted now.
        if (b.bottom < -1.5 * innerHeight || b.top > 2.5 * innerHeight) { close(); document.dispatchEvent(new Event('golf3d:closed')); } else a.pause();
      } }, { threshold: 0, rootMargin: '150% 0px' });
      a.io.observe(fig);
      a.vis = new IntersectionObserver(([e]) => { if (e.isIntersecting) a.resume(); else a.pause(); }, { threshold: 0 });
      a.vis.observe(fig);
      const disconnect = a.io.disconnect.bind(a.io);
      a.io.disconnect = () => { disconnect(); a.vis.disconnect(); };
      setView(hole.views.final); finish();
      fig.classList.add('live');
      if (autoplay) a.flyover();
    } catch (err) {
      fail(err);
    } finally {
      fig.classList.remove('loading');
      opening = null;
    }
  })());
}

// A theme switch while a hole is open: reopen it with the other palette, resting.
dark.addEventListener('change', () => { if (active) { const f = active.fig; close(); open(f, { autoplay: false }); } });
