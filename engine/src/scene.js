// One hole as a three.js scene: painted terrain (ground.js, procedural), instanced painted
// trees, washed buildings, and the ball path as an expressive orange stroke.
// Shared by the course-renderer (stills) and the page (live, on tap), so both match.
//
// Shot curves are a stylized inference from where each ball finished, not measured
// ball flight. Right-handed by default: a ball finishing right of the line curved right.
import * as THREE from 'three';
import { addTrees } from './trees3d.js';
import { groundMaterial, canopyLift } from './ground.js';

export const PAL = {
  light: { paper: '#fbf8f0', graphite: '#4b4a47', orange: '#e5560f', build: '#d8b49a' },
  dark: { paper: '#1b1c1a', graphite: '#d8d4cc', orange: '#ff7a3d', build: '#b9a08a' },
};
export const ASPECT = 13 / 10;   // stills and the live canvas share it, so the swap doesn't jump
const NOISE = `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
export const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
// The flag (see the flagstick below): real size times PIN_K.
const PIN_K = 3, PIN_H = 2.13 * PIN_K, FLAG_W = .51 * PIN_K, FLAG_H = .36 * PIN_K;
const rgba = (hex, a) => `rgba(${parseInt(hex.slice(1, 3), 16)},${parseInt(hex.slice(3, 5), 16)},${parseInt(hex.slice(5, 7), 16)},${a})`;

// ---------- the orange stroke (screen-space width, drawn over the paint) ----------
// How much pencil texture the solid shot strokes carry (1: about a third of the old pencil look).
// globalThis.__golfStrokeAccent overrides it, for comparing options (test/render-entry.js).
const STROKE_ACCENT = () => globalThis.__golfStrokeAccent ?? 1;
const RIBBON_V = `
  attribute vec3 prev; attribute vec3 next; attribute float side; attribute float width; attribute float u;
  uniform vec2 res; varying float vU; varying float vSide;
  void main() {
    mat4 m = projectionMatrix * modelViewMatrix;
    vec4 c = m * vec4(position, 1.), p = m * vec4(prev, 1.), n = m * vec4(next, 1.);
    vec2 d = (n.xy / n.w - p.xy / p.w) * res;
    d = length(d) < 1e-5 ? vec2(1., 0.) : normalize(d);
    c.xy += vec2(-d.y, d.x) * side * width / res * c.w;
    gl_Position = c; vU = u; vSide = side;
  }`;
const RIBBON_F = `
  uniform vec3 color, ink; uniform float alpha, dry, dash, dpr, seed, reveal, fadeA, fadeB, fadeEnd, solid, accent, fadeIn; varying float vU; varying float vSide; ${NOISE}
  void main() {
    if (vU > reveal) discard;   // the flyover draws each stroke progressively
    float a; vec3 col = color;
    if (solid > .5) {
      // the shots: a clean, opaque gouache stroke (2026-12-13: "more solid, less pencil-y"),
      // a crisp anti-aliased edge; then light pencil accents, about a third of the old texture
      // ("add some pencil-like accents, not as much as before"), never breaking the fill:
      float e = abs(vSide), w = max(fwidth(e), 1e-3) * 1.2;
      a = alpha * (1. - smoothstep(1. - w, 1., e));
      vec2 p = gl_FragCoord.xy / dpr;
      float g = smoothstep(.12, .5, noise(p * 1.5) * .6 + noise(p * 3.8) * .4);
      a *= mix(1., g, .5 * accent * smoothstep(.62, .95, e));                                    // grain on the outer edge only
      float ln = 1. - smoothstep(.07, .07 + w, abs(vSide - .74));                                // a thin graphite line inside one edge,
      col = mix(col, ink, ln * .38 * accent * step(.3, noise(vec2(vU * 9. + seed, seed))));       //   broken here and there
      float br = smoothstep(.4, .7, noise(vec2(vU * 70. + seed, vSide * 2.4 + seed)));
      a *= mix(1., br, accent * .55 * smoothstep(.72, .97, vU));                                // dry-brush breaks at the faded tail
    } else {
      a = alpha * (1. - smoothstep(.55, 1., abs(vSide)));
      vec2 p = gl_FragCoord.xy / dpr;
      a *= mix(1., smoothstep(.12, .5, noise(p * 1.5) * .6 + noise(p * 3.8) * .4), .5);
      if (dry > 0.) a *= smoothstep(dry * .55, dry * .55 + .3, noise(vec2(vU * 70. + seed, vSide * 2.4 + seed)));
    }
    if (dash > 0. && fract(vU * dash) > .55) discard;
    // fade along the flight (2026-12-13): solid at the strike, about 10% where it lands
    a *= mix(1., fadeEnd, pow(clamp(mix(fadeA, fadeB, vU), 0., 1.), .9));
    if (fadeIn > 0.) a *= smoothstep(0., fadeIn, vU);   // the brush touching down
    gl_FragColor = vec4(col, a);
  }`;

// A golf ball's flight in the vertical plane (2026-12-13: "much faster off the club, then
// gently falling back to earth"): gravity, quadratic drag and Magnus lift from backspin, for a
// launch angle that suits the shot's length. The launch speed is solved (bisection) so the ball
// lands exactly `len` metres away at height `dy`. Returns N+1 samples equally spaced in TIME:
// [distance fraction 0..1, height m], so a ball moved through them sample by sample leaves the
// club fast and slows, with the apex past the midpoint and a steeper descent.
const G0 = 9.81, KD = .0048, KL = .0034;   // per metre: .5 rho Cd A / m (Cd .25), the same with CL .18
export function ballFlight(len, dy = 0, N = 90) {
  const deg = Math.PI / 180, theta = (len > 200 ? 12 : len > 60 ? 12 + (200 - len) / 140 * 16 : 30) * deg;
  const fly = (v0, keep) => {
    let x = 0, y = 0, vx = v0 * Math.cos(theta), vy = v0 * Math.sin(theta), t = 0, up = true;
    const tr = keep ? [[0, 0, 0]] : null, dt = .01;
    for (let k = 0; k < 4000; k++) {
      const v = Math.hypot(vx, vy), ax = -KD * v * vx - KL * v * vy, ay = -G0 - KD * v * vy + KL * v * vx;
      vx += ax * dt; vy += ay * dt; x += vx * dt; y += vy * dt; t += dt;
      if (keep) tr.push([t, x, y]);
      if (vy < 0) up = false;
      if (!up && y <= dy) return { x, t, tr };
      if (x > len * 3) return { x, t, tr };
    }
    return { x, t, tr };
  };
  let lo = 5, hi = 120;
  for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (fly(m).x < len) lo = m; else hi = m; }
  const { tr, t: T } = fly((lo + hi) / 2, true), out = [];
  for (let k = 0, j = 0; k <= N; k++) {
    const tt = T * k / N; while (j < tr.length - 2 && tr[j + 1][0] < tt) j++;
    const [t0, x0, y0] = tr[j], [t1, x1, y1] = tr[Math.min(tr.length - 1, j + 1)], f = t1 > t0 ? Math.min(1, (tt - t0) / (t1 - t0)) : 0;
    out.push([Math.min(1, (x0 + (x1 - x0) * f) / (tr[tr.length - 1][1] || 1)), y0 + (y1 - y0) * f]);
  }
  out[N] = [1, dy];   // exactly on the recorded landing point
  // the flight's real duration and its horizontal speed at touchdown, for carrying the motion
  // straight into the bounces (flyover.js)
  const L = tr.length - 1;
  // (review: under about 2 m the 5 m/s launch floor flies the ball further than the drawn carry, so
  // the speed is scaled to the carry drawn in the same time)
  out.T = T; out.vxLand = (tr[L][1] - tr[L - 1][1]) / Math.max(1e-6, tr[L][0] - tr[L - 1][0]) * len / (tr[L][1] || 1);
  return out;
}

// A brush stroke's soft ends (2026-12-13: "soften the start", no square caps; then "not as
// thick, nor taper as much"): the width swells from 35% over the first Lin metres and eases back to
// 35% over the last Lout, a small rounded tip,
// with a rounded nib profile (square root of a smoothstep), and the segments inside those zones
// are subdivided so the taper is smooth. U keeps each point's original progress along the stroke
// (the flyover reveals by it); fadeIn is the progress at which the opacity is fully in.
export function taperStroke(pts, ws, Lin, Lout) {
  const d = [0]; for (let k = 1; k < pts.length; k++) d.push(d[k - 1] + pts[k].distanceTo(pts[k - 1]));
  const L = d[d.length - 1] || 1, n = pts.length - 1, P = [], W = [], U = [];
  const nib = x => Math.sqrt(Math.max(0, Math.min(1, x)) ** 2 * (3 - 2 * Math.max(0, Math.min(1, x))));
  // the tip keeps 35% of the width: a small rounded end, not a point drawn out over metres
  const push = (p, w, u, dd) => { P.push(p); W.push(w * (.35 + .65 * nib(dd / Math.max(Lin, 1e-3)) * nib((L - dd) / Math.max(Lout, 1e-3)))); U.push(u); };
  for (let k = 0; k < n; k++) {
    const near = d[k] < Lin * 1.3 || d[k + 1] > L - Lout * 1.3, m = near ? 8 : 1;
    for (let j = 0; j < m; j++) { const f = j / m; push(pts[k].clone().lerp(pts[k + 1], f), ws[k] + (ws[k + 1] - ws[k]) * f, (k + f) / n, d[k] + (d[k + 1] - d[k]) * f); }
  }
  push(pts[n].clone(), ws[n], 1, L);
  let fadeIn = 0; for (let k = 0; k < P.length; k++) if (d[Math.min(n, Math.floor(U[k] * n))] >= Lin) { fadeIn = U[k]; break; }
  return { P, W, U, fadeIn: Math.max(.005, fadeIn) };
}

// The bounces and roll after a shot lands, by surface (2026-12-13): the ball comes in at
// the vertical speed of its descent (from the flight's apex, less drag); each bounce keeps a
// share of its vertical speed (restitution) and of its forward speed (the surface's grip), until
// a hop would be under 0.7 m/s; then rolling friction brings it to rest. A green is soft and
// checks the ball, a fairway releases it, rough kills it, sand plugs it; a ball that holed out
// just rolls. The landing's forward speed is solved (bisection) so it stops exactly `roll` metres
// on, at the recorded spot. Returns equal-time samples [distance m, height m] and a playback
// time (seconds) for the flyover: the physics sped up uniformly, so its deceleration stays true.
const SURF = {   // restitution, forward speed kept per bounce, rolling deceleration (m/s²)
  green: [.2, .5, .9], fringe: [.24, .6, 1.3], fairway: [.3, .72, 1.6], tee: [.3, .72, 1.6],
  rough: [.14, .4, 4], trees: [.18, .4, 3.5], bunker: [.05, .12, 9], hole: [0, 1, 1.2],
};
export function bounceRoll(lie, roll, apex, N = 48, vLand = 0) {
  const [e, keep, dec0] = SURF[lie] || SURF.fairway, g = G0;
  const vy0 = Math.sqrt(2 * g * Math.max(1, apex)) * .8;
  const run = (vx, dec, grip = 1) => {   // hops [{x0, len, t, vy}] then the roll; grip < 1: the surface checks the ball harder
    const hops = []; let x = 0, vy = vy0, v = vx, t = 0;
    for (let n = 0; n < 6; n++) {
      vy *= e; v *= keep * grip;
      if (vy < .7) break;
      const th = 2 * vy / g; hops.push({ x0: x, t0: t, len: v * th, t: th, vy }); x += v * th; t += th;
    }
    const rt = v / dec, rl = v * v / (2 * dec);
    return { hops, roll: { x0: x, t0: t, v, t: rt, len: rl, dec }, total: x + rl, T: t + rt };
  };
  // With the flight's landing speed (vLand, m/s), the ball keeps it (2026-12-13: no freeze,
  // the motion carries through touchdown) and the surface's rolling deceleration is solved so it
  // stops exactly on the rest point. A fast landing into a short roll, which the bounces alone
  // would overshoot, is checked harder instead (the grip on each bounce is solved), still from the
  // landing speed: a soft green stops a 7-iron.
  let r = null;
  if (vLand > 0) {
    if (run(vLand, 1e4).total < roll) {
      let lo = 1e-6, hi = 1e4;   // distance falls as the deceleration grows (near zero: it rolls on and on, never faster than it landed)
      for (let k = 0; k < 80; k++) { const m = Math.sqrt(lo * hi); if (run(vLand, m).total > roll) lo = m; else hi = m; }
      r = run(vLand, Math.sqrt(lo * hi));
    } else {
      let lo = 0, hi = 1;   // distance grows with the grip factor; 0 stops it dead
      for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (run(vLand, dec0, m).total < roll) lo = m; else hi = m; }
      r = run(vLand, dec0, (lo + hi) / 2);
    }
    if (Math.abs(r.total - roll) > .01) r = null;   // a landing too slow to get there: solve the speed below
  }
  if (!r) {
    // the distance only grows with the landing speed: widen the bracket until it reaches the rest
    // point (grippy lies need far more than a fairway), then bisect
    let lo = 0, hi = 80;
    while (run(hi, dec0).total < roll && hi < 1e4) hi *= 2;
    for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (run(m, dec0).total < roll) lo = m; else hi = m; }
    r = run((lo + hi) / 2, dec0);
  }
  const path = [], T = Math.max(r.T, 1e-3), dec = r.roll.dec;
  for (let k = 0; k <= N; k++) {
    const t = T * k / N, h = r.hops.find(q => t >= q.t0 && t <= q.t0 + q.t);
    if (h) { const u = t - h.t0; path.push([h.x0 + h.len * u / h.t, h.vy * u - g * u * u / 2]); }
    else { const u = Math.min(r.roll.t, Math.max(0, t - r.roll.t0)); path.push([r.roll.x0 + r.roll.v * u - dec * u * u / 2, 0]); }
  }
  path[N] = [roll, 0];   // exactly on the recorded spot
  const v1 = r.hops.length ? r.hops[0].len / r.hops[0].t : r.roll.v;   // horizontal speed just after touchdown
  return { path, play: Math.max(.35, Math.min(2.2, T * .5)), hops: r.hops.length, total: r.total, T: r.T, keep1: vLand > 0 ? v1 / vLand : null };   // T: real seconds from touchdown to rest   // total: where the simulation itself stopped
}

// How far a shot rolled after it landed (metres), a guess from the club, the kind of shot and
// where it finished (2026-12-13: "guesstimate carry vs rollout"). Typical amateur numbers:
// a driver runs out about 12% of its distance on a fairway, irons less the shorter they are,
// wedges hardly at all; chips and punches mostly roll; rough, sand and greens grab the ball;
// water and lost balls don't roll. Never more than 40 m, and at least a short bounce.
export function rollout(s, len) {
  const club = (s.club || '').toLowerCase(), lie = s.lie || 'unknown';
  if (['water', 'ob', 'lost'].includes(lie)) return 0;
  let f;
  if (s.type === 'chip') f = .55;
  else if (s.type === 'punch') f = .35;
  else if (s.type === 'bunker') f = .12;
  else if (/driver/.test(club)) f = .12;
  else if (/wood/.test(club)) f = .09;
  else if (/hybrid/.test(club)) f = .07;
  else if (/iron/.test(club)) { const n = parseInt(club, 10) || 7; f = n <= 5 ? .06 : n <= 7 ? .045 : .03; }
  else if (/wedge|^[pgsl]w$|\d\d°/.test(club)) f = .02;
  else f = len > 200 ? .11 : len > 150 ? .07 : len > 100 ? .045 : .025;
  const k = { fairway: 1, fringe: .9, green: .7, tee: 1, rough: .35, trees: .25, bunker: .1, hole: .7 }[lie] ?? .6;
  return Math.max(Math.min(1.5, len * .2), Math.min(40, len * f * k, len * .7));
}

// maps: the course-renderer's per-cell cast shadow and land cover (ground.js decodeMaps).
export function buildHole(D, { heights, maps, lift = canopyLift(D), theme, trees = D.treeStyle3d || 'spheres' }) {
  const dark = theme === 'dark', C = PAL[theme], HAND = D.hand === 'left' ? -1 : 1;
  const shared = { res: { value: new THREE.Vector2(1, 1) }, dpr: { value: 2 }, focus: { value: new THREE.Vector3() } };   // focus: what the camera looks at (trees in front of it fade)   // set per frame by the stage
  const disposables = [];
  const keep = x => (disposables.push(x), x);
  const zAt = (u, v) => {
    const x = Math.min(Math.max(u, 0), 1) * (D.gw - 1), y = Math.min(Math.max(v, 0), 1) * (D.gh - 1), x0 = Math.floor(x), y0 = Math.floor(y);
    const x1 = Math.min(x0 + 1, D.gw - 1), y1 = Math.min(y0 + 1, D.gh - 1), fx = x - x0, fy = y - y0, z = (i, j) => heights[j * D.gw + i];
    return (z(x0, y0) * (1 - fx) + z(x1, y0) * fx) * (1 - fy) + (z(x0, y1) * (1 - fx) + z(x1, y1) * fx) * fy;
  };
  const EX = D.ex || 2.0, ground = ([u, v]) => zAt(u, v) * EX;
  const toV = ([u, v], up = 0) => new THREE.Vector3((u - .5) * D.widthM, ground([u, v]) + up, (v - .5) * D.heightM);
  const scene = new THREE.Scene();
  const SUN = new THREE.Vector3(...(D.sun || [-.55, .7, -.35])).normalize();   // where the sun was (course-renderer/prepare.mjs)

  // Ribbons are grouped per shot and part, so the flyover can reveal them in order.
  const parts = [];   // [{ shot, kind: 'flight' | 'flare' | 'land' | 'track' | 'mark', mats }]
  let group = null;
  const part = (shot, kind) => { group = []; parts.push({ shot, kind, mats: group }); };
  function ribbon(points, widths, { color, alpha = 1, dry = 0, dash = 0, seed = 0, fade = null, solid = false, us = null, fadeIn = 0 }) {   // fade: [from, to, end alpha]
    const n = points.length, pos = [], prev = [], next = [], side = [], width = [], uu = [], idx = [];
    for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
      const p = points[i], a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
      pos.push(p.x, p.y, p.z); prev.push(a.x, a.y, a.z); next.push(b.x, b.y, b.z); side.push(s); width.push(widths[i]); uu.push(us ? us[i] : i / (n - 1));
    }
    for (let i = 0; i < n - 1; i++) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('prev', new THREE.Float32BufferAttribute(prev, 3));
    geo.setAttribute('next', new THREE.Float32BufferAttribute(next, 3)); geo.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
    geo.setAttribute('width', new THREE.Float32BufferAttribute(width, 1)); geo.setAttribute('u', new THREE.Float32BufferAttribute(uu, 1));
    geo.setIndex(idx);
    const mat = keep(new THREE.ShaderMaterial({ transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, vertexShader: RIBBON_V, fragmentShader: RIBBON_F,
      uniforms: { color: { value: new THREE.Color(color) }, ink: { value: new THREE.Color(C.graphite) }, accent: { value: STROKE_ACCENT() }, alpha: { value: alpha }, solid: { value: solid ? 1 : 0 }, dry: { value: dry }, dash: { value: dash }, seed: { value: seed }, reveal: { value: 1 },
        fadeA: { value: fade ? fade[0] : 0 }, fadeB: { value: fade ? fade[1] : 0 }, fadeEnd: { value: fade ? fade[2] : 1 }, fadeIn: { value: fadeIn }, ...shared } }));
    const m = new THREE.Mesh(geo, mat); m.renderOrder = 10; m.frustumCulled = false;
    m.layers.set(1);   // the overlay: drawn after the painterly pass, so it stays crisp
    if (group) group.push(mat);
    return m;
  }

  // terrain: a regular grid of quantized heights
  const geo = keep(new THREE.PlaneGeometry(D.widthM, D.heightM, D.gw - 1, D.gh - 1)); geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position, hA = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) { pos.setY(i, heights[i] * EX + (lift ? lift[i] : 0)); hA[i] = heights[i] + D.zMin; }   // canopy masses stand up a little
  geo.setAttribute('height', new THREE.BufferAttribute(hA, 1)); geo.computeVertexNormals();
  const line = D.line.map(p => toV(p)), lineLen = line.reduce((s, p, i) => i ? s + p.distanceTo(line[i - 1]) : 0, 0);
  const a0 = line[0], a1 = line[line.length - 1], dir = a1.clone().sub(a0).setY(0).normalize(), mid = a0.clone().lerp(a1, .5);
  const radii = new THREE.Vector2(lineLen * .62 + 90, 170);
  // The play corridor (world xz), for the terrain fade and the camera clamp.
  const cor = (D.corridor?.pts || D.line).map(([u, v]) => new THREE.Vector2((u - .5) * D.widthM, (v - .5) * D.heightM)).slice(0, 12);
  while (cor.length < 12) cor.push(cor[cor.length - 1].clone());
  const corN = Math.min(12, (D.corridor?.pts || D.line).length), hw = D.corridor?.hw || 70;
  const corridorDist = (x, z) => { let b = 1e9; for (let i = 1; i < corN; i++) { const a = cor[i - 1], c = cor[i], dx = c.x - a.x, dz = c.y - a.y, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.y) * dz) / L2)); b = Math.min(b, Math.hypot(x - a.x - t * dx, z - a.y - t * dz)); } return b; };
  // the painted ground (ground.js): procedural washes from the feature vectors and the course-renderer's maps
  const G = groundMaterial(D, theme, maps, heights, { paper: { value: new THREE.Color(C.paper) }, graphite: { value: new THREE.Color(C.graphite) },
    light: { value: SUN }, gouache: { value: dark ? 1 : 0 },
    cor: { value: cor }, corN: { value: corN }, hw: { value: hw }, size: { value: new THREE.Vector2(D.widthM, D.heightM) }, ...shared });
  const terrain = keep(G.mat); G.textures.forEach(keep);
  const terrainMesh = new THREE.Mesh(geo, terrain); terrainMesh.renderOrder = -1; scene.add(terrainMesh);
  const fadeR = (x, z) => { const rx = x - mid.x, rz = z - mid.z; return Math.hypot((rx * dir.x + rz * dir.z) / radii.x, (-rx * dir.z + rz * dir.x) / radii.y); };

  // Course outlines (2026-12-14: "sharp and distinct at every zoom"): the edges of
  // fairways, greens, tees, bunkers and water as thin ink lines draped on the ground, on the
  // overlay layer, so they stay crisp at any distance (no texture resolution involved). Densified
  // every 2.5 m to follow the ground; dropped where the ground fades out.
  {
    const ink = new THREE.Color(dark ? '#a9c4ae' : '#2f5440'), wet = new THREE.Color(dark ? '#8fb0c4' : '#4f7890');
    // a little subtler than before (2026-12-13), and on the visible surface, canopy lift
    // included, so they sit exactly on the painted edges (ground.js paints them without wobble)
    const W = { green: 1.2, fairway: 1, tee: .95, bunker: .95, water: 1.1 };
    const liftAt = ([u, v]) => {
      if (!lift) return 0;
      const x = Math.min(Math.max(u, 0), 1) * (D.gw - 1), y = Math.min(Math.max(v, 0), 1) * (D.gh - 1), x0 = Math.floor(x), y0 = Math.floor(y);
      const x1 = Math.min(x0 + 1, D.gw - 1), y1 = Math.min(y0 + 1, D.gh - 1), fx = x - x0, fy = y - y0, l = (i, j) => lift[j * D.gw + i];
      return (l(x0, y0) * (1 - fx) + l(x1, y0) * fx) * (1 - fy) + (l(x0, y1) * (1 - fx) + l(x1, y1) * fx) * fy;
    };
    const onSurface = (uv, up) => toV(uv, up + liftAt(uv));
    const shown = p => corridorDist(p.x, p.z) < hw * 1.75 && Math.abs(p.x) < D.widthM / 2 - 30 && Math.abs(p.z) < D.heightM / 2 - 30;
    for (const o of D.outlines || []) {
      const P = o.pts, run = [];
      const flush = () => { const pts = run.splice(0); if (pts.length > 1) scene.add(ribbon(pts, pts.map(() => W[o.kind] || 1.1), { color: o.kind === 'water' ? wet : ink, alpha: dark ? .42 : .46, dry: .12, seed: P.length })); };
      for (let k = 1; k < P.length; k++) {
        const a = P[k - 1], b = P[k], L = Math.hypot((b[0] - a[0]) * D.widthM, (b[1] - a[1]) * D.heightM), n = Math.max(1, Math.ceil(L / 2.5));
        for (let j = k === 1 ? 0 : 1; j <= n; j++) {
          const t = j / n, v = onSurface([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], .3);
          if (shown(v)) run.push(v); else flush();
        }
      }
      flush();
    }
  }

  // trees as painted 3D volumes (when the hole's style asks for them)
  addTrees(scene, D, { style: trees, toV, ground, theme, shared, keep });

  // structures: modest washed massings from OSM footprints (large off-course blocks are dropped by the course-renderer)
  const buildMat = keep(new THREE.ShaderMaterial({
    transparent: true,
    uniforms: { col: { value: new THREE.Color(C.build) }, paper: { value: new THREE.Color(C.paper) }, light: { value: SUN }, gouache: { value: dark ? 1 : 0 }, alpha: { value: .6 }, ...shared },
    vertexShader: `varying vec3 vN; varying vec3 vW; void main() { vN = normalize(mat3(modelMatrix) * normal); vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 col, paper, light; uniform float dpr, gouache, alpha; varying vec3 vN; varying vec3 vW; ${NOISE}
      void main() { vec2 p = gl_FragCoord.xy / dpr; float tooth = noise(p * 1.2) * .6 + noise(p * 3.1) * .4;
        float lit = clamp(dot(vN, light), 0., 1.), roof = step(.6, vN.y);
        float k = mix(.55 + .45 * lit, 1.05, roof) * (.9 + .15 * noise(vW.xz * .4 + vW.y * .3));
        float mott = noise(vW.xz * .25) * .6 + noise(vW.xz * 1.3) * .4;
        vec3 c = gouache > .5 ? mix(paper, col * k, .55 + .25 * mott) : paper * mix(vec3(1.), col * k, .42 + .25 * mott);
        c = mix(c, c * vec3(.85, .88, .97), (1. - lit) * (1. - roof) * .5);
        gl_FragColor = vec4(c * (.94 + .08 * tooth), alpha); }`,
  }));
  const edgeMat = keep(new THREE.LineBasicMaterial({ color: C.graphite, transparent: true, opacity: .45 }));
  for (const b of D.buildings) {
    const pts = b.pts.map(([u, v]) => [(u - .5) * D.widthM, (v - .5) * D.heightM]);
    const bc = pts.reduce((a, q) => [a[0] + q[0] / pts.length, a[1] + q[1] / pts.length], [0, 0]);
    if (corridorDist(bc[0], bc[1]) > hw * 1.05) continue;
    const base = Math.min(...b.pts.map(ground));
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
    const g2 = keep(new THREE.ExtrudeGeometry(shape, { depth: Math.min(b.h, 14) * 1.15, bevelEnabled: false })); g2.rotateX(-Math.PI / 2); g2.translate(0, base, 0);
    const m = keep(buildMat.clone()); m.uniforms.col.value = new THREE.Color(b.col[theme]); m.uniforms.res = shared.res; m.uniforms.dpr = shared.dpr;
    scene.add(new THREE.Mesh(g2, m));
    const e = new THREE.LineSegments(keep(new THREE.EdgesGeometry(g2, 30)), edgeMat); e.position.set(.5, .2, -.4); scene.add(e);
  }

  // the shots
  const notes = [], flights = {}, paths = {}, lifts = {}, rolls = {}, rollPlay = {}, rollInfo = {};   // paths: every stroke's points, for the ball
  const pointOnLine = d => { let acc = 0; for (let i = 1; i < line.length; i++) { const s = line[i].distanceTo(line[i - 1]); if (acc + s >= d) return line[i - 1].clone().lerp(line[i], (d - acc) / s); acc += s; } return line[line.length - 1].clone(); };
  const orange = new THREE.Color(C.orange), softOrange = orange.clone().lerp(new THREE.Color(C.paper), .3), graphite = new THREE.Color(C.graphite);
  const seed = D.hole * 7 + 11;
  D.shots.forEach((s, i) => {
    if (s.type === 'penalty' || s.type === 'drop') {   // a pencil cross at the drop
      part(i, 'mark');
      const p = toV(s.to, .5);
      scene.add(ribbon([p.clone().add(new THREE.Vector3(-2, 0, -2)), p.clone().add(new THREE.Vector3(2, 0, 2))], [1.6, 1.6], { color: graphite, alpha: .8 }));
      scene.add(ribbon([p.clone().add(new THREE.Vector3(2, 0, -2)), p.clone().add(new THREE.Vector3(-2, 0, 2))], [1.6, 1.6], { color: graphite, alpha: .8 }));
      // a lateral drop (2026-12-13: no nearer the hole): a dotted pencil line from where the
      // ball left play to the cross
      const went = D.shots[i - 1]?.cross;
      if (went) { const c0 = toV(went, .5), pts = [], n = Math.max(2, Math.round(c0.distanceTo(p) / 1.5)); for (let k = 0; k <= n; k++) { const q = c0.clone().lerp(p, k / n); q.y = toV([went[0] + (s.to[0] - went[0]) * k / n, went[1] + (s.to[1] - went[1]) * k / n], .5).y; pts.push(q); }
        scene.add(ribbon(pts, pts.map(() => 1.1), { color: graphite, alpha: .7, dash: Math.max(2, n / 2), seed: i })); }   // a dot about every 3 m
      notes.push({ p, html: s.inferred ? '<i>+1 drop?</i>' : '+1 drop', shot: i });
      return;
    }
    const a = toV(s.from, .4), b = toV(s.to, .4), sr = rng(seed * 31 + i * 17 + 5);
    if (s.type === 'putt') {   // a lighter stroke on the ground, with a dotted roll line
      part(i, 'flight');
      const pts = [], w = [];
      for (let k = 0; k <= 20; k++) { const t = k / 20, p = a.clone().lerp(b, t); p.y = ground([s.from[0] + (s.to[0] - s.from[0]) * t, s.from[1] + (s.to[1] - s.from[1]) * t]) + .3; pts.push(p); w.push(2.6 - 1.1 * t); }
      paths[i] = pts;
      { const pl = a.distanceTo(b), T = taperStroke(pts, w, Math.min(.6, pl * .1), Math.min(.5, pl * .08)); scene.add(ribbon(T.P, T.W, { color: softOrange, alpha: .85, seed: i, fade: [0, 1, .6], solid: true, us: T.U, fadeIn: T.fadeIn })); }   // putts fade a little less: they're short
      scene.add(ribbon(pts.map(p => p.clone().add(new THREE.Vector3(.6, 0, .6))), w.map(() => 1), { color: orange, alpha: .5, dash: 9, seed: i }));
      return;
    }
    // A shot that didn't move (a whiff, or a recording glitch): nothing to draw, and the ball rests
    // where it lay (review: a zero length made NaN geometry, avoid points and callouts).
    if (a.distanceTo(b) < .3) { part(i, 'flight'); paths[i] = [a.clone(), a.clone()]; return; }
    const chord = b.clone().sub(a), len = chord.length(), d2 = new THREE.Vector3(chord.x, 0, chord.z).normalize(), right = new THREE.Vector3(-d2.z, 0, d2.x);
    const target = s.type === 'tee' || s.type === 'layup' ? pointOnLine(Math.min(lineLen, a.distanceTo(line[0]) + len)) : s.type === 'punch' ? b.clone() : toV(D.pin);
    const td = new THREE.Vector3(target.x - a.x, 0, target.z - a.z).normalize(), tRight = new THREE.Vector3(-td.z, 0, td.x);
    const offset = new THREE.Vector3(b.x - a.x, 0, b.z - a.z).dot(tRight);   // + finished right of the intended line
    const missed = !!s.missed, sd = offset * HAND, big = Math.abs(offset) > 15;
    const shape = Math.abs(offset) < 4 ? 'straight' : sd > 0 ? (big ? 'slice' : 'fade') : (big ? 'hook' : 'draw');
    // Carry and rollout (2026-12-13): the ball flies to where it landed, bounces, and rolls
    // to where it stopped. Estimated from the club, the shot and where it finished (rollout()).
    const roll = rollout(s, len), cf = len > 0 ? (len - roll) / len : 1, c = a.clone().lerp(b, cf);
    c.y = ground([s.from[0] + (s.to[0] - s.from[0]) * cf, s.from[1] + (s.to[1] - s.from[1]) * cf]) + .4;
    // One gentle hand tremor for every flight: a bad shot reads from its curve and its note, not
    // from a wiggle (2026-12-13).
    const pw = big ? 2.7 : 2, calm = missed ? 1 : .6, wob = .12 * Math.min(1, len / 150),   // the tremor scales with the shot: a chip doesn't wiggle
      apex = Math.min(42, len * cf * .2);
    const pts = [], w = [], N = 90, hlen = Math.hypot(c.x - a.x, c.z - a.z), prof3 = ballFlight(hlen, 0, N);
    const peak = Math.max(...prof3.map(q => q[1])) || 1;
    for (let k = 0; k <= N; k++) {
      // equal steps in time along a real ball flight: distance fraction t (of the carry), height above the chord
      const t = prof3[k][0], tc = t * cf, p = a.clone().lerp(b, tc);
      p.addScaledVector(right, offset * calm * (s.bow ?? 1) * (Math.pow(t, pw) - t));   // bow: 0, a penalised shot drawn straight (lib/golfdata.mjs: where its curve couldn't leave play legally)
      p.y += (c.y - a.y) * t - (b.y - a.y) * tc + prof3[k][1] * Math.min(1, apex * 1.15 / peak);   // the real arc's shape, no taller than the old apex
      // never through the (exaggerated) ground: the flight clears any mound under it
      const gy = ground([s.from[0] + (s.to[0] - s.from[0]) * tc, s.from[1] + (s.to[1] - s.from[1]) * tc]) + .4 + 2.5 * Math.sin(Math.PI * t);
      if (p.y < gy) p.y = gy;
      p.addScaledVector(right, Math.sin(t * 23) * wob * Math.sin(Math.PI * t));
      pts.push(p);
      // an even stroke (2026-12-13: "doesn't need to start as thick"): a gentle easing from
      // the strike to mid-flight and back, never a fat opening
      const prof = t < .5 ? 1 - (t / .5) * .15 : .85 + (t - .5) / .5 * .1;
      w.push(4.4 * prof);
    }
    part(i, 'flight'); flights[i] = pts; paths[i] = pts; lifts[i] = prof3.map(q => Math.max(0, q[1]) / peak);
    { const T = taperStroke(pts, w, Math.min(1.6, hlen * .03), Math.min(1.2, hlen * .03));   // a short, soft rounded tip at each end, never square
      scene.add(ribbon(T.P, T.W, { color: orange, alpha: 1, seed: i * 3.1, fade: [0, 1, .5], solid: true, us: T.U, fadeIn: T.fadeIn })); }   // solid at the strike, 50% where it lands
    part(i, 'flare');
    for (const o of [-1, 1]) {   // speed lines trailing the early flight
      const sp = [], sw = [];
      for (let k = 3; k <= 30; k++) { const p = pts[k].clone(); p.y += o * 1.6; p.addScaledVector(right, o * .8); sp.push(p); sw.push(1.3); }
      scene.add(ribbon(sp, sw, { color: orange, alpha: .45, dry: .75, seed: i + o, fade: [3 / N, 30 / N, .5] }));   // same fade, where they sit on the flight
    }
    for (let k = 0; k < 4; k++) {   // impact flare: four strokes fanned up and back from the strike
      const ang = (-.75 + k * .5) + (sr() - .5) * .15, L = 4 + sr() * 1.5;
      const dv = new THREE.Vector3(0, Math.cos(ang), 0).addScaledVector(right, Math.sin(ang) * .9).addScaledVector(d2, -.35).normalize();
      const p0 = a.clone().addScaledVector(dv, 1.6), p1 = a.clone().addScaledVector(dv, L);
      scene.add(ribbon([p0, p0.clone().lerp(p1, .5), p1], [2.4, 1.3, .15], { color: orange, alpha: .85, seed: k, solid: true }));
    }
    part(i, 'land');
    for (let k = 0; k < 3; k++) {   // where it landed: three ticks
      const ang = Math.atan2(d2.z, d2.x) + Math.PI + (k - 1) * .7, v = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
      scene.add(ribbon([c.clone().addScaledVector(v, 1.5), c.clone().addScaledVector(v, 4)], [1.8, .3], { color: orange, alpha: .75, seed: k + 3, solid: true }));
    }
    if (roll > 0) {
      // The bounces and the roll (2026-12-13: "more natural, physics-based bounces"), from
      // bounceRoll(): each hop lower and shorter, then rolling friction to rest, exactly on the
      // recorded spot. Equal steps in time, so the ball (setBall) moves as the physics does;
      // drawn in step with it (reveal driven by setBall), in the putts' softer orange.
      part(i, 'roll');
      const sim = bounceRoll(s.lie, roll, Math.max(...prof3.map(q => q[1])), 48, prof3.vxLand);
      const R = sim.path.map(([d, y]) => {
        const uf = cf + (1 - cf) * d / roll, p = a.clone().lerp(b, uf);
        p.y = ground([s.from[0] + (s.to[0] - s.from[0]) * uf, s.from[1] + (s.to[1] - s.from[1]) * uf]) + .35 + y;
        return p;
      });
      rolls[i] = R; rollPlay[i] = sim.play; rollInfo[i] = { T: sim.T, flightT: prof3.T, keep1: sim.keep1 };   // keep1: the speed kept through touchdown (vs the flight's landing speed)
      { const T = taperStroke(R, R.map((_, k) => 2.3 - .9 * k / (R.length - 1)), Math.min(.8, roll * .1), Math.min(.8, roll * .1));
        scene.add(ribbon(T.P, T.W, { color: softOrange, alpha: .8, seed: i + 9, fade: [0, 1, .7], solid: true, us: T.U })); }
    }
    part(i, 'track');
    const gt = [], gw = [];   // faint graphite ground track, under the flight
    for (let k = 0; k <= 40; k++) { const t = k / 40, tc = t * cf, uv = [s.from[0] + (s.to[0] - s.from[0]) * tc, s.from[1] + (s.to[1] - s.from[1]) * tc], p = pts[Math.round(t * N)].clone(); p.y = ground(uv) + .3; gt.push(p); gw.push(1.1); }
    scene.add(ribbon(gt, gw, { color: graphite, alpha: .35, dash: 26, seed: i }));
    if (missed && shape !== 'straight') {
      const where = s.lie === 'trees' ? 'into the trees' : s.lie === 'water' ? 'into the water' : s.lie === 'ob' ? 'out of bounds' : s.lie === 'lost' ? 'lost ball' : `${sd > 0 ? 'right' : 'left'} ${s.lie || 'rough'}`;
      notes.push({ p: b.clone(), html: `<em>${shape}!</em> ${where}`, shot: i });
    }
  });

  const rollMats = {}; for (const q of parts) if (q.kind === 'roll') rollMats[q.shot] = q.mats;

  // flagstick and a small painted flag, to scale times PIN_K for legibility (2026-12-15:
  // the old 16 m stick and 6.5 m flag were "far too big"): a 7 ft (2.13 m) pin with a 20 x 14 in
  // (0.51 x 0.36 m) flag, times 3.
  group = null;
  const pin = toV(D.pin);
  // How many putts, written by the green (2026-12-13); it appears with the last putt.
  const puttIdx = D.shots.map((x, i) => x.type === 'putt' ? i : -1).filter(i => i >= 0);
  if (puttIdx.length) notes.push({ p: pin.clone(), html: puttIdx.length > 2 ? `<em>${puttIdx.length} putts</em>` : `${puttIdx.length} putt${puttIdx.length > 1 ? 's' : ''}`, shot: puttIdx[puttIdx.length - 1] });

  // The ball (2026-12-13): a small drawn sphere that travels each stroke in the flyover,
  // Overlay layer, so the paint pass never smears it;
  // the stage sizes it each frame so it stays a few pixels across at any distance.
  const ball = new THREE.Group(); ball.visible = false; ball.layers.set(1);
  const ballMesh = new THREE.Mesh(keep(new THREE.SphereGeometry(1, 20, 14)), keep(new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, transparent: true,
    uniforms: { col: { value: new THREE.Color(dark ? '#f1eee6' : '#ffffff') }, ink: { value: graphite } },
    vertexShader: 'varying vec3 vN; void main() { vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `uniform vec3 col, ink; varying vec3 vN;
      void main() { float lit = .74 + .26 * dot(vN, normalize(vec3(-.4, .7, .6))), rim = smoothstep(.45, .12, vN.z);
        gl_FragColor = vec4(mix(col * lit, ink, rim * .9), 1.); }`,
  })));
  ballMesh.renderOrder = 13; ballMesh.layers.set(1); ballMesh.frustumCulled = false;
  scene.add(ball); ball.add(ballMesh);   // no spot under it (2026-12-13: it read as a reflection)
  const groundAt = (x, z) => ground([x / D.widthM + .5, z / D.heightM + .5]);
  // Put the ball on stroke i at progress p (0 at the strike, 1 where it finished); null hides it.
  const setBall = st => {
    const P = st && paths[st.i];
    ball.visible = !!P;
    if (!P) return;
    const f = Math.max(0, Math.min(1, st.p)) * (P.length - 1), k = Math.min(P.length - 2, Math.floor(f));
    ball.position.copy(P[k]).lerp(P[k + 1], f - k);
    if (st.settle != null) {   // after landing: the bounce and roll to where it stopped (drawn as it goes)
      const q = Math.max(0, Math.min(1, st.settle)), Rr = rolls[st.i], sh = D.shots[st.i];
      for (const m of rollMats[st.i] || []) m.uniforms.reveal.value = q;
      if (Rr) { const g = q * (Rr.length - 1), j = Math.min(Rr.length - 2, Math.floor(g)); ball.position.copy(Rr[j]).lerp(Rr[j + 1], g - j); }
      // no roll: a little bounce in place, except for a ball that holed out or went into water,
      // out of bounds or lost (polish-2)
      else if (sh && !['hole', 'ob', 'lost', 'water'].includes(sh.lie)) ball.position.y += .8 * Math.abs(Math.sin(Math.PI * Math.min(1, q * 1.7))) * (1 - q);
    }
    ball.userData.k = lifts[st.i] ? 1 + .45 * (lifts[st.i][k] + (lifts[st.i][k + 1] - lifts[st.i][k]) * (f - k)) : 1;   // a little larger at the apex
  };
  const sizeBall = cam => { if (!ball.visible) return; const k = cam.position.distanceTo(ball.position) * .0034; ballMesh.scale.setScalar(k * (ball.userData.k || 1)); };   // about 65% of the old size (2026-12-13: in scale)
  scene.add(ribbon([pin.clone(), pin.clone().add(new THREE.Vector3(0, PIN_H, 0))], [1.6, 1.3], { color: graphite, alpha: .9 }));
  const fc = document.createElement('canvas'); fc.width = 160; fc.height = 110;
  { const x = fc.getContext('2d'), r4 = rng(seed + 7);
    const wave = j => [[4, 6 + j], [80, 28 + j * .5], [156, 52 + j], [80, 76 + j * .5], [4, 100 + j]];   // a triangular pennant
    for (let i = 0; i < 9; i++) { x.beginPath(); wave((r4() - .5) * 4).forEach(([a, b], k) => (k ? x.lineTo(a + (r4() - .5) * 4, b + (r4() - .5) * 4) : x.moveTo(a, b))); x.closePath(); x.fillStyle = rgba(C.orange, .16); x.fill(); }
    x.beginPath(); wave(0).forEach(([a, b], k) => (k ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.strokeStyle = rgba(C.graphite, .6); x.lineWidth = 2; x.stroke(); }
  const fg = keep(new THREE.PlaneGeometry(FLAG_W, FLAG_H, 10, 1)), fp = fg.attributes.position;
  for (let i = 0; i < fp.count; i++) { const a = (fp.getX(i) + FLAG_W / 2) / FLAG_W; fp.setZ(i, Math.sin(a * 7.15) * .07 * FLAG_W * a); }   // the same ripple as before, scaled
  const flag = new THREE.Mesh(fg, keep(new THREE.MeshBasicMaterial({ map: keep(new THREE.CanvasTexture(fc)), side: THREE.DoubleSide, transparent: true, depthTest: false })));
  flag.position.copy(pin).add(new THREE.Vector3(FLAG_W / 2, PIN_H - FLAG_H / 2 - .05 * PIN_K, 0)); flag.renderOrder = 11; flag.layers.set(1); scene.add(flag);

  const radius = lineLen * .9 + 50, az = Math.atan2(-dir.x, -dir.z) + .09;
  // Which side of the line the overview camera stands (-1, the default: tee bottom right; or +1):
  // trees between the camera and the line of play hide it, so score each side by the trees standing
  // on it near the line (taller and closer count more) and take the clearer one, keeping the
  // default unless the other side is clearly clearer.
  const camSide = () => {
    const score = sg => { const th = az + sg * .61, cx = Math.sin(th), cz = Math.cos(th); let sc = 0;
      for (const [u, v, , h] of D.canopy || []) {
        const x = (u - .5) * D.widthM, z = (v - .5) * D.heightM; let best = null;
        for (let k = 1; k < line.length; k++) { const p = line[k - 1], q = line[k], dx = q.x - p.x, dz = q.z - p.z, t = Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / (dx * dx + dz * dz || 1))), lx = x - p.x - t * dx, lz = z - p.z - t * dz, d = Math.hypot(lx, lz); if (!best || d < best.d) best = { d, lx, lz }; }
        if (best && best.d < 70 && best.lx * cx + best.lz * cz > 0) sc += (h || 8) * Math.exp(-best.d / 30);
      }
      return sc; };
    const def = score(-1), alt = score(1);
    return alt < def * .7 ? 1 : -1;
  };
  const side = camSide();   // one side for the overview and the whole flyover
  const views = {
    default: { target: mid.clone().setY(mid.y * .5), r: radius, theta: az, phi: 1.02 },
    green: { target: pin.clone(), r: 72, theta: az + .25, phi: .95 },
    side: { target: mid.clone().lerp(pin, .35).setY(mid.y * .5), r: lineLen * .42 + 30, theta: az + .95, phi: 1.08 },
    // The finish: the whole hole in view, tee to green with every shot (2026-12-13).
    // A lower, oblique three-quarter view (2026-12-13, from an orbited pose; "so we can
    // better see the arc of the shots"): about 34 degrees up, and turned 35 degrees off the line of
    // play, so the flights are seen from the side, the hole runs diagonally and the terrain and
    // trees read in 3D, not head-on down the hole. The side is the one where the
    // trees block the line of play least (camSide); by default the tee sits bottom right and the
    // green top left. The whole hole and every shot are fitted with a small margin. The still, the
    // live resting pose and the flyover's start and end all use it.
    final: fitView([...line, ...D.shots.flatMap(x => [toV(x.from), toV(x.to)])], az + side * .61, .97, { margin: .8 }),   // room at the edges for the callouts
  };
  // Reveal the strokes up to shot `i` at progress `p` (0..1); the rest stay hidden.
  // (the current shot's roll is drawn by setBall, in step with the ball)
  const reveal = (i, p) => { for (const q of parts) { const v = q.shot < i ? 1 : q.shot > i ? 0 : q.kind === 'roll' ? 0 : q.kind === 'flight' || q.kind === 'track' ? p : q.kind === 'flare' ? (p > 0 ? 1 : 0) : (p >= .98 ? 1 : 0); for (const m of q.mats) m.uniforms.reveal.value = v; } };
  const dispose = () => { for (const d of disposables) d.dispose(); };
  const avoid = [...Object.values(flights).flatMap(f => f.filter((_, k) => k % 6 === 0)), pin.clone(), pin.clone().add(new THREE.Vector3(0, PIN_H, 0)), ...D.shots.map(x => toV(x.to, .4))];
  return { scene, notes, views, side, ballAt: () => (ball.visible ? ball.position.clone() : null), lineLen, shared, dispose, reveal, rollPlay, rollInfo, groundBytes: G.gpuBytes, flights, avoid, setBall, sizeBall, sun: D.sunInfo || null, shots: D.shots.map((s, i) => ({ ...s, a: toV(s.from, .4), b: toV(s.to, .4), i })), line, pin, dir, az,
    corridor: { cor: cor.slice(0, corN), hw, dist: corridorDist } };
}

// Camera helpers shared by the course-renderer and the live view.
// The closest view from a direction (theta, phi) that keeps every point inside `margin` of the
// frame (in normalized device units), looking at `target` (default: the points' centre).
const fitCam = new THREE.PerspectiveCamera(30, ASPECT, 1, 4000);
export function fitView(points, theta, phi, { margin = .8, target = null, min = 40, max = 1600 } = {}) {
  const t = target ? target.clone() : points.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / points.length);
  const fits = r => { placeCamera(fitCam, { target: t, r, theta, phi }); fitCam.updateMatrixWorld(); return points.every(p => { const q = p.clone().project(fitCam); return q.z < 1 && Math.abs(q.x) <= margin && Math.abs(q.y) <= margin; }); };
  const fitR = () => { let lo = min, hi = max; if (fits(lo)) return lo; for (let k = 0; k < 22; k++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m; } return hi; };
  let r = fitR();
  // Perspective puts the near end lower than the far end rises: re-centre the target on the
  // points' framed extent (on its own ground height) and fit again, a few times.
  if (!target) for (let it = 0; it < 6; it++) {
    placeCamera(fitCam, { target: t, r, theta, phi }); fitCam.updateMatrixWorld();
    const q = points.map(p => p.clone().project(fitCam)), cx = (Math.min(...q.map(v => v.x)) + Math.max(...q.map(v => v.x))) / 2, cy = (Math.min(...q.map(v => v.y)) + Math.max(...q.map(v => v.y))) / 2;
    if (Math.abs(cx) < .01 && Math.abs(cy) < .01) break;
    const ray = new THREE.Vector3(cx, cy, .5).unproject(fitCam).sub(fitCam.position).normalize(), k = (t.y - fitCam.position.y) / ray.y;
    if (!(k > 0)) break;
    t.copy(fitCam.position).addScaledVector(ray, k);
    r = fitR();
  }
  return { target: t, r, theta, phi };
}
// Render without the painterly pass: every layer at once.
export function renderPlain(renderer, scene, cam) { cam.layers.enableAll(); renderer.render(scene, cam); }
export function placeCamera(cam, v) {
  cam.position.copy(v.target).add(new THREE.Vector3().setFromSphericalCoords(v.r, v.phi, v.theta));
  cam.lookAt(v.target);
}
// Callouts (2026-12-13): never over each other, the ball path, the flag or the frame
// edge, and right beside the point they describe, with no leader line ("notes don't need the
// arrow line"): near enough that the association is plain, on the side away from the path.
// Notes that would sit on the same spot merge into one ("slice! +1 drop"). Positions are
// fractions of the viewport, so the still and the live canvas share them; y is the text's bottom.
// prev: { html: [dx, dy] } where each label sat last time (px from its point, this frame of
// reference): staying put costs nothing, moving costs, so labels only move when they must.
export function layoutNotes(notes, cam, w, h, widthOf, avoid = [], prev = null) {
  const proj = v => { const p = v.clone().project(cam); return { x: (p.x + 1) / 2 * w, y: (1 - p.y) / 2 * h, on: p.z < 1 && Math.abs(p.x) < 1.02 && Math.abs(p.y) < 1.02 }; };
  const obstacles = avoid.map(proj).filter(p => p.on);
  const groups = [];
  for (const n of notes) {
    const a = proj(n.p); if (!a.on) continue;
    const g = groups.find(q => Math.hypot(q.a.x - a.x, q.a.y - a.y) < 12);   // the same spot, not just nearby
    if (g) g.html += ' ' + n.html; else groups.push({ a, html: n.html, p: n.p });
  }
  const boxes = [], out = [];
  const hit = (b, o) => !(b.x1 < o.x0 || b.x0 > o.x1 || b.y1 < o.y0 || b.y0 > o.y1);
  for (const { a, html, p } of groups) {
    const tw = widthOf(html), th = 15;
    let best = null;
    for (const r of [6, 12, 20, 30]) for (let k = 0; k < 16; k++) {
      const ang = k / 16 * Math.PI * 2, dx = Math.cos(ang), dy = Math.sin(ang);
      // the box's nearest edge sits r from the point, in that direction
      const x0 = dx > .3 ? a.x + r * dx : dx < -.3 ? a.x + r * dx - tw : a.x - tw / 2 + dx * r;
      const yc = a.y + r * dy * .8, y0 = dy > .3 ? yc : dy < -.3 ? yc - th : yc - th / 2;
      const b = { x0: x0 - 3, x1: x0 + tw + 3, y0: y0 - 2, y1: y0 + th + 2 };
      let pen = 0;
      if (b.x0 < 4 || b.x1 > w - 4 || b.y0 < 4 || b.y1 > h - 4) pen += 1000;                 // off the frame
      for (const o of boxes) if (hit(b, o)) pen += 500;                                        // another note
      if (a.x > b.x0 && a.x < b.x1 && a.y > b.y0 && a.y < b.y1) pen += 400;                    // its own point
      for (const o of obstacles) if (o.x > b.x0 - 4 && o.x < b.x1 + 4 && o.y > b.y0 - 4 && o.y < b.y1 + 4) pen += 70;   // the path, the flag
      pen += r * 1.2;
      const pv = prev && prev[html];
      if (pv) pen += Math.hypot(x0 - (a.x + pv[0]), y0 - (a.y + pv[1])) * .9;   // hysteresis: stay where it was
      if (!best || pen < best.pen) best = { pen, b, x0, y0 };
    }
    // never past the frame's edge (2026-12-13: never over the title or the frame), even
    // when every place near its point is taken: pulled in, kept off the others by the scores above
    const cx = Math.max(4, Math.min(w - 4 - tw, best.x0)), cy = Math.max(4, Math.min(h - 4 - th, best.y0));
    if (cx !== best.x0 || cy !== best.y0) best = { ...best, x0: cx, y0: cy, b: { x0: cx - 3, x1: cx + tw + 3, y0: cy - 2, y1: cy + th + 2 } };
    boxes.push(best.b);
    // a note left of its point is anchored by its right edge (xr), so it stays beside the point
    // when the page draws it smaller than measured here (the still at desktop widths)
    out.push({ html, x: best.x0 / w, xr: (best.x0 + tw) / w, left: best.x0 + tw / 2 < a.x, y: (best.y0 + th) / h, ax: a.x / w, ay: a.y / h, p });
  }
  return out;
}
