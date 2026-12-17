// The course-renderer's Node half, output code: which holes a round renders (plan) and each hole's
// input for the browser half (prepareHole: the play-corridor crop, terrain, features, shots and sun;
// browser.js turns it into the maps, trees, callouts and pictures). Pure functions of the round's
// declared inputs (inputs.mjs renderInput) and its course's cached files (inputs.mjs COURSE_FILES),
// read through the `files` accessor the caller hands in. Part of the code hash (deps.mjs).
import { PNG } from 'pngjs';
import * as G from '../lib/golfdata.mjs';
import { clipRing, clipLine } from './clip.mjs';
import { sunVector, holeTime } from '../lib/sun.mjs';
import { FAMILY, faceCss } from '../lib/handfont.mjs';

// Which holes a round renders, from its declared inputs P (one round in P.rounds) and its course
// map: the best and worst holes with shots in 3D (a past round only where its shots sit on the
// matched OSM hole: never a wrong hole; build-page agrees), and the link preview's hole (the worst,
// or the one hole on a tie) as its score-on-map card when it has no shots. `none` says why a round
// has no 3D at all (the page then draws 2D sketches or the scorecard).
export function plan(P, { past = false, holes = null } = {}) {
  const round = P.rounds[0], geo = G.courseGeo(round.course);
  if (!geo || Object.keys(geo.holes).length < 9) return { none: `OSM has too little golf geometry for ${round.course}` };
  const bw = G.bestWorst(P, round);
  if (!bw) return { none: 'the featured round has no scored hole' };
  const { best, worst } = bw;   // worst is null when they tie (one hole shown)
  const hasShots = n => (round.shots || []).some(s => s.hole === n);
  const previewN = worst ?? best;
  const skipped = [];
  // --holes 4,18 renders specific holes of the featured round (for checking the drawing).
  const roles = (holes ? holes.map(n => [`h${n}`, n]) : [['best', best], ...(worst ? [['worst', worst]] : [])].filter(([, n]) => hasShots(n)))
    .filter(([role, n]) => !past || G.holeMatches(P, round, n) || (skipped.push([role, n]), false));
  return {
    best, worst, previewN, prefix: geo.prefix, skipped,
    roles: roles.map(([role, n]) => ({ role, n, ref: G.osmRef(P, round, n), wantClip: n === previewN && !holes })),
    want3d: [best, worst].some(n => n != null && hasShots(n)) || !!holes,
    card: !holes && !hasShots(previewN) ? { role: worst ? 'worst' : 'best', n: previewN, worst: worst != null } : null,
  };
}

// The course's map, trees, buildings, mapped water and species prior (read once per course).
export function courseInputs(files, prefix) {
  const orEmpty = f => files.has(f) ? files.json(f).elements : [];
  return {
    OSM: files.json(`${prefix}-osm.json`).elements, TREES: orEmpty(`${prefix}-trees.json`), BUILD: orEmpty(`${prefix}-buildings.json`),
    WATER: files.has(`${prefix}-water.json`) ? files.json(`${prefix}-water.json`) : null,
    prior: files.has('species-prior.json') ? files.json('species-prior.json').prior : [],
  };
}

function heightOf(e) {
  const h = parseFloat(e.height), l = parseFloat(e.levels);
  return Number.isFinite(h) ? h : Number.isFinite(l) ? l * 3.2 : 6;
}
const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
const area = pts => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

