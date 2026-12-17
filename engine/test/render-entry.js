// Page for test/render-hole.mjs: one rendered hole, rendered exactly as the live page does (scene.js,
// ground.js, post.js), with timings. ?dir=<hole dir URL>&theme=light|dark&w=390&dpr=2&view=final
// window.__metrics when done (document.title = 'done'); window.api.fly(t) / shot() for clips.
import * as THREE from 'three';
import { buildHole, placeCamera, layoutNotes, ASPECT } from '../src/scene.js';
import { decodeMaps } from '../src/ground.js';
import { plan, at } from '../src/flyover.js';
import { Painterly } from '../src/post.js';
import { rampTerraces } from '../src/terrace-check.js';
import { terraceScore } from '../lib/terrace.mjs';
THREE.ColorManagement.enabled = false;

const q = new URLSearchParams(location.search);
if (q.get('accent')) globalThis.__golfStrokeAccent = +q.get('accent');   // the shot strokes' pencil accents (scene.js)
const dir = q.get('dir'), theme = q.get('theme') || 'light', W = +(q.get('w') || 390), DPR = +(q.get('dpr') || 2), view = q.get('view') || 'final';
const M = { theme, w: W, dpr: DPR, view, marks: {} }, mark = k => { M.marks[k] = +performance.now().toFixed(1); };
document.body.style.background = theme === 'dark' ? '#1b1c1a' : '#fbf8f0';
const inflate = res => new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
const ok = r => { if (!r.ok) throw new Error(`${r.url} ${r.status}`); return r; };

