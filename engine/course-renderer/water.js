// Water in a hole's NAIP crop, classified from what is there (2026-12-15: no absolute
// elevation anywhere; the old rule took every low-NDVI pixel below 6.4 m as water, which washed
// one course's fairways blue). Pure functions over typed arrays, so the course-renderer (headless Chrome,
// landcover.js) and the unit checks (node, test/water-check.mjs) run the same code.
//
// 1. Mapped water is authoritative: OSM water polygons (natural=water|bay, water=*,
//    waterway=riverbank, landuse=reservoir, golf water hazards, multipolygons with their holes),
//    the sea side of the OSM coastline, and USGS NHD lakes, reservoirs, estuaries, sea, rivers and
//    canals (fetch-course.mjs fetchWater).
// 2. Mapped water that the image shows is land is trimmed (bright in near infrared and not wet:
//    tree-lined creeks, dry pond beds, shore reeds, stale outlines). The sea is never trimmed:
//    surf is bright in NIR.
// 3. Water the maps miss is added from the image's own optics: wet (NDWI > .3), dark in NIR
//    against this crop's own turf, on flat ground (DEM slope, the DEM's only use here), off mapped
//    turf, and wider than a few metres (an opening drops shadows, kerbs and road edges).
// 4. A majority filter, small optics-only blobs dropped, and mapped greens, tees and fairways are
//    never water.
export const WATER = {
  ndwi: .3,          // (G - NIR) / (G + NIR) above this is wet
  nirFrac: .55,      // dark in NIR: below this fraction of the reference (turf) NIR ...
  nirCap: 110,       // ... and never above this
  slope: .06,        // flat: DEM slope below this (metres per metre)
  trimNir: 1.4,      // mapped water is land when NIR > trimNir x the NIR cut ...
  trimNdwi: .1,      // ... and NDWI below this
  openM: 3,          // optics-only water narrower than about 2 x openM metres is dropped
  minAreaM2: 150,    // optics-only blobs smaller than this not touching mapped water are dropped
};

// Even-odd scanline fill of one feature's rings (pixel coordinates) into m (sets v).
export function fillRings(m, nw, nh, rings, v = 1) {
  for (let y = 0; y < nh; y++) {
    const xs = [], yc = y + .5;
    for (const R of rings) for (let i = 0, j = R.length - 1; i < R.length; j = i++) {
      const [xi, yi] = R[i], [xj, yj] = R[j];
      if ((yi > yc) !== (yj > yc)) xs.push(xi + (yc - yi) / (yj - yi) * (xj - xi));
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let n = 0; n + 1 < xs.length; n += 2) {
      const x0 = Math.max(0, Math.ceil(xs[n] - .5)), x1 = Math.min(nw - 1, Math.floor(xs[n + 1] - .5));
      for (let x = x0; x <= x1; x++) m[y * nw + x] = v;
    }
  }
}

// An 8-connected pixel line (a 4-connected flood can't cross it).
function line(m, nw, nh, a, b) {
  const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]))) + 1;
  for (let k = 0; k <= n; k++) {
    const x = Math.floor(a[0] + (b[0] - a[0]) * k / n), y = Math.floor(a[1] + (b[1] - a[1]) * k / n);
    if (x >= 0 && y >= 0 && x < nw && y < nh) m[y * nw + x] = 1;
  }
}