// The play corridor (2026-12-13: crop each hole to its vicinity): the hole line from a
// little behind the tee to well past the green, wide enough for every shot, penalty path and
// drop, with a margin. The DEM and NAIP are cropped to its bounding box; outside the corridor
// everything fades to paper. The NAIP crops go into `crops` (served to the browser half).
function corridorCrop(files, crops, n, full, story, lineLL) {
  const [lon0, lat0, lon1, lat1] = full.bbox, kx = Math.cos((lat0 + lat1) / 2 * Math.PI / 180) * 111320;
  const W0 = (lon1 - lon0) * kx, H0 = (lat1 - lat0) * 110540;
  const m0 = ([la, lo]) => [(lo - lon0) / (lon1 - lon0) * W0, (lat1 - la) / (lat1 - lat0) * H0];
  const L = lineLL.map(m0), unit = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const d0 = unit(L[1], L[0]), dE = unit(L[L.length - 2], L[L.length - 1]);
  const ext = [[L[0][0] + d0[0] * 12, L[0][1] + d0[1] * 12], ...L, [L[L.length - 1][0] + dE[0] * 30, L[L.length - 1][1] + dE[1] * 30]];
  const pts = story.shots.filter(s => !s.unplaced).flatMap(s => [s.from, s.to]).map(m0);
  const dLine = p => Math.min(...ext.slice(1).map((q, i) => segDist(p, ext[i], q)));
  const hw = Math.max(45, Math.min(95, Math.max(0, ...pts.map(dLine)) + 18));
  const xs = ext.map(p => p[0]), ys = ext.map(p => p[1]), pad = hw * 2.5;   // room for a long, gentle fade
  const fx0 = Math.max(0, (Math.min(...xs) - pad) / W0), fx1 = Math.min(1, (Math.max(...xs) + pad) / W0);
  const fy0 = Math.max(0, (Math.min(...ys) - pad) / H0), fy1 = Math.min(1, (Math.max(...ys) + pad) / H0);
  const gx0 = Math.floor(fx0 * (full.w - 1)), gx1 = Math.ceil(fx1 * (full.w - 1)), gy0 = Math.floor(fy0 * (full.h - 1)), gy1 = Math.ceil(fy1 * (full.h - 1));
  const w = gx1 - gx0 + 1, h = gy1 - gy0 + 1, z = [];
  for (let y = gy0; y <= gy1; y++) for (let x = gx0; x <= gx1; x++) z.push(full.z[y * full.w + x]);
  const ux0 = gx0 / (full.w - 1), ux1 = gx1 / (full.w - 1), vy0 = gy0 / (full.h - 1), vy1 = gy1 / (full.h - 1);
  const bbox = [lon0 + ux0 * (lon1 - lon0), lat1 - vy1 * (lat1 - lat0), lon0 + ux1 * (lon1 - lon0), lat1 - vy0 * (lat1 - lat0)];
  for (const band of ['rgb', 'cir']) {   // crop the imagery to the same box
    const src = PNG.sync.read(files.buffer(`naip-h${n}-${band}.png`));
    const sx = Math.round(ux0 * src.width), sy = Math.round(vy0 * src.height), sw = Math.max(1, Math.round((ux1 - ux0) * src.width)), sh = Math.max(1, Math.round((vy1 - vy0) * src.height));
    const dst = new PNG({ width: sw, height: sh });
    PNG.bitblt(src, dst, sx, sy, Math.min(sw, src.width - sx), Math.min(sh, src.height - sy), 0, 0);
    crops.set(`naip-h${n}-${band}.png`, PNG.sync.write(dst));
  }
  return { dem: { ...full, w, h, z, bbox }, ext, hw, m0 };
}

