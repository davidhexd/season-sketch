// The painted ground, generated where it's drawn (2026-12-13: "switch over to the live 3D
// code rendering"; see the procedural render spike's task record). Shared by the page
// and the course-renderer's stills, so both match. Inputs, all small:
//   D.features   the course's OSM features near the hole, in decimetres from the crop's NW corner
//                (fairway, green, tee, bunker and water polygons; cart paths and paths as lines)
//   maps         per height-grid cell, precomputed by the course-renderer (maps.bin, about 6 KB): the sun's
//                cast shadow (ray-marched through the ground and tree crowns) and a land-cover
//                class from NAIP imagery (turf, bare, canopy, paving, water)
//   heights      the terrain; the DEM hillshade (slopes from the sun, hollows) is computed here
//   D.turf       NAIP's mean turf colour; D.sun the sun where and when the hole was played
// At load, signed distance fields for the features and the hillshade are computed on the CPU
// (about 10-20 ms; no GPU pass, so nothing extra to compile on a cold Safari). Per fragment the shader paints the
// washes as functions of distance (sharp at any zoom), with glaze variation, wet edges, blooms,
// bare paper, mowing stripes, bunker lips on the sun side and granulation, then
// composites them as the old paint pass did: hillshade and cast shadow, the land-cover variety,
// the fade into turf and out to paper.
import * as THREE from 'three';