// The sea side of the coastline (OSM: land on the left of the way, so the sea is on its right),
// flood-filled from just right of each segment, walled by the coastline and the crop's edges.
// coast: polylines in pixel coordinates (y down).
export function seaSide(nw, nh, coast) {
  const wall = new Uint8Array(nw * nh), sea = new Uint8Array(nw * nh), seeds = [];
  for (const g of coast) for (let k = 1; k < g.length; k++) {
    const a = g[k - 1], b = g[k], d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    line(wall, nw, nh, a, b);
    if (d < 1e-6) continue;
    // right of travel with y down: (dx, dy) turned clockwise on screen is (-dy, dx)
    for (const t of [.25, .5, .75]) seeds.push([a[0] + (b[0] - a[0]) * t - (b[1] - a[1]) / d * 2.5, a[1] + (b[1] - a[1]) * t + (b[0] - a[0]) / d * 2.5]);
  }
  const st = [];
  for (const [sx, sy] of seeds) {
    const x = Math.floor(sx), y = Math.floor(sy);
    if (x < 0 || y < 0 || x >= nw || y >= nh) continue;
    const i0 = y * nw + x; if (wall[i0] || sea[i0]) continue;
    sea[i0] = 1; st.push(i0);
    while (st.length) {
      const i = st.pop(), X = i % nw, Y = (i / nw) | 0;
      if (X > 0 && !wall[i - 1] && !sea[i - 1]) { sea[i - 1] = 1; st.push(i - 1); }
      if (X < nw - 1 && !wall[i + 1] && !sea[i + 1]) { sea[i + 1] = 1; st.push(i + 1); }
      if (Y > 0 && !wall[i - nw] && !sea[i - nw]) { sea[i - nw] = 1; st.push(i - nw); }
      if (Y < nh - 1 && !wall[i + nw] && !sea[i + nw]) { sea[i + nw] = 1; st.push(i + nw); }
    }
  }
  // the coastline itself is the water's edge: count it as sea where the sea touches it
  for (let i = 0; i < nw * nh; i++) if (wall[i] && !sea[i]) {
    const X = i % nw, Y = (i / nw) | 0;
    if ((X > 0 && sea[i - 1]) || (X < nw - 1 && sea[i + 1]) || (Y > 0 && sea[i - nw]) || (Y < nh - 1 && sea[i + nw])) sea[i] = 2;
  }
  for (let i = 0; i < nw * nh; i++) if (sea[i]) sea[i] = 1;
  return sea;
}

// Square erosion or dilation of a 0/1 mask by r pixels (separable: rows, then columns).
function morph(b, nw, nh, r, dilate) {
  const t = new Uint8Array(nw * nh), out = new Uint8Array(nw * nh), want = dilate ? 1 : 0;
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let v = 1 - want;
    for (let i = -r; i <= r && v !== want; i++) { const xx = x + i; v = xx < 0 || xx >= nw ? 0 : b[y * nw + xx] === want ? want : v; }   // off the crop: erodes, never dilates
    t[y * nw + x] = v;
  }
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let v = 1 - want;
    for (let j = -r; j <= r && v !== want; j++) { const yy = y + j; v = yy < 0 || yy >= nh ? 0 : t[yy * nw + x] === want ? want : v; }
    out[y * nw + x] = v;
  }
  return out;
}
export const opening = (b, nw, nh, r) => morph(morph(b, nw, nh, r, false), nw, nh, r, true);

// 5x5 majority on a 0/1 mask, two passes (as the class map's own filter).
function majority(b, nw, nh) {
  for (let pass = 0; pass < 2; pass++) {
    const s = b.slice();
    for (let y = 2; y < nh - 2; y++) for (let x = 2; x < nw - 2; x++) {
      let c = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) c += s[(y + j) * nw + x + i];
      b[y * nw + x] = c > 14 ? 1 : c < 11 ? 0 : s[y * nw + x];
    }
  }
}

// Remove 4-connected blobs of b smaller than min pixels that don't touch keep.
function dropSmall(b, keep, nw, nh, min) {
  const seen = new Uint8Array(nw * nh), st = [], comp = [];
  for (let i0 = 0; i0 < nw * nh; i0++) {
    if (!b[i0] || seen[i0]) continue;
    comp.length = 0; let touch = false; st.push(i0); seen[i0] = 1;
    while (st.length) {
      const i = st.pop(); comp.push(i); if (keep[i]) touch = true;
      const x = i % nw, y = (i / nw) | 0;
      for (const j of [x > 0 ? i - 1 : -1, x < nw - 1 ? i + 1 : -1, y > 0 ? i - nw : -1, y < nh - 1 ? i + nw : -1]) if (j >= 0 && b[j] && !seen[j]) { seen[j] = 1; st.push(j); }
    }
    if (!touch && comp.length < min) for (const i of comp) b[i] = 0;
  }
}

