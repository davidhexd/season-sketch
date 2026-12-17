// The course-renderer's browser half, output code: runs in headless Chrome (render.mjs). Data prep
// for one hole, then its pictures: reads the NAIP imagery into land cover and trees (landcover.js),
// assigns tree species, ray-marches the sun's shadows through the ground and the crowns, and
// returns those as small per-cell maps (maps.bin); lays out the callouts; then renders the stills,
// the og image and the flyover clip with the same scene code the page uses live (the ground is
// painted procedurally there and here, ground.js). Part of the code hash (deps.mjs).
import * as THREE from 'three';
import { classify, coverGrid } from './landcover.js';
import { buildHole, placeCamera, layoutNotes, ASPECT, PAL } from '../src/scene.js';
import { assign } from './species.mjs';
import { ARCH } from '../src/trees3d.js';
import { Painterly } from '../src/post.js';
import { plan, at } from '../src/flyover.js';
THREE.ColorManagement.enabled = false;

const hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

// Distance (metres) from a point to the play corridor's centre line.
export function corridorDist(cor, W, H, x, y) {
  let best = 1e9;
  for (let i = 1; i < cor.pts.length; i++) {
    const ax = cor.pts[i - 1][0] * W, ay = cor.pts[i - 1][1] * H, bx = cor.pts[i][0] * W, by = cor.pts[i][1] * H, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
    if (d < best) best = d;
  }
  return best;
}

// Cast shadows from the real sun (2026-12-13: "a light 3D ray trace"): from every cell of
// the height grid (the exaggerated ground plus tree crowns), step toward the sun and see if
// anything stands above the ray. Five slightly different sun directions, averaged and blurred,
// give a soft penumbra. 0 (lit) to 1 (full shadow) per grid cell.
function castShadows(Hd, trees) {
  const z = Hd.zShade || Hd.z, zw = Hd.w, zh = Hd.h, ex = Hd.scene.ex || 2, W = Hd.widthM, H = Hd.heightM, cw = W / (zw - 1), ch = H / (zh - 1);
  const hg = new Float32Array(zw * zh);
  for (let i = 0; i < hg.length; i++) hg[i] = z[i] * ex;
  for (const t of trees) {   // crowns: a dome t.h tall, as wide as the crown
    const gx = t.u * (zw - 1), gy = t.v * (zh - 1), R = t.r * 1.05;
    for (let y = Math.max(0, Math.floor(gy - R / ch)); y <= Math.min(zh - 1, Math.ceil(gy + R / ch)); y++)
      for (let x = Math.max(0, Math.floor(gx - R / cw)); x <= Math.min(zw - 1, Math.ceil(gx + R / cw)); x++) {
        const d = Math.hypot((x - gx) * cw, (y - gy) * ch) / R; if (d > 1) continue;
        const top = z[y * zw + x] * ex + Math.max(2, t.h) * Math.sqrt(1 - d * d);
        if (top > hg[y * zw + x]) hg[y * zw + x] = top;
      }
  }
  let maxH = -Infinity; for (const v of hg) if (v > maxH) maxH = v;
  const S = Hd.scene.sun || [-.55, .7, -.35], az0 = Math.atan2(S[2], S[0]), alt0 = Math.asin(S[1] / Math.hypot(...S));
  const out = new Float32Array(zw * zh), step = Math.min(cw, ch);
  for (const [da, dh] of [[0, 0], [.04, 0], [-.04, 0], [0, .025], [0, -.025]]) {
    const az = az0 + da, alt = alt0 + dh, sx = Math.cos(az), sz = Math.sin(az), rise = Math.tan(alt) * step;
    for (let y = 0; y < zh; y++) for (let x = 0; x < zw; x++) {
      let ray = hg[y * zw + x] + .2, px = x, py = y, hit = 0;
      while (ray < maxH) {
        px += sx * step / cw; py += sz * step / ch; ray += rise;
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || iy < 0 || ix >= zw || iy >= zh) break;
        if (hg[iy * zw + ix] > ray) { hit = 1; break; }
      }
      out[y * zw + x] += hit / 5;
    }
  }
  const soft = new Float32Array(zw * zh);   // a small blur: the edges of shadows are never sharp in paint
  for (let y = 0; y < zh; y++) for (let x = 0; x < zw; x++) {
    let a = 0, k = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= zw || yy >= zh) continue; a += out[yy * zw + xx]; k++; }
    soft[y * zw + x] = a / k;
  }
  return soft;
}

