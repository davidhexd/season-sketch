#!/usr/bin/env node
// The water classifier (course-renderer/water.js) on small synthetic crops, in node: water comes from the maps
// and the image's optics, never from height (2026-12-15).
//
//   node engine/test/water-check.mjs
//
// Cases: low-lying coastal turf with the sea beside it (a false-water case seen on a real course), an unmapped
// pond, a mapped lake high in the mountains with a tree-lined arm, dry ground below sea level, a
// narrow wet-looking strip and a dark wet-looking slope (neither is water), a mapped green under a
// mapped water polygon, a multipolygon island. 1 m pixels, a 2.4 m DEM. Exit 1 on any failure.
import { waterMask, fillRings, seaSide } from '../course-renderer/water.js';

const NW = 200, NH = 200;
// spectra: [R, G, B, NIR, red]. Coastal turf is the hard case: NAIP shows mown turf there with an
// NDVI of only ~.1 (the old rule took every NDVI < .25 pixel below 6.4 m as water).
const S = {
  turf: [110, 120, 90, 95, 75], rough: [150, 140, 110, 115, 105], trees: [60, 80, 55, 140, 55],
  water: [50, 75, 90, 28, 38], surf: [190, 200, 200, 165, 170], bare: [170, 150, 120, 100, 96], paved: [120, 120, 125, 70, 110],
};
function crop({ z = () => 0, paint }) {
  const rgb = new Uint8Array(NW * NH * 4), cir = new Uint8Array(NW * NH * 4), play = new Uint8Array(NW * NH);
  for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
    const [R, G, B, nir, red] = S[paint(x, y)], i = y * NW + x;
    rgb.set([R, G, B, 255], i * 4); cir.set([nir, red, G, 255], i * 4);
  }
  const w = Math.round(NW / 2.4), h = Math.round(NH / 2.4), Z = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Z.push(z(x * 2.4, y * 2.4));
  return { nw: NW, nh: NH, rgb, cir, play, dem: { w, h, z: Z, widthM: NW, heightM: NH } };
}
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const disk = (cx, cy, r) => Array.from({ length: 48 }, (_, k) => [cx + r * Math.cos(k / 48 * 2 * Math.PI), cy + r * Math.sin(k / 48 * 2 * Math.PI)]);
const inDisk = (cx, cy, r) => (x, y) => Math.hypot(x + .5 - cx, y + .5 - cy) < r;
const frac = (m, sel) => { let a = 0, n = 0; for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) if (sel(x, y)) { n++; a += m[y * NW + x]; } return n ? a / n : NaN; };
let fails = 0;
const check = (name, v, ok) => { const pass = ok(v); if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}: ${typeof v === 'number' ? (100 * v).toFixed(1) + '%' : v}`); };

// 1. Coastal turf at 2 m: a fairway and rough west of the coastline. The coastline runs south to
// north at x = 150, so its right-hand side, the sea, is the east. A surf band along the shore.
{
  const I = crop({ z: () => 2, paint: (x, y) => x >= 150 ? (x < 156 ? 'surf' : 'water') : x > 20 && x < 120 && y > 30 && y < 170 ? 'turf' : 'rough' });
  fillRings(I.play, NW, NH, [rect(20, 30, 120, 170)]);
  const r = waterMask({ ...I, coast: [[[150, 199.9], [150, 0]]] });
  check('coast: mapped fairway is not water', frac(r.water, (x, y) => x > 20 && x < 120 && y > 30 && y < 170), v => v === 0);
  check('coast: low-NDVI rough beside it is not water', frac(r.water, (x, y) => x < 145 && !(x > 18 && x < 122 && y > 28 && y < 172)), v => v === 0);
  check('coast: the sea is water, surf included', frac(r.water, (x, y) => x >= 152 && y > 3 && y < NH - 3 && x < NW - 3), v => v > .97);
  check('coast: the surf band stays (never trimmed)', frac(r.water, (x, y) => x >= 152 && x < 156 && y > 3 && y < NH - 3), v => v > .97);
}
// 2. An unmapped pond (35 m radius) in turf, flat, at 50 m: found from the imagery.
{
  const I = crop({ z: () => 50, paint: (x, y) => inDisk(100, 100, 35)(x, y) ? 'water' : 'turf' });
  fillRings(I.play, NW, NH, [rect(0, 0, 40, 200)]);
  const r = waterMask(I);
  check('pond: unmapped pond found from the imagery', frac(r.water, inDisk(100, 100, 32)), v => v > .97);
  check('pond: no water outside it', frac(r.water, (x, y) => !inDisk(100, 100, 38)(x, y)), v => v === 0);
}
// 3. A mapped lake at 2,500 m, with a tree-lined arm inside the mapped outline: the lake is water at
// any height, and the arm is trimmed.
{
  const lake = rect(40, 40, 160, 160), arm = (x, y) => x >= 130 && x < 160 && y >= 40 && y < 160;
  const I = crop({ z: () => 2500, paint: (x, y) => x >= 40 && x < 160 && y >= 40 && y < 160 ? (arm(x, y) ? 'trees' : 'water') : 'turf' });
  fillRings(I.play, NW, NH, [rect(0, 0, 30, 200)]);
  const r = waterMask({ ...I, map: [{ rings: [lake] }] });
  check('high lake: the mapped lake is water at 2,500 m', frac(r.water, (x, y) => x >= 45 && x < 125 && y >= 45 && y < 155), v => v > .97);
  check('high lake: the tree-lined part of the outline is trimmed', frac(r.water, (x, y) => x >= 135 && x < 160 && y >= 45 && y < 155), v => v < .03);
}
// 4. Dry ground below sea level (-3 m), flat: bare ground, paving and turf, no mapped water.
{
  const I = crop({ z: () => -3, paint: (x, y) => x < 70 ? 'bare' : x < 120 ? 'paved' : 'turf' });
  const r = waterMask(I);
  check('dry low ground: no water below sea level', frac(r.water, () => true), v => v === 0);
}
// 5. A 3 m wet-looking strip (a shadow or kerb) and a dark wet-looking patch on a 20% slope.
{
  const I = crop({ z: (x) => x > 120 ? (x - 120) * .2 : 0, paint: (x, y) => (x >= 50 && x < 53) || (x >= 140 && y > 40 && y < 160) ? 'water' : 'turf' });
  const r = waterMask(I);
  check('narrow strip: a 3 m wet-looking strip is not water', frac(r.water, (x) => x >= 48 && x < 56), v => v === 0);
  check('slope: a wet-looking patch on a 20% slope is not water', frac(r.water, (x) => x >= 140), v => v === 0);
}
// 6. A mapped green inside a mapped water polygon (a bad outline): the green is never water.
{
  const I = crop({ paint: (x, y) => inDisk(100, 100, 15)(x, y) ? 'turf' : 'water' });
  fillRings(I.play, NW, NH, [disk(100, 100, 15)]);
  const r = waterMask({ ...I, map: [{ rings: [rect(10, 10, 190, 190)] }] });
  check('green in mapped water: the green is not water', frac(r.water, (x, y) => I.play[y * NW + x]), v => v === 0);
  check('green in mapped water: the water around it is', frac(r.water, (x, y) => x > 15 && x < 185 && y > 15 && y < 185 && !inDisk(100, 100, 20)(x, y)), v => v > .97);
}
// 7. A multipolygon's island (inner ring) is cut out; even-odd fill.
{
  const m = new Uint8Array(NW * NH);
  fillRings(m, NW, NH, [rect(20, 20, 180, 180), rect(80, 80, 120, 120)]);
  check('multipolygon: the island is cut out', frac(m, (x, y) => x >= 82 && x < 118 && y >= 82 && y < 118), v => v === 0);
  check('multipolygon: the water around it is filled', frac(m, (x, y) => x >= 22 && x < 78 && y >= 22 && y < 178), v => v === 1);
}
// 8. The coastline's sea side follows the way's direction (OSM: land on the left).
{
  const east = seaSide(NW, NH, [[[100, 199.9], [100, 0]]]), west = seaSide(NW, NH, [[[100, 0], [100, 199.9]]]);
  check('coastline north-bound: the sea is east', frac(east, (x) => x > 102) - frac(east, (x) => x < 98), v => v === 1);
  check('coastline south-bound: the sea is west', frac(west, (x) => x < 98) - frac(west, (x) => x > 102), v => v === 1);
}
if (fails) { console.error(`water-check: ${fails} failure(s)`); process.exit(1); }
console.log('water-check: all passed');