const median = a => { if (!a.length) return null; a.sort((x, y) => x - y); return a[a.length >> 1]; };

// The water mask for one crop.
//   nw, nh      the imagery's size; rgb and cir are RGBA bytes (cir: R = NIR, G = red)
//   play        mapped greens, tees and fairways (1), the same size
//   map         [{ sea, rings }]: mapped water features, rings in pixel coordinates
//   coast       coastline polylines in pixel coordinates
//   dem         { w, h, z, widthM, heightM }: the crop's DEM (only its slope is used)
// Returns { water, mapped, trimmed, optical } masks and the reference NIR and cut, for the checks.
export function waterMask({ nw, nh, rgb, cir, play, map = [], coast = [], dem }, P = WATER) {
  const N = nw * nh, mpp = dem.widthM / nw;
  const mapped = new Uint8Array(N), seaM = seaSide(nw, nh, coast), f = new Uint8Array(N);
  for (const ft of map) {
    f.fill(0); fillRings(f, nw, nh, ft.rings);
    for (let i = 0; i < N; i++) if (f[i]) { mapped[i] = 1; if (ft.sea) seaM[i] = 1; }
  }
  for (let i = 0; i < N; i++) if (seaM[i]) mapped[i] = 1;
  // The reference NIR: mapped turf's median; with too little mapped turf, the crop's vegetation.
  const nirs = []; for (let i = 0; i < N; i++) if (play[i]) nirs.push(cir[i * 4]);
  let ref = nirs.length >= 200 ? median(nirs) : null;
  if (ref == null) { const v = []; for (let i = 0; i < N; i++) { const n = cir[i * 4], r = cir[i * 4 + 1]; if ((n - r) / (n + r + 1) > .2) v.push(n); } ref = v.length >= 200 ? median(v) : 200; }
  const nirCut = Math.min(P.nirCap, P.nirFrac * ref);
  // DEM slope, per DEM cell
  const { w, h, z } = dem, cw = dem.widthM / Math.max(1, w - 1), ch = dem.heightM / Math.max(1, h - 1);
  const Z = (x, y) => z[Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))];
  const slope = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) slope[y * w + x] = Math.hypot((Z(x + 1, y) - Z(x - 1, y)) / (2 * cw), (Z(x, y + 1) - Z(x, y - 1)) / (2 * ch));
  const keep = new Uint8Array(N), trimmed = new Uint8Array(N), optical = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const nir = cir[i * 4], G = rgb[i * 4 + 1], ndwi = (G - nir) / (G + nir + 1);
    if (mapped[i]) {
      if (!seaM[i] && nir > P.trimNir * nirCut && ndwi < P.trimNdwi) trimmed[i] = 1; else keep[i] = 1;
    } else if (!play[i] && nir < nirCut && ndwi > P.ndwi) {
      const zx = Math.round((i % nw) / nw * (w - 1)), zy = Math.round(((i / nw) | 0) / nh * (h - 1));
      if (slope[zy * w + zx] < P.slope) optical[i] = 1;
    }
  }
  const opt = opening(optical, nw, nh, Math.max(1, Math.round(P.openM / mpp)));
  const water = new Uint8Array(N); for (let i = 0; i < N; i++) water[i] = keep[i] | opt[i];
  majority(water, nw, nh);
  dropSmall(water, keep, nw, nh, P.minAreaM2 / (mpp * mpp));
  for (let i = 0; i < N; i++) if (play[i]) water[i] = 0;   // mapped greens, tees and fairways are never water
  return { water, mapped, trimmed, optical: opt, sea: seaM, ref, nirCut };
}

// The hole's map water (prepare.mjs Hd.water, uv coordinates) in pixel coordinates.
export function waterInPixels(W, nw, nh) {
  const px = ([u, v]) => [u * nw, v * nh];
  return { map: (W?.map || []).map(ft => ({ sea: !!ft.sea, rings: ft.rings.map(r => r.map(px)) })), coast: (W?.coast || []).map(g => g.map(px)) };
}