const bytes = f => Uint8Array.from(f, v => Math.round(Math.max(0, Math.min(1, v)) * 255));

window.render = async (Hd, opts) => {
  await document.fonts.ready;
  const { widths = [390, 600], seed = 11, extraViews = [] } = opts;
  const result = { stills: {}, notes: null };
  const L = await classify(Hd, seed), W = Hd.widthM, Hm = Hd.heightM;
  // Trees: OSM tree points first, then NAIP canopy clusters; species from OSM tags, else
  // inferred (species.mjs). Only the hole's own.
  const naipAt = (u, v) => { let r = 0, g = 0, b = 0, n = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = Math.round(u * L.nw) + dx, yy = Math.round(v * L.nh) + dy; if (xx < 0 || yy < 0 || xx >= L.nw || yy >= L.nh) continue; const i = (yy * L.nw + xx) * 4; r += L.rgb[i]; g += L.rgb[i + 1]; b += L.rgb[i + 2]; n++; } return n ? [r / n, g / n, b / n] : [70, 90, 60]; };
  const list = L.trees.map((t, i) => ({ x: t.u * W, y: t.v * Hm, u: t.u, v: t.v, r: t.r, h: t.h, tagged: Hd.treeTags[i] || null, naip: naipAt(t.u, t.v) }));
  const voters = Hd.taggedAll.map(t => ({ x: t.uv[0] * W, y: t.uv[1] * Hm, r: 0, tagged: t, naip: null, voter: true }));
  assign([...list, ...voters], Hd.prior);
  const trees = list.filter(t => corridorDist(Hd.corridor, W, Hm, t.x, t.y) < Hd.corridor.hw * 2.2);
  const counts = {}; for (const t of trees) counts[t.arch] = (counts[t.arch] || 0) + 1;
  result.treeCounts = counts; result.treeTotal = trees.length;
  result.canopy = trees.map(t => [+t.u.toFixed(5), +t.v.toFixed(5), +t.r.toFixed(1), +t.h.toFixed(1), Math.max(0, ARCH.indexOf(t.arch)), +(1 - smooth(Hd.corridor.hw * .9, Hd.corridor.hw * 2.2, corridorDist(Hd.corridor, W, Hm, t.x, t.y))).toFixed(2)]);
  // the per-cell maps the page paints with (maps.bin)
  const maps = { shadow: bytes(castShadows(Hd, trees)), cls: coverGrid(L, Hd.scene.gw, Hd.scene.gh) };
  result.maps = { shadow: Array.from(maps.shadow), cls: Array.from(maps.cls) };
  result.turf = L.turf;
  result.buildings = Hd.buildings.map(b => {
    const cu = b.pts.reduce((a, q) => [a[0] + q[0] / b.pts.length, a[1] + q[1] / b.pts.length], [0, 0]), roof = naipAt(cu[0], cu[1]);
    return { ...b, col: Object.fromEntries(['light', 'dark'].map(th => [th, toHex(hexRgb(PAL[th].build).map((v, i) => v * .55 + roof[i] * .45))])) };
  });

  // Stills: the whole-hole overview at each width, both themes, rendered exactly as the page does.
  const D = { ...Hd.scene, buildings: result.buildings, canopy: result.canopy, turf: L.turf };
  const heights = Float32Array.from(Hd.scene.heights);
  const measure = document.createElement('span'); measure.className = 'note'; document.body.appendChild(measure);
  const widthOf = html => { measure.innerHTML = html; return measure.offsetWidth; };
  // A past round's preview hole (opts.og without page stills, render.mjs --past): one light still at
  // 600 px for the og image only, never returned as a page still; no dark theme at all.
  const ogOnly = !!opts.og && !widths.length;
  for (const theme of ['light', 'dark']) {
    result.stills[theme] = {};
    const ws = ogOnly ? (theme === 'light' ? [600] : []) : widths;
    if (!ws.length && !(theme === 'light' && opts.clip)) continue;   // nothing to render in this theme
    const H = buildHole(D, { heights, maps, theme });
    for (const w of ws) {
      // Rendered at 3x and drawn down to 2x (2026-12-14: streaks in the still that the live
      // view doesn't have): the gouache pass gets the resolution a desktop screen gives the live
      // view, and the downsample smooths what's left.
      const SS = 3, h = Math.round(w / ASPECT), renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(SS); renderer.setSize(w, h); renderer.setClearColor(PAL[theme].paper, 1);
      H.shared.res.value.set(w, h); H.shared.dpr.value = SS;
      const down = () => { const c = mkCanvas(w * 2, h * 2), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(renderer.domElement, 0, 0, w * 2, h * 2); return c.toDataURL('image/png'); };
      // The still is the whole-hole overview (2026-12-13), the framing the live view opens on.
      const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000); placeCamera(cam, H.views.final); H.shared.focus.value.copy(H.views.final.target);
      const fx = new Painterly(renderer, 'kuwahara', theme); fx.render(H.scene, cam); fx.dispose();   // the still matches the live look
      result.stills[theme][w] = down();
      if (!result.notes) result.notes = layoutNotes(H.notes, cam, w, h, widthOf, H.avoid).filter(Boolean).map(({ p, ...n }) => n);   // p: the 3D point, not needed in the page
      for (const v of w === ws[ws.length - 1] && !ogOnly ? extraViews : []) {   // close-ups for checking the drawing
        placeCamera(cam, H.views[v]); H.shared.focus.value.copy(H.views[v].target);
        const f2 = new Painterly(renderer, 'kuwahara', theme); f2.render(H.scene, cam); f2.dispose();
        result.stills[theme][`${v}-${w}`] = down();
      }
      renderer.dispose(); renderer.forceContextLoss();
    }
    // The link preview (2026-12-14): the light overview as a 1200x630 JPEG (og:image), and
    // the flyover as an H.264 clip (og:video). Neither is ever loaded by the page.
    if (theme === 'light' && opts.og) result.og = await ogImage(result.stills.light[ws[ws.length - 1]]);
    if (ogOnly) result.stills[theme] = {};
    if (theme === 'light' && opts.clip) { try { result.clip = await clip(H, opts.clip); } catch (e) { result.clipError = String(e?.message || e); } }
    H.dispose();
  }
  // A past round's hole has no still: lay the callouts out for the overview all the same (the
  // page paints the 3D in that framing, hole3d.js still()).
  if (!widths.length && opts.notes) {
    const w = 390, h = Math.round(w / ASPECT), H = buildHole(D, { heights, maps, theme: 'light' });
    const cam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000); placeCamera(cam, H.views.final);
    cam.updateMatrixWorld(true); H.scene.updateMatrixWorld(true);   // no render here to do it
    result.notes = layoutNotes(H.notes, cam, w, h, widthOf, H.avoid).filter(Boolean).map(({ p, ...n }) => n);
    H.dispose();
  }
  result.views = { aspect: ASPECT };
  return result;
};