async function main() {
  mark('start');
  if (q.get('terrace')) M.terrace = Object.fromEntries(['light', 'dark'].flatMap(t => [[`${t}`, rampTerraces(t)], [`${t}-hardpick`, rampTerraces(t, { hardPick: true })]]));   // ?terrace=1: the banding check's scores
  const canvas = document.createElement('canvas'); document.getElementById('stage').append(canvas);
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power', preserveDrawingBuffer: true });
  r.setClearColor(0, 0); r.setPixelRatio(DPR); r.setSize(W, Math.round(W / ASPECT));
  const gl = r.getContext(), sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  mark('renderer');
  const files = await (await fetch(`${dir}files.json`)).json(), at_ = n => `${dir}${files[n]}`;
  const [data, tbuf, mbuf] = await Promise.all([fetch(at_('hole.json')).then(ok).then(x => x.json()), fetch(at_('terrain.bin')).then(ok).then(inflate), fetch(at_('maps.bin')).then(ok).then(inflate)]);
  mark('fetched');
  const n = data.gw * data.gh, all = new Uint16Array(tbuf, 0, n);
  for (let k = 0; k < n; k += data.gw) for (let x = 1; x < data.gw && k + x < n; x++) all[k + x] = (all[k + x] + all[k + x - 1]) & 0xffff;
  // ?zeroshot=1 (review): a copy of each non-putt shot that ends where it starts
  if (q.get('zeroshot')) data.shots = data.shots.flatMap(x => x.type === 'putt' || x.type === 'penalty' || x.type === 'drop' ? [x] : [x, { ...x, to: x.from.slice() }]);
  const hole = buildHole(data, { heights: Float32Array.from(all, v => v / 100), maps: decodeMaps(mbuf, data.gw, data.gh), theme });
  M.gpuTextureBytes = hole.groundBytes;
  // ?salt=N: a unique define in every shader, so Safari can't reuse a cached compile (a cold visit)
  if (q.get('salt')) hole.scene.traverse(o => { if (o.material) for (const m of [].concat(o.material)) { m.defines = { ...m.defines, SALT: q.get('salt') }; m.needsUpdate = true; } });
  mark('built');
  const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000); cam.layers.enableAll();
  const v0 = hole.views[view] || hole.views.final; placeCamera(cam, v0);
  hole.shared.res.value.set(W, Math.round(W / ASPECT)); hole.shared.dpr.value = DPR; hole.shared.focus.value.copy(v0.target);
  let t0 = performance.now(); r.compile(hole.scene, cam); sync(); M.compileMs = +(performance.now() - t0).toFixed(1);
  const fx = new Painterly(r, 'kuwahara', theme);
  if (q.get('salt')) for (const m of Object.values(fx.mats)) { m.defines = { ...m.defines, SALT: q.get('salt') }; m.needsUpdate = true; }
  // ?prewarm=1: as the page's prepare() does at idle: one tiny frame first; then time the "tap"
  if (q.get('prewarm')) { t0 = performance.now(); r.setSize(4, 3, false); fx.render(hole.scene, cam); sync(); r.setSize(W, Math.round(W / ASPECT)); M.prewarmMs = +(performance.now() - t0).toFixed(1); mark('tap'); }
  t0 = performance.now(); fx.render(hole.scene, cam); sync(); M.firstFrameMs = +(performance.now() - t0).toFixed(1);
  mark('first3d');
  const N = +(q.get('frames') || 30), ft = [];
  for (let i = 0; i < N; i++) { placeCamera(cam, { ...v0, theta: v0.theta + i * .004 }); const s = performance.now(); fx.render(hole.scene, cam); sync(); ft.push(performance.now() - s); }
  ft.sort((a, b) => a - b);
  M.frameMs = { median: +ft[ft.length >> 1].toFixed(2), p90: +ft[Math.floor(ft.length * .9)].toFixed(2) };
  placeCamera(cam, v0); if (q.get('post') === '0') { cam.layers.enableAll(); r.setClearColor(theme === 'dark' ? 0x1b1c1a : 0xfbf8f0, 1); r.render(hole.scene, cam); } else fx.render(hole.scene, cam); sync();   // ?post=0: no gouache pass (diagnosis)
  if (q.get('terrace')) {   // the scene itself: plain (the reference) against the gouache pass, soft and hard pick
    const W2 = gl.drawingBufferWidth, H2 = gl.drawingBufferHeight, read = () => { const px = new Uint8Array(W2 * H2 * 4); gl.readPixels(0, 0, W2, H2, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    cam.layers.set(0); r.setClearColor(theme === 'dark' ? 0x1b1c1a : 0xfbf8f0, 1); r.render(hole.scene, cam); const ref = read(); cam.layers.enableAll();
    fx.mats.kuwahara.uniforms.hardPick.value = 0; fx.renderFiltered(hole.scene, cam); const soft = read();
    fx.mats.kuwahara.uniforms.hardPick.value = 1; fx.renderFiltered(hole.scene, cam); const hard = read(); fx.mats.kuwahara.uniforms.hardPick.value = 0;
    M.terrace.scene = terraceScore(soft, ref, W2, H2); M.terrace['scene-hardpick'] = terraceScore(hard, ref, W2, H2);
    fx.render(hole.scene, cam); sync();
  }
  if (q.get('fillcheck')) M.fill = fillCheck(r, hole, data, theme);
  if (q.get('balltrack')) {   // the ball through the flyover at 60 fps: stillness between touchdown and rest, and the speed across touchdown
    const sg = plan(hole, v0), dt = 1 / 60, track = [];
    for (let t = 0; t <= sg.duration; t += dt) { const st = at(hole, sg, t); hole.setBall(st.ball); const p = hole.ballAt(); track.push({ t, p, seg: st.seg, kind: sg[st.seg]?.kind, shot: sg[st.seg]?.shot ?? sg[st.seg]?.putts?.[0], ball: st.ball }); }
    hole.reveal(1e9, 1); hole.setBall(null);
    const out = [];
    for (const s of data.shots.map((x, i) => ({ ...x, i })).filter(x => !['putt', 'penalty', 'drop'].includes(x.type))) {
      const fr = track.filter(f => f.shot === s.i && f.p && (f.kind === 'shot' || f.kind === 'roll' || f.kind === 'hold'));
      const td = fr.findIndex(f => f.ball && f.ball.p >= 1);   // first frame on the ground
      if (td < 0) continue;
      let rest = fr.length - 1; while (rest > td && fr[rest].p.distanceTo(fr[rest - 1].p) < 1e-4) rest--;   // last moving frame
      let still = 0, maxStill = 0;
      for (let k = td + 1; k <= rest; k++) { if (fr[k].p.distanceTo(fr[k - 1].p) < 1e-4) { still += dt; maxStill = Math.max(maxStill, still); } else still = 0; }
      const v = (a, b) => (a && b ? Math.hypot(b.p.x - a.p.x, b.p.z - a.p.z) / dt : 0);
      out.push({ shot: s.i, lie: s.lie, touchdownT: +fr[td].t.toFixed(2), restT: +fr[rest].t.toFixed(2), maxStillMs: Math.round(maxStill * 1000),
        vBefore: +v(fr[td - 2], fr[td - 1]).toFixed(1), vAfter: +v(fr[td + 1], fr[td + 2]).toFixed(1) });
    }
    for (const o of out) { const R = hole.rollInfo?.[o.shot], sg2 = plan(hole, v0), sh = sg2.find(g => g.kind === 'shot' && g.shot === o.shot), rl = sg2.find(g => g.kind === 'roll' && g.shot === o.shot);
      if (R) o.dbg = { flightT: +R.flightT.toFixed(2), T: +R.T.toFixed(2), fly: +sh.dur.toFixed(2), roll: rl ? +rl.dur.toFixed(2) : null };
      // the speed on screen across touchdown should change only by the first bounce's grip (keep1),
      // which holds when the roll plays at the flight's speed-up
      if (R?.keep1 != null && rl) { o.keep1 = +R.keep1.toFixed(2); o.ratio = +(o.vAfter / Math.max(1e-6, o.vBefore)).toFixed(2); o.speedup = +((R.T / (rl.D0 ?? rl.dur)) / (R.flightT / sh.dur)).toFixed(2); if (rl.D0) { o.capped = true; o.rollS = +rl.dur.toFixed(2); o.trueRollS = +rl.D0.toFixed(2); } }   // speed-up at touchdown; a capped roll (flyover.js ROLL_CAP_S) starts at true speed and eases faster
      // The freeze at touchdown: never still for more than about 50 ms between
      // touchdown and rest, and no jump in speed there beyond the bounce (holed, water, OB and lost
      // balls stop where they land)
      const why = [];
      if (!['hole', 'water', 'ob', 'lost'].includes(o.lie)) {
        if (o.maxStillMs > 50) why.push(`still ${o.maxStillMs} ms after touchdown`);
        if (o.keep1 == null) why.push('no roll timing');
        else if (Math.abs(o.ratio - o.keep1) > .08 || Math.abs(o.speedup - 1) > .05) why.push(`speed across touchdown x${o.ratio} (bounce keeps x${o.keep1}, roll speed-up x${o.speedup} of the flight's)`);
      }
      o.ok = !why.length; if (why.length) o.why = why.join('; '); }
    M.balltrack = out;
  }
  if (q.get('flykeys')) {   // the flyover's azimuth: the biggest change between neighbouring keys (unwrapped), and per second
    const K = plan(hole, v0).keys; let dmax = 0, rmax = 0;
    for (let i = 1; i < K.length; i++) { const d = Math.abs(K[i].th - K[i - 1].th); dmax = Math.max(dmax, d); rmax = Math.max(rmax, d / Math.max(.05, K[i].t - K[i - 1].t)); }
    M.flykeys = { keys: K.length, side: hole.side, maxStepDeg: +(dmax * 180 / Math.PI).toFixed(1), maxDegPerS: +(rmax * 180 / Math.PI).toFixed(1) };
  }
  if (q.get('zeroshot')) {   // every vertex, avoid point, callout and flyover pose finite
    const bad = [], fin = v => Number.isFinite(v);
    hole.scene.traverse(o => { if (o.geometry) for (const [k, at] of Object.entries(o.geometry.attributes)) if (!at.array.every(fin)) bad.push('attribute ' + k); });
    if (!hole.avoid.every(p => fin(p.x) && fin(p.y) && fin(p.z))) bad.push('avoid points');
    for (const n of layoutNotes(hole.notes, cam, 390, 300, () => 80, hole.avoid)) if (![n.x, n.y, n.ax, n.ay].every(fin)) bad.push('callout ' + n.html);
    const sg = plan(hole, v0);
    for (let t = 0; t <= sg.duration; t += .05) { const st = at(hole, sg, t); if (![st.cam.r, st.cam.theta, st.cam.phi, st.cam.target.x, st.cam.target.y, st.cam.target.z].every(fin)) { bad.push('flyover pose at ' + t.toFixed(2)); break; } hole.setBall(st.ball); }
    hole.reveal(1e9, 1); hole.setBall(null);
    M.zero = { shots: data.shots.length, bad: [...new Set(bad)] };
  }
  M.gl = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  window.__metrics = M;
  let segs = null;
  window.api = {
    duration: () => (segs ??= plan(hole, v0)).duration,
    fly: t => { segs ??= plan(hole, v0); hole.reveal(-1, 0); const st = at(hole, segs, Math.min(t, segs.duration)); placeCamera(cam, st.cam); hole.shared.focus.value.copy(st.cam.target); hole.setBall(st.ball); hole.sizeBall(cam); fx.render(hole.scene, cam); sync(); return true; },
    shot: () => canvas.toDataURL('image/png'),
    segs: () => { segs ??= plan(hole, v0); let t = 0; return segs.map(g => { const o = { kind: g.kind, shot: g.shot, t0: +t.toFixed(3), dur: +g.dur.toFixed(3) }; t += g.dur; return o; }); },
  };
  document.title = 'done';
  if (q.get('overlay')) {
    const d = document.createElement('pre'); d.style.cssText = `font:12px/1.35 ui-monospace,monospace;margin:8px;white-space:pre-wrap;color:${theme === 'dark' ? '#ddd' : '#222'}`;
    d.textContent = `${theme} w${W}${M.prewarmMs != null ? `\nprewarm (idle) ${M.prewarmMs} ms, tap to 3D ${(M.marks.first3d - M.marks.tap).toFixed(0)} ms` : ''}\nfirst 3D ${(M.marks.first3d - M.marks.start).toFixed(0)} ms (fetch+decode ${(M.marks.fetched - M.marks.renderer).toFixed(0)}, build ${(M.marks.built - M.marks.fetched).toFixed(0)}, compile ${M.compileMs}, frame1 ${M.firstFrameMs})\nframe median ${M.frameMs.median} ms, p90 ${M.frameMs.p90}\nGPU tex ${(M.gpuTextureBytes / 1048576).toFixed(2)} MB\n${M.gl}`;
    document.body.append(d);
  }
}
main().catch(e => { console.error(e); window.__metrics = { error: String(e.stack || e) }; document.title = 'done'; });

// ?fillcheck=1 ("why is the green not colored in?"): the hole's own greens and
// bunkers must be painted. Renders the bare ground (no trees, overlay or gouache pass) straight
// down over each polygon and compares its inside (2 m and more in from the edge) with a ring 3-7 m
// outside: a green must be clearly greener (G - R), a bunker clearly warmer (R - G).
function fillCheck(r, hole, D, theme) {
  const W = D.widthM, H = D.heightM, S = 256, out = [];
  const rt = new THREE.WebGLRenderTarget(S, S), px = new Uint8Array(S * S * 4), hidden = [];
  hole.scene.traverse(o => { if (o.isMesh && o.renderOrder !== -1 && o.visible) { o.visible = false; hidden.push(o); } });
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const inPoly = (p, P) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > p[1]) !== (P[j][1] > p[1]) && p[0] < (P[j][0] - P[i][0]) * (p[1] - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  for (const o of D.outlines || []) {
    if (o.kind !== 'green' && o.kind !== 'bunker') continue;
    const P = o.pts.map(([u, v]) => [(u - .5) * W, (v - .5) * H]);
    const xs = P.map(p => p[0]), zs = P.map(p => p[1]), m = 10, x0 = Math.min(...xs) - m, x1 = Math.max(...xs) + m, z0 = Math.min(...zs) - m, z1 = Math.max(...zs) + m, side = Math.max(x1 - x0, z1 - z0);
    if (Math.abs((x0 + x1) / 2) > W / 2 - 40 || Math.abs((z0 + z1) / 2) > H / 2 - 40) continue;   // too near the grid's faded edge
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const cam = new THREE.OrthographicCamera(-side / 2, side / 2, side / 2, -side / 2, 1, 5000); cam.position.set(cx, 2000, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz); cam.layers.set(0);
    r.setRenderTarget(rt); r.setClearColor(theme === 'dark' ? 0x1b1c1a : 0xfbf8f0, 1); r.clear(); r.render(hole.scene, cam); r.readRenderTargetPixels(rt, 0, 0, S, S, px); r.setRenderTarget(null);
    const inner = [], ring = [];
    for (let j = 0; j < S; j += 3) for (let i = 0; i < S; i += 3) {
      const p = [cx - side / 2 + (i + .5) / S * side, cz - side / 2 + (S - j - .5) / S * side];   // render-target rows run bottom-up
      let e = 1e9; for (let k = 1; k < P.length; k++) e = Math.min(e, segD(p, P[k - 1], P[k]));
      const ins = inPoly(p, P), k4 = (j * S + i) * 4, v = o.kind === 'green' ? px[k4 + 1] - px[k4] : px[k4] - px[k4 + 1];
      if (ins && e > 2) inner.push(v); else if (!ins && e > 3 && e < 7) ring.push(v);
    }
    if (inner.length < 6 || ring.length < 6) continue;
    const med = a => a.sort((x, y) => x - y)[a.length >> 1], d = med(inner) - med(ring), lim = o.kind === 'green' ? (theme === 'dark' ? 6 : 12) : 8;
    out.push({ kind: o.kind, at: [Math.round(cx), Math.round(cz)], delta: d, ok: d >= lim });
  }
  for (const o of hidden) o.visible = true;
  rt.dispose();
  return out;
}

