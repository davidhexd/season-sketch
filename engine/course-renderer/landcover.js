// Course-renderer only (headless Chrome, browser.js): read one hole's NAIP imagery (public domain,
// 4 bands) into land-cover classes and tree positions. Nothing is painted here any more: the
// page paints the ground itself (ground.js) from the classes, which ship as a few KB in maps.bin.
import { waterMask, waterInPixels } from './water.js';
const rng = s => () => (s = (s * 16807) % 2147483647) / 2147483647;
const loadImage = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

// NAIP classes: 1 water, 2 canopy, 3 paved, 4 turf, 0 anything else (bare ground, dry rough)
export async function classify(Hd, seed) {
  const rnd = rng(seed);
  const [rgbI, cirI] = await Promise.all([loadImage(Hd.naip + '-rgb.png'), loadImage(Hd.naip + '-cir.png')]);
  const nw = rgbI.width, nh = rgbI.height;
  const read = img => { const c = document.createElement('canvas'); c.width = nw; c.height = nh; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0); return x.getImageData(0, 0, nw, nh).data; };
  const rgb = read(rgbI), cir = read(cirI);
  const lumAt = i => .3 * rgb[i * 4] + .59 * rgb[i * 4 + 1] + .11 * rgb[i * 4 + 2];
  // Mown turf: every OSM green, tee and fairway in the crop (not only this hole's).
  const play = (() => {
    const c = document.createElement('canvas'); c.width = nw; c.height = nh;
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff';
    for (const o of Hd.polys || []) {
      if (!['green', 'tee', 'fairway'].includes(o.kind) || o.pts.length < 3) continue;
      x.beginPath(); o.pts.forEach(([u, v], k) => x[k ? 'lineTo' : 'moveTo'](u * nw, v * nh)); x.closePath(); x.fill();
    }
    const d = x.getImageData(0, 0, nw, nh).data, m = new Uint8Array(nw * nh);
    for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3] > 127;
    return m;
  })();
  // Canopy is darker than this crop's own mown turf (2026-12-15: one course drew trees over
  // its greens and rough). A fixed cutoff of 92 was tuned on Harding Park, whose turf is ~115
  // bright in NAIP; that course's is ~95, the desert resorts' ~90, so their turf read as canopy.
  // The cutoff is 0.8x the turf's median brightness, never above 92 (only ever less canopy);
  // 92 when the crop has too little mapped turf to measure.
  const hist = new Uint32Array(256); let playN = 0;
  for (let i = 0; i < nw * nh; i++) if (play[i]) { hist[Math.min(255, Math.round(lumAt(i)))]++; playN++; }
  let darkCut = 92;
  if (playN >= 200) { let acc = 0, med = 0; while (med < 255 && (acc += hist[med]) < playN / 2) med++; darkCut = Math.min(92, .8 * med); }
  // Water from the maps and the image's optics, never from height (water.js).
  const { water } = waterMask({ nw, nh, rgb, cir, play, ...waterInPixels(Hd.water, nw, nh), dem: { w: Hd.w, h: Hd.h, z: Hd.z, widthM: Hd.widthM, heightM: Hd.heightM } });
  const cls = new Uint8Array(nw * nh), turfSum = [0, 0, 0]; let turfN = 0;
  for (let i = 0; i < nw * nh; i++) {
    const R = rgb[i * 4], G = rgb[i * 4 + 1], B = rgb[i * 4 + 2], nir = cir[i * 4], red = cir[i * 4 + 1];
    const ndvi = (nir - red) / (nir + red + 1), lum = lumAt(i), sat = Math.max(R, G, B) - Math.min(R, G, B);
    let c = 0;
    if (water[i]) c = 1;
    else if (ndvi > .22 && lum < darkCut && !play[i]) c = 2;   // no canopy on greens, tees or fairways (OSM trees still stand)
    else if (ndvi < .12 && sat < 40 && lum >= 95) c = 3;
    else if (ndvi > .12) { c = 4; turfSum[0] += R; turfSum[1] += G; turfSum[2] += B; turfN++; }
    cls[i] = c;
  }
  // majority filter (5x5, two passes): classes become shapes rather than speckle. Water is already
  // filtered (water.js) and stays exactly as classified: it neither spreads nor is eaten.
  for (let pass = 0; pass < 2; pass++) {
    const src = cls.slice(), cnt = new Uint8Array(5);
    for (let y = 2; y < nh - 2; y++) for (let x = 2; x < nw - 2; x++) {
      if (water[y * nw + x]) continue;
      cnt.fill(0);
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) cnt[src[(y + dy) * nw + x + dx]]++;
      let best = src[y * nw + x], bn = cnt[best];
      for (let k = 0; k < 5; k++) if (k !== 1 && cnt[k] > bn + 2) { best = k; bn = cnt[k]; }
      cls[y * nw + x] = best;
    }
  }
  const turf = turfN ? turfSum.map(v => Math.round(v / turfN)) : [180, 200, 140];
  // Trees: OSM tree points, then canopy clusters from NAIP; real positions, estimated sizes.
  const trees = [], mpp = Hd.widthM / nw, cell = Math.max(2, Math.round(11 / mpp));
  for (const [u, v] of Hd.trees) trees.push({ u, v, r: 4 + rnd() * 1.5 });
  for (let cy = 0; cy < nh - cell; cy += cell) for (let cx = 0; cx < nw - cell; cx += cell) {
    let n = 0, sx = 0, sy = 0;
    for (let y = cy; y < cy + cell; y++) for (let x = cx; x < cx + cell; x++) if (cls[y * nw + x] === 2) { n++; sx += x; sy += y; }
    const f = n / (cell * cell);
    if (f > .55) {
      const u = sx / n / nw, v = sy / n / nh;
      if (!trees.some(t => Math.hypot((t.u - u) * Hd.widthM, (t.v - v) * Hd.heightM) < 5)) trees.push({ u, v, r: 2.6 + 4.2 * f });
    }
  }
  for (const t of trees) t.h = Math.min(24, Math.max(6, t.r * 2.7));   // estimate; production: 3DEP lidar canopy height
  return { cls, nw, nh, rgb, trees, turf };
}

// The land cover on the height grid (gw x gh) for ground.js: 0 turf, 1 bare, 2 canopy,
// 3 paving, 4 water; each cell the majority of the imagery pixels it covers.
export function coverGrid(L, gw, gh) {
  const map = [1, 4, 2, 3, 0], out = new Uint8Array(gw * gh), cnt = new Uint32Array(5);   // NAIP class -> ground class
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    cnt.fill(0);
    const x0 = Math.floor((x - .5) / (gw - 1) * L.nw), x1 = Math.ceil((x + .5) / (gw - 1) * L.nw), y0 = Math.floor((y - .5) / (gh - 1) * L.nh), y1 = Math.ceil((y + .5) / (gh - 1) * L.nh);
    for (let yy = Math.max(0, y0); yy < Math.min(L.nh, y1); yy++) for (let xx = Math.max(0, x0); xx < Math.min(L.nw, x1); xx++) cnt[L.cls[yy * L.nw + xx]]++;
    let best = 4; for (let k = 0; k < 5; k++) if (cnt[k] > cnt[best]) best = k;
    out[y * gw + x] = map[best];
  }
  return out;
}