// One hole's input for the browser half (browser.js window.render): the painter's input and the
// scene the page loads. P: the round's declared inputs; C: courseInputs(); crops: a Map that
// receives the hole's NAIP crops. ex and boost override the automatic elevation factors (GOLF_EX,
// GOLF_BOOST, for comparing strengths; they show in the scene, so the hole key sees them).
export function prepareHole(P, n, files, C, crops, { ex: exOverride = null, boost: boostOverride = null } = {}) {
  const round = P.rounds[0], course = round.course, { OSM, TREES, BUILD, WATER } = C;
  const story0 = G.holeStory(P, round, n);
  if (!story0) throw new Error(`no OSM geometry for No. ${n}`);
  const ref = story0.ref, crop = corridorCrop(files, crops, ref, files.json(`h${ref}-dem.json`), story0, story0.lineLL), dem = crop.dem;
  const [lon0, lat0, lon1, lat1] = dem.bbox, kx = Math.cos((lat0 + lat1) / 2 * Math.PI / 180) * 111320;
  const W = (lon1 - lon0) * kx, H = (lat1 - lat0) * 110540;
  const uv = ([la, lo]) => [+((lo - lon0) / (lon1 - lon0)).toFixed(5), +((lat1 - la) / (lat1 - lat0)).toFixed(5)];
  const inside = q => q[0] > -.15 && q[0] < 1.15 && q[1] > -.15 && q[1] < 1.15;
  const polys = [];
  for (const e of OSM) {
    // golf water hazards are water too (outlined and painted like a pond)
    const t = e.tags, g0 = e.geometry, closed = g0.length > 3 && g0[0][0] === g0.at(-1)[0] && g0[0][1] === g0.at(-1)[1];
    const kind = t.natural === 'water' || (closed && /^(lateral_)?water_hazard$/.test(t.golf || '')) ? 'water' : t.golf;
    if (!['fairway', 'green', 'tee', 'bunker', 'water', 'cartpath'].includes(kind) || e.geometry.length < 2) continue;
    const q = e.geometry.map(uv); if (q.some(inside)) polys.push({ kind, pts: q });
  }
  // Mapped water for the classifier (water.js), in this crop's uv, clipped to just past it:
  // every feature's rings (holes cut out), the sea flag, and the coastline. The ink outlines and
  // the painted fill stay the course map's water polygons (above; ground.js fills them only where
  // the classes agree).
  const box = [-.02, -.02, 1.02, 1.02], uvLL = ([lo, la]) => uv([la, lo]);
  const water = { map: [], coast: [] };
  if (WATER) {
    for (const f of WATER.features) {
      const rings = f.rings.map(r => clipRing(r.map(uvLL), box)).filter(r => r.length);
      if (!rings.length) continue;
      water.map.push({ ...(f.sea ? { sea: true } : {}), rings: rings.map(r => r.map(([u, v]) => [+u.toFixed(5), +v.toFixed(5)])) });
    }
    for (const g of WATER.coast) water.coast.push(...clipLine(g.map(uvLL), box).map(r => r.map(([u, v]) => [+u.toFixed(5), +v.toFixed(5)])));
  } else for (const o of polys) if (o.kind === 'water') water.map.push({ rings: [o.pts] });
  const story = story0, lineLL = story.lineLL;
  // corridor in the cropped box's uv
  const [flon0, flat0, flon1, flat1] = files.json(`h${ref}-dem.json`).bbox, fkx = Math.cos((flat0 + flat1) / 2 * Math.PI / 180) * 111320;
  const fromM0 = ([x, y]) => uv([flat1 - y / ((flat1 - flat0) * 110540) * (flat1 - flat0), flon0 + x / ((flon1 - flon0) * fkx) * (flon1 - flon0)]);
  const corridor = { pts: crop.ext.map(fromM0), hw: +crop.hw.toFixed(1) };
  const lineM = lineLL.map(uv).map(([u, v]) => [u * W, v * H]);
  // Structures: OSM buildings near the hole. Large off-course blocks (campus, apartments)
  // read as flat slabs, so anything over 800 m² is dropped (2026-12-13).
  const buildings = [];
  for (const e of BUILD) {
    if (e.kind !== 'building' || e.geometry.length < 4) continue;
    const pts = e.geometry.map(uv); if (!pts.some(inside)) continue;
    const m = pts.map(([u, v]) => [u * W, v * H]), c = m.reduce((a, p) => [a[0] + p[0] / m.length, a[1] + p[1] / m.length], [0, 0]);
    const near = Math.min(...lineM.slice(1).map((p, i) => segDist(c, lineM[i], p)));
    const closed = Math.hypot(m[0][0] - m[m.length - 1][0], m[0][1] - m[m.length - 1][1]) < .5;
    if (!closed || near > crop.hw * 1.6 || area(m) > 800) continue;
    buildings.push({ h: heightOf(e), pts, area: Math.round(area(m)) });
  }
  // Terrain for the scene: decimated 2x, heights relative to the lowest point.
  // Full 2.4 m grid inside the crop (decimating hid mounds and bunker faces).
  const zMin = dem.z.reduce((a, b) => Math.min(a, b), Infinity), step = 1, gw = Math.ceil(dem.w / step), gh = Math.ceil(dem.h / step), heights = [];
  // Adaptive vertical exaggeration from the corridor's relief: gentle courses get up to 3x,
  // hilly ones 1.5x, so the shape reads without lying (the footnote states the factor).
  const inCor = [];
  for (let y = 0; y < dem.h; y++) for (let x = 0; x < dem.w; x++) {
    const p = [x / (dem.w - 1) * W, y / (dem.h - 1) * H];
    const dd = Math.min(...corridor.pts.slice(1).map((q, i) => segDist(p, [corridor.pts[i][0] * W, corridor.pts[i][1] * H], [q[0] * W, q[1] * H])));
    if (dd < corridor.hw) inCor.push(dem.z[y * dem.w + x]);
  }
  const zm = inCor.reduce((a, b) => a + b, 0) / (inCor.length || 1), zsd = Math.sqrt(inCor.reduce((a, b) => a + (b - zm) ** 2, 0) / (inCor.length || 1));
  // Exaggeration inverse to relief, capped at 2x (2026-12-13: 5.5x on a flat hole read as
  // fake; he picked 2x from a side-by-side of 1x-5.5x). The corridor's 5th-95th percentile range
  // sets it: flat and rolling holes get 2x, a hilly one (28 m+) 1x.
  const sorted = inCor.slice().sort((a, b) => a - b), q = f => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))] ?? 0;
  const relief = Math.max(.5, q(.95) - q(.05));
  const ex = exOverride != null ? +exOverride : +Math.min(2, Math.max(1, 28 / Math.max(relief, 3))).toFixed(2);
  // Local detail, boosted on flat ground (an unsharp mask on the DEM, separate from the scale),
  // so mounds, bunker lips, tees and green tiers read where the overall relief is tiny.
  const boost = boostOverride != null ? +boostOverride : Math.max(0, Math.min(.65, (8 / relief - .3) * .43)), zb = dem.z.slice();
  if (boost > 0) for (let y = 0; y < dem.h; y++) for (let x = 0; x < dem.w; x++) {
    let a = 0, k = 0;
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) { const xx = Math.max(0, Math.min(dem.w - 1, x + i)), yy = Math.max(0, Math.min(dem.h - 1, y + j)); a += dem.z[yy * dem.w + xx]; k++; }
    zb[y * dem.w + x] = dem.z[y * dem.w + x] + (dem.z[y * dem.w + x] - a / k) * boost;
  }
  const ownFeature = o => o.pts.some(([u, v]) => { const p = [u * W, v * H]; return lineM.slice(1).some((q, i) => segDist(p, lineM[i], q) < (o.kind === 'water' ? 40 : 28)); });
  const sunAt = holeTime(round, n), sun = sunVector(sunAt, ...P.courses[course].location);
  const contour = relief < 10 ? .5 : relief < 25 ? 1 : relief < 50 ? 2 : 5;   // pencil contour interval, metres
  const zMinB = zb.reduce((a, b) => Math.min(a, b), Infinity);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) heights.push(+(zb[Math.min(dem.h - 1, y * step) * dem.w + Math.min(dem.w - 1, x * step)] - zMinB).toFixed(2));
  // The colour-depth range (ground.js): the 5th to 95th percentile of the ground, taken before
  // the flattening below so it doesn't move it (review: one hole's p95 shifted 12.19 -> 12.57 m and
  // the tint with it). Same arithmetic as ground.js's fallback: Float32 heights plus zMin.
  const hsE = Float32Array.from(heights).sort(), zMinR = +zMin.toFixed(2);
  const elev = [hsE[Math.floor(hsE.length * .05)] + zMinR, hsE[Math.floor(hsE.length * .95)] + zMinR];
  // Ground that's never drawn (past the corridor's paper fade, ragged edge included, plus a margin
  // for normals and the hillshade's window) holds each row's last visible height, so the row
  // deltas there are zero and terrain.bin packs smaller (review: one hole was 55 KB, 36 KB of it
  // terrain). Exact elsewhere: no coarser steps, which would put terraces into the shading.
  {
    const lim = corridor.hw * 2.6 + 62, cw = W / Math.max(1, gw - 1), ch = H / Math.max(1, gh - 1);
    const Pc = corridor.pts.map(([u, v]) => [u * W, v * H]);
    const far = (x, y) => { let b = 1e9; for (let i = 1; i < Pc.length; i++) { const [ax, ay] = Pc[i - 1], [bx, by] = Pc[i], dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); b = Math.min(b, Math.hypot(x - ax - t * dx, y - ay - t * dy)); } return b > lim; };
    for (let y = 0; y < gh; y++) {
      let first = -1, last = -1;
      for (let x = 0; x < gw; x++) if (!far(x * cw, y * ch)) { if (first < 0) first = x; last = x; }
      for (let x = 0; x < gw; x++) {
        const k = y * gw + x;
        if (first < 0) heights[k] = y ? heights[k - gw] : heights[k];
        else if (x < first) heights[k] = heights[y * gw + first];
        else if (x > last) heights[k] = heights[y * gw + last];
      }
    }
  }
  // The course's features as vectors for the page's ground shader (ground.js): metres from the
  // crop's NW corner in decimetres, simplified to 25 cm (Douglas-Peucker).
  const simplify = (pts, tol) => {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    for (const st = [[0, pts.length - 1]]; st.length;) {
      const [i, j] = st.pop(), [ax, ay] = pts[i], [bx, by] = pts[j], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1; let best = -1, bi = -1;
      for (let k = i + 1; k < j; k++) { const t = Math.max(0, Math.min(1, ((pts[k][0] - ax) * dx + (pts[k][1] - ay) * dy) / L2)), d = Math.hypot(pts[k][0] - ax - t * dx, pts[k][1] - ay - t * dy); if (d > best) { best = d; bi = k; } }
      if (best > tol) { keep[bi] = 1; st.push([i, bi], [bi, j]); }
    }
    return pts.filter((_, k) => keep[k]);
  };
  const dm = pts => simplify(pts.map(([u, v]) => [u * W, v * H]), .25).map(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]);
  const features = {};
  for (const o of polys) (features[o.kind] ??= []).push(dm(o.pts));
  for (const p of TREES.filter(e => ['path', 'footway', 'service'].includes(e.kind)).map(e => e.geometry.map(uv)).filter(p => p.some(inside))) (features.path ??= []).push(dm(p));
  const shots = story.shots.filter(s => !s.unplaced).map(s => ({ type: s.type, lie: s.lie, ...(s.club ? { club: s.club } : {}), from: uv(s.from), to: uv(s.to), missed: s.missed || false,
    ...(s.generated ? { generated: true } : {}), ...(s.cross ? { cross: uv(s.cross) } : {}), ...(s.bow === 0 ? { bow: 0 } : {}), ...(s.note ? { note: s.note } : {}) }));   // cross: where a penalised shot left play
  return {
    // The painter's input (prototype shape)
    w: dem.w, h: dem.h, z: dem.z, zShade: zb, widthM: W, heightM: H, zMin,
    polys, ...(() => {
      const inBox = TREES.filter(e => e.kind === 'tree' && inside(uv(e.geometry[0])));
      const tags = e => (e.species || e.genus || e.leaf_type || e.leaf_cycle) ? { species: e.species, genus: e.genus, leaf_type: e.leaf_type, leaf_cycle: e.leaf_cycle } : null;
      return { trees: inBox.map(e => uv(e.geometry[0])), treeTags: inBox.map(tags),
        taggedAll: TREES.filter(e => e.kind === 'tree' && tags(e) && !inside(uv(e.geometry[0]))).map(e => ({ uv: uv(e.geometry[0]), ...tags(e) })) };
    })(),
    prior: C.prior,
    woods: TREES.filter(e => e.kind === 'wood').map(e => e.geometry.map(uv)),
    paths: TREES.filter(e => ['path', 'footway', 'service'].includes(e.kind)).map(e => e.geometry.map(uv)).filter(p => p.some(inside)),
    buildings, water, naip: `/course/naip-h${ref}`, line: lineLL.map(uv), pin: uv(lineLL[lineLL.length - 1]), shots, notes: [], corridor,
    // The scene's input (what the page loads)
    // The sun where and when the hole was played (2026-12-13): it lights the paint, casts the
    // shadows of trees and ground, and shades the live crowns.
    // Outlines only for this hole's own features (other holes' features shouldn't be
    // prominent): anything within 28 m of the play line (water 40 m).
    scene: { outlines: polys.filter(o => o.kind !== 'cartpath' && ownFeature(o)).map(o => ({ kind: o.kind, pts: o.pts })), sun: sun.v, sunInfo: { at: new Date(sunAt).toISOString(), altitude: sun.altitude, compass: sun.compass }, ex, contour, relief: { sd: +zsd.toFixed(2), p5p95: +relief.toFixed(1), boost: +boost.toFixed(2) }, hole: n, par: story.par, strokes: story.strokes, hand: P.player.hand, widthM: +W.toFixed(2), heightM: +H.toFixed(2), gw, gh, zMin: +zMin.toFixed(2),
      line: lineLL.map(uv), pin: uv(lineLL[lineLL.length - 1]), shots, heights, corridor, features, elev },
  };
}

