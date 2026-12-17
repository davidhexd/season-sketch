// Still quality (2026-12-13: banding and jagged steps in the course stills, twice):
// compare an encoded still with the lossless render it came from. Two failures:
//   banding  the encoder flattened the paint's fine grain into flat steps: the local texture
//            (3x3 standard deviation) kept in smooth areas falls well below the source's
//   jaggies  strokes and edges came out blocky: large per-pixel errors (the 99.5th percentile)
// Exported for the course-renderer (which re-encodes at higher quality until it passes); run directly to
// check a pair:  node scripts/golf/lib/still-quality.mjs <source.png> <encoded.png>
import fs from 'node:fs';
import { PNG } from 'pngjs';

// Calibrated on No. 3 at 780 px (2026-12-14): the AVIF q58 4:2:0 still flagged in review keeps 55%
// of the grain and fails; AVIF q80 4:4:4 10-bit keeps 78% and passes.
export const LIMITS = { texture: .75, p995: 8, mean: 1.5 };
export function compare(srcBuf, encBuf) {
  const A = PNG.sync.read(srcBuf), B = PNG.sync.read(encBuf);
  if (A.width !== B.width || A.height !== B.height) throw new Error(`size ${A.width}x${A.height} vs ${B.width}x${B.height}`);
  const w = A.width, h = A.height, lum = (d, i) => .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
  const errs = new Float32Array(w * h); let sum = 0;
  for (let i = 0, p = 0; p < w * h; p++, i += 4) { const e = (Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2])) / 3; errs[p] = e; sum += e; }
  const sorted = Float32Array.from(errs).sort(), p995 = sorted[Math.floor(sorted.length * .995)];
  // texture kept in smooth areas (where the source's local spread is grain, not an edge)
  let sa = 0, sb = 0;
  for (let y = 1; y < h - 1; y += 2) for (let x = 1; x < w - 1; x += 2) {
    let ma = 0, mb = 0, qa = 0, qb = 0;
    for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const i = ((y + j) * w + x + k) * 4, a = lum(A.data, i), b = lum(B.data, i); ma += a; mb += b; qa += a * a; qb += b * b; }
    const va = qa / 9 - (ma / 9) ** 2, vb = qb / 9 - (mb / 9) ** 2;
    if (va > .3 && va < 40) { sa += Math.sqrt(va); sb += Math.sqrt(Math.max(0, vb)); }
  }
  const r = { mean: +(sum / (w * h)).toFixed(2), p995: +p995.toFixed(1), texture: +(sb / (sa || 1)).toFixed(3) };
  r.ok = r.mean <= LIMITS.mean && r.p995 <= LIMITS.p995 && r.texture >= LIMITS.texture;
  return r;
}
if (process.argv[1] && process.argv[1].endsWith('still-quality.mjs')) {
  const [a, b] = process.argv.slice(2), r = compare(fs.readFileSync(a), fs.readFileSync(b));
  console.log(JSON.stringify(r)); process.exit(r.ok ? 0 : 1);
}