// The og:image: the whole overview still fitted to the 1.91:1 card's height, its sides feathered
// into paper (a crop would cut off the tee or the green).
async function ogImage(url, W = 1200, Hh = 630) {
  const img = new Image(); img.src = url; await img.decode();
  const c = mkCanvas(W, Hh), g = c.getContext('2d'), w = Math.min(W, Math.round(img.width * Hh / img.height)), t = mkCanvas(w, Hh), tg = t.getContext('2d');
  g.fillStyle = PAL.light.paper; g.fillRect(0, 0, W, Hh);
  tg.imageSmoothingQuality = 'high'; tg.drawImage(img, 0, 0, w, Hh);
  tg.globalCompositeOperation = 'destination-in';
  const f = Math.min(.45, 110 / w), gr = tg.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(f, '#000'); gr.addColorStop(1 - f, '#000'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  tg.fillStyle = gr; tg.fillRect(0, 0, w, Hh);
  g.drawImage(t, Math.round((W - w) / 2), 0);
  return c.toDataURL('image/jpeg', .85);
}

const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
// The og:video: the page's own flyover (flyover.js) at `speed`x, light theme, encoded with
// WebCodecs (H.264; OpenH264 in Debian's Chromium). Returns the avcC record and the samples,
// which outputs.mjs muxes into an mp4 (lib/mp4.mjs). Throws if the encoder isn't there.
async function clip(H, { w = 600, fps = 15, speed = 2, bitrate = 900000, budgetS = 240 } = {}) {
  const t0 = performance.now();
  if (typeof VideoEncoder === 'undefined') throw new Error('no WebCodecs VideoEncoder');
  const h = Math.round(w / ASPECT) & ~1;
  // Constrained Baseline: no B-frames, so decode order is display order and the mp4 needs no ctts.
  const cfg = { codec: 'avc1.42E01F', width: w, height: h, bitrate, framerate: fps, avc: { format: 'avc' }, latencyMode: 'quality' };
  if (!(await VideoEncoder.isConfigSupported(cfg)).supported) throw new Error(`${cfg.codec} ${w}x${h} not supported`);
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(w, h); renderer.setClearColor(PAL.light.paper, 1);
  H.shared.res.value.set(w, h); H.shared.dpr.value = 1;
  const cam = new THREE.PerspectiveCamera(30, w / h, 1, 4000); cam.layers.enableAll(); placeCamera(cam, H.views.final);
  const fx = new Painterly(renderer, 'kuwahara', 'light');
  const segs = plan(H, H.views.final), n = Math.floor(segs.duration / speed * fps) + 1, us = 1e6 / fps;
  const samples = []; let desc = null, err = null;
  const enc = new VideoEncoder({
    output: (c, md) => {
      const d = md?.decoderConfig?.description;
      if (d) desc = new Uint8Array(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0));
      const b = new Uint8Array(c.byteLength); c.copyTo(b); samples.push({ key: c.type === 'key', t: c.timestamp, d: b });
    },
    error: e => { err = e; },
  });
  try {
    enc.configure(cfg);
    for (let k = 0; k < n && !err; k++) {
      H.reveal(-1, 0);
      const st = at(H, segs, Math.min(k * speed / fps, segs.duration));
      placeCamera(cam, st.cam); H.shared.focus.value.copy(st.cam.target); H.setBall(st.ball); H.sizeBall(cam); fx.render(H.scene, cam);
      const f = new VideoFrame(renderer.domElement, { timestamp: Math.round(k * us), duration: Math.round(us) });
      enc.encode(f, { keyFrame: k % (fps * 2) === 0 }); f.close();
      while (enc.encodeQueueSize > 4 && !err) await new Promise(r => setTimeout(r, 5));
      if (performance.now() - t0 > budgetS * 1000) throw new Error(`over its ${budgetS} s budget at frame ${k}/${n}`);
    }
    if (!err) await enc.flush();
  } finally { if (enc.state !== 'closed') enc.close(); fx.dispose(); renderer.dispose(); renderer.forceContextLoss(); }
  if (err) throw err;
  if (samples.some((x, i) => i && x.t <= samples[i - 1].t)) throw new Error('encoder reordered frames');
  if (!desc || samples.length !== n) throw new Error(`encoder gave ${samples.length}/${n} frames${desc ? '' : ', no avcC'}`);
  return { w, h, fps, ms: Math.round(performance.now() - t0), avcC: b64(desc), samples: samples.map(x => [x.key ? 1 : 0, b64(x.d)]) };
}

document.title = 'ready';