export const NOISE = `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;

// The washes' colours (from the original paint pass), and the composite's shade and turf colours.
const GPAL = {
  light: { rough: '#b9c98f', fairway: '#7fb456', stripe: '#5f9a3e', collar: '#9ccc6c', green: '#3f9440', tee: '#69a84c', sand: '#e2bf78', water: '#6aa6cc',
    paved: '#bdb4a3', canopy: '#3d6f35', bare: '#d9cfae', shade: [62, 104, 66], turf: [196, 222, 170], shadeAmt: .16, castAmt: .26 },
  dark: { rough: '#86986a', fairway: '#97b873', stripe: '#a9c986', collar: '#a4c482', green: '#b9db94', tee: '#9cbd78', sand: '#d7c08c', water: '#3d7092',
    paved: '#8d877a', canopy: '#4d6b43', bare: '#6d6650', shade: [10, 26, 14], turf: [56, 84, 52], shadeAmt: .28, castAmt: .38 },
};
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The canopy's gentle relief on the terrain grid (metres), so the tree masses read in 3D.
export function canopyLift(D) {
  const { gw, gh } = D, W = D.widthM, Hm = D.heightM, lift = new Float32Array(gw * gh);
  for (const [u, v, r, h] of D.canopy || []) {
    const hEff = Math.min(5, h * .28), R = r * 1.6, gx = u * (gw - 1), gy = v * (gh - 1), cell = W / (gw - 1);
    for (let y = Math.max(0, Math.floor(gy - R / cell)); y <= Math.min(gh - 1, Math.ceil(gy + R / cell)); y++)
      for (let x = Math.max(0, Math.floor(gx - R / cell)); x <= Math.min(gw - 1, Math.ceil(gx + R / cell)); x++) {
        const d = Math.hypot((x - gx) * cell, (y - gy) * (Hm / (gh - 1)));
        const val = hEff * (1 - smooth(.3, 1.6, d / r)); if (val > lift[y * gw + x]) lift[y * gw + x] = val;
      }
  }
  for (let pass = 0; pass < 3; pass++) {   // soften into rolling masses, not cones
    const src = lift.slice();
    for (let y = 1; y < gh - 1; y++) for (let x = 1; x < gw - 1; x++) { let a = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) a += src[(y + dy) * gw + x + dx]; lift[y * gw + x] = a / 9; }
  }
  return lift;
}

// ---------- signed distance fields, on the CPU ----------
export const R_FIELD = 12;   // metres either side of an edge the 8 bits cover (about 9 cm a step)
// chans: up to 4 of { polys: [[x, y]...] closed rings (filled, signed), lines: open polylines }.
function sdf(chans, tw, th, texel) {
  const out = new Uint8Array(tw * th * 4).fill(255), dist = new Float32Array(tw * th), inside = new Uint8Array(tw * th), xs = [];
  chans.forEach((c, k) => {
    dist.fill(R_FIELD); inside.fill(0);
    const seg = (ax, ay, bx, by) => {
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R_FIELD) / texel)), i1 = Math.min(tw - 1, Math.ceil((Math.max(ax, bx) + R_FIELD) / texel));
      const j0 = Math.max(0, Math.floor((Math.min(ay, by) - R_FIELD) / texel)), j1 = Math.min(th - 1, Math.ceil((Math.max(ay, by) + R_FIELD) / texel));
      for (let j = j0; j <= j1; j++) {
        const py = (j + .5) * texel;
        for (let i = i0; i <= i1; i++) {
          const px = (i + .5) * texel, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2));
          const ex = px - ax - t * dx, ey = py - ay - t * dy, d = Math.sqrt(ex * ex + ey * ey), o = j * tw + i;
          if (d < dist[o]) dist[o] = d;
        }
      }
    };
    for (const p of c.polys || []) {
      if (p.length < 3) continue;
      for (let a = 0; a < p.length; a++) { const b = (a + 1) % p.length; seg(p[a][0], p[a][1], p[b][0], p[b][1]); }
      // even-odd scanline fill of this ring, united with the others
      let y0 = Infinity, y1 = -Infinity; for (const q of p) { y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
      for (let j = Math.max(0, Math.floor(y0 / texel)); j <= Math.min(th - 1, Math.ceil(y1 / texel)); j++) {
        const y = (j + .5) * texel; xs.length = 0;
        for (let a = 0, b = p.length - 1; a < p.length; b = a++) { const [xa, ya] = p[a], [xb, yb] = p[b]; if ((ya > y) !== (yb > y)) xs.push(xa + (y - ya) / (yb - ya) * (xb - xa)); }
        xs.sort((u, v) => u - v);
        for (let n = 0; n + 1 < xs.length; n += 2) for (let i = Math.max(0, Math.ceil(xs[n] / texel - .5)); i <= Math.min(tw - 1, Math.floor(xs[n + 1] / texel - .5)); i++) inside[j * tw + i] = 1;
      }
    }
    for (const p of c.lines || []) for (let a = 1; a < p.length; a++) seg(p[a - 1][0], p[a - 1][1], p[a][0], p[a][1]);
    for (let o = 0; o < tw * th; o++) { const s = inside[o] ? -dist[o] : dist[o]; out[o * 4 + k] = Math.round((.5 + .5 * s / R_FIELD) * 255); }
  });
  const t = new THREE.DataTexture(out, tw, th, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true;
  return t;
}
export function buildFields(D, texel = 1) {
  const tw = Math.ceil(D.widthM / texel), th = Math.ceil(D.heightM / texel), F = D.features || {}, k = .1;   // decimetres
  const m = kind => (F[kind] || []).map(p => p.map(([x, y]) => [x * k, y * k]));
  const A = sdf([{ polys: m('fairway') }, { polys: m('green') }, { polys: m('tee') }, { polys: m('bunker') }], tw, th, texel);
  const B = sdf([{ polys: m('water') }, { lines: [...m('cartpath'), ...m('path')] }], tw, th, texel);
  return { A, B, size: new THREE.Vector2(tw * texel, th * texel), bytes: 2 * tw * th * 4 };
}

// A soft hillshade from the DEM, so mounds, bunker lips, tees and greens read even on gentle
// ground: slopes turned from the sun take a graded wash, hollows a touch more. 0..1 per cell.
export function hillshade(D, heights) {
  const { gw: zw, gh: zh } = D, ex = D.ex || 2, cw = D.widthM / (zw - 1), ch = D.heightM / (zh - 1);
  const zAt = (x, y) => heights[Math.max(0, Math.min(zh - 1, y)) * zw + Math.max(0, Math.min(zw - 1, x))];
  const out = new Float32Array(zw * zh), Ld = D.sun || [-.55, .7, -.35], Ln = Math.hypot(...Ld);
  for (let y = 0; y < zh; y++) for (let x = 0; x < zw; x++) {
    const dx = (zAt(x + 1, y) - zAt(x - 1, y)) * ex / (2 * cw), dy = (zAt(x, y + 1) - zAt(x, y - 1)) * ex / (2 * ch);
    const nl = Math.hypot(dx, 1, dy), lit = (-dx * Ld[0] + Ld[1] - dy * Ld[2]) / nl / Ln;
    let mean = 0; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) mean += zAt(x + i, y + j);
    const hollow = Math.max(0, mean / 49 - zAt(x, y)) * ex;
    out[y * zw + x] = Math.min(1, Math.max(0, (.92 - lit) * 1.6 + hollow * .12));
  }
  return out;
}

// ---------- the maps, as textures ----------
// maps: { shadow, cls } Uint8Arrays over the height grid (gw x gh). cls: 0 turf, 1 bare,
// 2 canopy, 3 paving, 4 water. The classes become a soft one-hot texture (a small blur), so the
// variety has painted edges, not cells.
export function mapTextures(D, maps, heights) {
  const { gw, gh } = D, n = gw * gh, a = new Uint8Array(n * 4), oh = new Float32Array(n * 4), b = new Uint8Array(n * 4), hill = hillshade(D, heights);
  for (let i = 0; i < n; i++) { a[i * 4] = maps.shadow[i]; a[i * 4 + 1] = Math.round(hill[i] * 255); a[i * 4 + 3] = 255; const c = maps.cls ? maps.cls[i] : 0; if (c >= 1 && c <= 4) oh[i * 4 + c - 1] = 1; }
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const s = [0, 0, 0, 0]; let w = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const xx = x + i, yy = y + j; if (xx < 0 || yy < 0 || xx >= gw || yy >= gh) continue; const q = (yy * gw + xx) * 4, wt = i || j ? (i && j ? .5 : .8) : 1; for (let c = 0; c < 4; c++) s[c] += oh[q + c] * wt; w += wt; }
    for (let c = 0; c < 4; c++) b[(y * gw + x) * 4 + c] = Math.round(s[c] / w * 255);
  }
  const tex = d => { const t = new THREE.DataTexture(d, gw, gh, THREE.RGBAFormat, THREE.UnsignedByteType); t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; return t; };
  return { shade: tex(a), cover: tex(b), bytes: 2 * n * 4 };
}

const VERT = `attribute float height; varying vec2 vUv; varying float vH; varying vec3 vN; varying vec3 vW;
  void main() { vUv = uv; vH = height; vN = normal; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const FRAG = `uniform vec3 paper, graphite, light; uniform float dpr, gouache, hw, hLo, hHi; uniform vec2 size; uniform vec2 cor[12]; uniform int corN;
  uniform sampler2D fieldA, fieldB, shadeT, coverT; uniform float RF, shadeAmt, castAmt; uniform vec2 fsize, gridN, hdir, ltex;
  uniform vec3 cRough, cFair, cStripe, cCollar, cGreen, cTee, cSand, cWater, cPaved, cCanopy, cBare, cShade, cTurfW;
  varying vec2 vUv; varying float vH; varying vec3 vN; varying vec3 vW; ${NOISE}
  // octaves fade out before they'd alias, so the flyover doesn't shimmer
  float nAA(vec2 p) { return mix(.5, noise(p), 1. - smoothstep(.3, .75, length(fwidth(p)))); }
  float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * nAA(p); p = p * 2.07 + 13.1; a *= .5; } return s / .875; }
  vec4 SA(vec2 m) { return (texture2D(fieldA, m / fsize) * 2. - 1.) * RF; }
  vec4 SB(vec2 m) { return (texture2D(fieldB, m / fsize) * 2. - 1.) * RF; }
  float inside(float d) { float w = max(fwidth(d), 1e-3) * .75; return 1. - smoothstep(-w, w, d); }   // anti-aliased, sharp at any zoom
  float band(float d, float h) { float w = max(fwidth(d), 1e-3); return 1. - smoothstep(h - w, h + w, abs(d)); }
  void over(inout vec4 P, vec3 c, float a) { a = clamp(a, 0., 1.); P.rgb = c * a + P.rgb * (1. - a); P.a = a + P.a * (1. - a); }
  // a watercolour backrun: in some cells of a 34 m grid, pigment pushed out to a dark ragged rim
  // around a paler middle, 4-13 m across
  vec2 bloom(vec2 m) {
    vec2 c = floor(m / 34.), best = vec2(0.);
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 g = c + vec2(i, j); float h = hash(g + 3.7);
      if (h > .38) continue;
      vec2 o = (g + .2 + .6 * vec2(hash(g + 9.1), hash(g + 1.3))) * 34.;
      float r = 4. + 9. * hash(g + 5.5), d = length((m - o) * vec2(1., 1.15)) + (noise(m * .45 + g) - .5) * r * .45;
      best = max(best, vec2(1. - smoothstep(r - .4, r, d), band(d - r + .25, .35)));
    }
    return best;   // x: inside a bloom, y: its rim
  }
  void main() {
    vec2 m = vW.xz + size * .5;   // metres from the crop's north-west corner (x east, y south)
    float dark = gouache;
    vec2 gq = (m / size * (gridN - 1.) + .5) / gridN;
    vec4 sh = texture2D(shadeT, gq);   // shadow, hillshade
    // Land cover (bare, canopy, paving, water) as painted blots, not grid cells: sampled through a
    // domain warp and shaped by an irregular threshold, so each patch has a wandering edge where
    // its pigment pools (rim), instead of the 2.4 m cells' bilinear stair-steps.
    vec2 wv = (vec2(fbm(m * .045 + 3.), fbm(m * .045 + 8.)) - .5) * 9.;
    vec4 cv0 = texture2D(coverT, ((m + wv) / size * (gridN - 1.) + .5) / gridN);
    vec4 cv = smoothstep(.28, .6, cv0 + (fbm(m * .16 + 2.) - .5) * .3), rim = cv * (1. - cv) * 4.;
    // The coloured shapes sit exactly on the ink outlines (2026-12-13: they didn't line up):
    // only a hairline of brush irregularity on outlined features, more on the rest.
    float hair = (nAA(m * .6) - .5) * .25;
    vec4 A = SA(m), B = SB(m), P = vec4(0.);
    float glaze = fbm(m * .011 + 3.), glaze2 = fbm(m * .03 + 11.), turfy = clamp(1. - cv.r - cv.g - cv.b - cv.a, 0., 1.);
    vec2 bl = bloom(m);
    // 1. the ground: loose turf glazes where the imagery is turf; bare ground stays nearly paper
    over(P, cRough, ((dark > .5 ? .52 : .4) + .3 * glaze) * (.62 + .38 * turfy) * (1. - .25 * bl.x));   // the wash bleeds past the imagery's classes, as a brush does
    over(P, cBare, cv.r * (dark > .5 ? .5 : .22) * (.7 + .6 * glaze2));
    over(P, cRough * .78, bl.y * .22 * turfy);
    over(P, cPaved, cv.b * (dark > .5 ? .26 : .3) * (.7 + .6 * glaze2));
    over(P, cPaved * .78, rim.b * .16); over(P, cBare * .8, rim.r * .12);              // pigment pooling at the patches' edges                                                     // paving from the imagery
    float streak = smoothstep(.72, .86, nAA(vec2(m.x * .05, m.y * .5) + 3.));          // water: imagery and OSM
    // The map's water polygons give the crisp edge, but only where the imagery's classes are water
    // too (water.js trims mapped water that is plainly land: tree-lined creeks, dry beds, stale outlines).
    float dw = B.r + hair, wIn = inside(dw) * smoothstep(.08, .35, cv0.a), iw = max(wIn, smoothstep(.35, .7, cv.a));
    over(P, cWater, iw * (dark > .5 ? .62 : .55) * (.8 + .4 * glaze2) * (1. - streak * .45));
    over(P, cWater * .7, wIn * (1. - smoothstep(0., 1.3, -dw)) * .6);
    // 2. fairways: layered glaze, blooms, bare paper, stripes across the line of play, a wet edge
    float df = A.r + hair, iF = inside(df);
    float bare = 1. - .8 * smoothstep(.88, .91, nAA(m * vec2(.38, .62) + 5.));
    over(P, cFair, iF * .5 * (.7 + .6 * glaze2) * bare * (1. - .3 * bl.x));
    float st = dot(m, hdir) / 5., fs = clamp(fwidth(st), .02, 1.), tri = abs(fract(st * .5) - .5) * 2.;
    over(P, cStripe, iF * mix(smoothstep(.5 - fs, .5 + fs, tri), .5, smoothstep(.3, .9, fs)) * (.1 + .05 * nAA(m * .2)));
    over(P, cFair * .55, iF * bl.y * .4);
    over(P, cFair * .62, iF * (1. - smoothstep(0., .55, -df)) * .34);
    float dt = A.b + hair;                                                       // 3. tees
    over(P, cTee, inside(dt) * .52 * (.8 + .4 * glaze2)); over(P, cTee * .62, inside(dt) * (1. - smoothstep(0., .5, -dt)) * .33);
    float dg = A.g + hair;                                                      // 4. greens, with a collar
    over(P, cCollar, (1. - smoothstep(1.4, 2.8, dg)) * .4);   // the collar fades out: no second edge beside the green's outline
    over(P, cGreen, inside(dg) * .6 * (.85 + .3 * glaze2) * (1. - .25 * bl.x)); over(P, cGreen * .55, inside(dg) * bl.y * .35);
    over(P, cGreen * .62, inside(dg) * (1. - smoothstep(0., .5, -dg)) * .38);
    float db = A.a + hair, iB = inside(db);                                      // 5. bunkers: the lip in shade on the sun's side
    over(P, cSand, iB * .6); over(P, cSand * .62, iB * (1. - smoothstep(0., .5, -db)) * .38);
    over(P, cSand * .55, iB * (1. - smoothstep(0., 1.3, abs(SA(m + ltex * 1.6).a + hair))) * .5);
    over(P, cSand * .8, iB * .3 * smoothstep(.35, .75, fbm(m * .5 + 4.)));
    float gr = nAA(m * 2.6) * .6 + nAA(m * 7.3) * .4;                                // granulation, in sand most
    P.rgb = mix(P.rgb, P.rgb * (dark > .5 ? 1.25 : .55), smoothstep(.5, .85, gr) * (.12 + .6 * iB) * P.a);
    over(P, cPaved, (1. - smoothstep(1.1, 1.7, B.g + (nAA(m * .4) - .5) * .4)) * .58);   // 6. paths and cart paths
    over(P, cCanopy, cv.g * (dark > .5 ? .14 : .09));                                 // 7. a faint canopy underpainting
    vec2 dir = vec2(.8, .6), q = vec2(dot(m, dir), dot(m, vec2(-dir.y, dir.x)));
    float bru = nAA(q * vec2(.07, .9)) * nAA(q * vec2(.22, 1.8) + 9.);
    over(P, cRough * .7, smoothstep(.55, .7, bru) * .12 * (1. - iF) * turfy);       // 8. drybrush strokes in the rough
    // (no pencil lines in the paint: the ink outlines, scene.js, are the only edges drawn)
    // --- composite: hillshade and cast shadow, the fade into turf and out to paper ---
    vec3 Prgb = P.a > 0. ? P.rgb / P.a : paper;
    float d = 1e9;
    for (int i = 1; i < 12; i++) { if (i >= corN) break; vec2 a = cor[i - 1], b = cor[i], ab = b - a; float t = clamp(dot(vW.xz - a, ab) / max(dot(ab, ab), 1e-3), 0., 1.); d = min(d, length(vW.xz - a - ab * t)); }
    // The ragged edge where the painting runs out (2026-12-13: "more variety in the fade
    // out pattern, not a single continuous wiggle"): domain-warped noise at three scales, so the
    // edge has broad bays and headlands, mid lobes and a fine ragged rim, never a regular wave.
    vec2 wq = m * .008 + vec2(fbm(m * .004 + 21.), fbm(m * .004 + 37.)) * 2.2;
    float rag = (fbm(wq) - .5) * 95. + (fbm(m * .03 + 5.) - .5) * 34. + (nAA(m * .11 + 9.) - .5) * 10.;
    // where the painting runs out: into the turf wash, then softly out to paper (2026-12-13,
    // option A of three: soft; a medium wet edge and a crisp pooled edge were declined)
    // The paint gives way to the turf wash away from the line of play, with only a third of the
    // edge's raggedness, and never on this hole's own features (2026-12-13: "why is the green
    // not colored in?": the full ±47 m raggedness had turned No. 10's green and bunkers into turf).
    float feat = max(max(iF, inside(dg)), max(max(iB, inside(dt)), wIn));
    float cd = d + rag, toTurf = smoothstep(hw * .45, hw * 1.05, d + rag * .35) * (1. - feat * (1. - smoothstep(hw * .9, hw * 1.5, d))), keepP = 1. - smoothstep(hw * 1.9, hw * 2.5, cd);
    float gridIn = min(min(vUv.x, 1. - vUv.x) * size.x, min(vUv.y, 1. - vUv.y) * size.y) + rag * .45;   // the grid's own edge, as ragged
    float pa = P.a * (1. - toTurf);
    vec3 col = dark > .5 ? paper + (Prgb - paper) * pa * .92 : paper * (1. + (Prgb - 1.) * pa);
    col = mix(col, cShade, min(1., sh.g * shadeAmt + sh.r * castAmt) * (1. - toTurf));
    float tv = (sin(m.x * .021 + m.y * .013) + sin(m.y * .027 - m.x * .009 + 2.1)) * 3. / 255.;
    col = mix(paper, mix(col, cTurfW + tv, toTurf), keepP);
    // --- the live finish: fade at the corridor and the grid's edge, pigment, slope shade, tooth, contours ---
    float alpha = (1. - smoothstep(hw * 1.9, hw * 2.6, d + rag * 1.1)) * smoothstep(6., 60., gridIn);
    if (alpha < .02) discard;   // no depth where the painting has dried out to paper
    col += (hash(gl_FragCoord.xy) - .5) / 255.;   // dither: no 8-bit steps in the smooth washes
    vec2 p = gl_FragCoord.xy / dpr;
    float tooth = noise(p * 1.1) * .5 + noise(p * 2.9) * .3 + noise(p * .23) * .2;
    float pig = clamp(length(col - paper) * 2.2, 0., 1.);
    float grn = nAA(vW.xz * 2.2) * .5 + nAA(vW.xz * 6.5) * .3 + nAA(vW.xz * 17.) * .2;
    col = mix(col, col * (.82 + .36 * grn), pig * .5);
    float lit = clamp(dot(normalize(vN), light), 0., 1.), sl = clamp(.95 - lit * 1.1, 0., 1.) * smoothstep(.35, 1., alpha);
    col = gouache > .5 ? mix(col, col * vec3(.66, .74, .66), sl * .5) : col * mix(vec3(1.), vec3(.84, .92, .85), sl * .75);   // shade toward deeper green, not grey-blue
    col *= gouache > .5 ? (.92 + .1 * tooth) : (.94 + .08 * tooth);
    // depth of colour by elevation, in place of contour lines (2026-12-13): the low ground
    // a deeper, cooler wash, the high ground lighter and warmer, over the hole's own height range
    float el = smoothstep(hLo, hHi, vH), keepDepth = pig * smoothstep(.35, 1., alpha);
    col = mix(col, col * mix(vec3(.84, .9, .88), vec3(1.07, 1.06, .98), el), keepDepth * (gouache > .5 ? .8 : 1.));
    gl_FragColor = vec4(col, alpha);
  }`;

// The ground material. base: the uniforms scene.js already has (paper, graphite, light, gouache,
// cor, corN, hw, size, and the shared res/dpr/focus).
export function groundMaterial(D, theme, maps, heights, base) {
  const P = GPAL[theme], col = h => new THREE.Color(h), c255 = a => new THREE.Color(a[0] / 255, a[1] / 255, a[2] / 255);
  const fields = buildFields(D), tex = mapTextures(D, maps, heights);
  // the height range the colour depth spans: the 5th to 95th percentile of the ground (metres, absolute)
  // the course-renderer's range (taken before it flattened the never-drawn ground); older data: from the heights
  const hs = D.elev ? null : Float32Array.from(heights).sort(), elev = D.elev ? D.elev.slice() : [hs[Math.floor(hs.length * .05)] + (D.zMin || 0), hs[Math.floor(hs.length * .95)] + (D.zMin || 0)];
  if (elev[1] - elev[0] < 1) elev[1] = elev[0] + 1;
  const tn = D.turf || [180, 200, 140], rough = col(P.rough);
  const turfCol = new THREE.Color(rough.r * .7 + tn[0] / 255 * .3, rough.g * .7 + tn[1] / 255 * .3, rough.b * .7 + tn[2] / 255 * .3);
  const L0 = D.line[0], L1 = D.line[D.line.length - 1], hd = new THREE.Vector2((L1[0] - L0[0]) * D.widthM, (L1[1] - L0[1]) * D.heightM).normalize();
  const S = D.sun || [-.55, .7, -.35], lt = new THREE.Vector2(S[0], S[2]).normalize();
  const mat = new THREE.ShaderMaterial({
    transparent: true, vertexShader: VERT, fragmentShader: FRAG,
    uniforms: { ...base, fieldA: { value: fields.A }, fieldB: { value: fields.B }, shadeT: { value: tex.shade }, coverT: { value: tex.cover }, RF: { value: R_FIELD },
      hLo: { value: elev[0] }, hHi: { value: elev[1] }, fsize: { value: fields.size }, gridN: { value: new THREE.Vector2(D.gw, D.gh) }, hdir: { value: hd }, ltex: { value: lt }, shadeAmt: { value: P.shadeAmt }, castAmt: { value: P.castAmt },
      cRough: { value: turfCol }, cFair: { value: col(P.fairway) }, cStripe: { value: col(P.stripe) }, cCollar: { value: col(P.collar) }, cGreen: { value: col(P.green) }, cTee: { value: col(P.tee) },
      cSand: { value: col(P.sand) }, cWater: { value: col(P.water) }, cPaved: { value: col(P.paved) }, cCanopy: { value: col(P.canopy) }, cBare: { value: col(P.bare) },
      cShade: { value: c255(P.shade) }, cTurfW: { value: c255(P.turf) } },
  });
  const textures = [fields.A, fields.B, tex.shade, tex.cover];
  return { mat, textures, gpuBytes: fields.bytes + tex.bytes };
}

// maps.bin: two planes of gw x gh bytes (cast shadow 0-255, land-cover class), gzipped (both are
// mostly long runs, which deflate packs better without row deltas). Encode (course-renderer), decode (page).
export function encodeMaps({ shadow, cls }) {
  const all = new Uint8Array(shadow.length * 2); all.set(shadow, 0); all.set(cls, shadow.length);
  return all;
}
export function decodeMaps(buf, gw, gh) {
  const all = new Uint8Array(buf), n = gw * gh;
  if (all.length < 2 * n) throw new Error('maps.bin is short');
  return { shadow: all.subarray(0, n), cls: all.subarray(n, 2 * n) };
}