// What the browser half renders for a hole (browser.js window.render's options): a past round's
// holes are data only (the page paints them), plus the preview hole's light og image and clip; the
// featured round's also get the page stills at 390 and 600 px in both themes. Without stills the
// callouts are laid out for the overview all the same. clipBudgetS: the
// time the clip may take (the caller's deadline); under 30 s there is no clip.
// stills: the page stills (default: not for a past round).
export function holeOptions(n, { past = false, stills = !past, wantClip = false, clipBudgetS = 0, debugViews = [] } = {}) {
  const clip = wantClip && clipBudgetS >= 30 ? { w: 600, fps: 15, speed: 2, budgetS: clipBudgetS } : null;
  return { widths: stills ? [390, 600] : [], seed: 11 + n * 7, extraViews: stills ? debugViews : [], og: stills || wantClip, notes: !stills, clip };
}

// The page the browser half runs in: the hand font's faces (the callouts are measured in it, with
// the page's @font-face rules, lib/handfont.mjs) and browser.js. render.mjs serves it with the fonts
// at fontUrl(face), the NAIP crops at /course/<name> and browser.js at /render.js.
export const fontUrl = f => `/font-${f.weight}.ttf`;
export const handFaces = () => faceCss(fontUrl, { format: 'truetype', display: 'block' });
export const measurePage = () => `<!doctype html><meta charset="utf-8"><style>${handFaces()}
.note{position:absolute;white-space:nowrap;font:400 14px ${FAMILY},cursive}body{margin:0}</style>
<span class="note">x</span><script type="module" src="/render.js"></script>`;
