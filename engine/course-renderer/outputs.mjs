// The course-renderer's output files for one hole, output code: from the hole input (prepare.mjs)
// and what the browser half returned (browser.js), the files the page and the link preview read:
// hole.json, terrain.bin, maps.bin, the page stills (AVIF and WebP), the og image and the flyover
// clip, each listed in files.json with a content hash. Part of the code hash (deps.mjs).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { compare as compareStill } from '../lib/still-quality.mjs';
import { encodeMaps } from '../src/ground.js';
import { OG_IMAGE, OG_VIDEO } from '../lib/linkpreview.mjs';
import { mux } from '../lib/mp4.mjs';

export const hash = buf => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8);
const pngData = url => Buffer.from(url.split(',')[1], 'base64');

// Writes one hole's files into `work` and returns files.json's map (name -> name?v=<hash>), plus
// what the caller logs. tmp: a scratch directory for the encoders. log(line): progress lines.
export function writeHole(work, tmp, n, Hd, r, log = () => {}) {
  const files = {};
  const put = (f, buf) => { fs.writeFileSync(path.join(work, f), buf); files[f] = `${f}?v=${hash(buf)}`; };
  // terrain: ground heights in centimetres as Uint16, each row stored as differences from the
  // previous value (wrapping; hole3d.js decodes), which packs about twice as tightly. The
  // canopy's lift is computed in the page from the tree list (ground.js canopyLift).
  const q = Uint16Array.from(Hd.scene.heights, v => Math.round(v * 100)), gwq = Hd.scene.gw;
  for (let k = 0; k < q.length; k += gwq) for (let x = Math.min(gwq, q.length - k) - 1; x > 0; x--) q[k + x] = (q[k + x] - q[k + x - 1]) & 0xffff;
  // gzipped here: the CDN doesn't compress octet-stream, and the browser inflates it (DecompressionStream)
  put('terrain.bin', zlib.gzipSync(Buffer.from(q.buffer), { level: 9 }));
  // the maps the ground is painted with: the sun's cast shadow and the land cover (ground.js)
  put('maps.bin', zlib.gzipSync(Buffer.from(encodeMaps({ shadow: Uint8Array.from(r.maps.shadow), cls: Uint8Array.from(r.maps.cls) })), { level: 9 }));
  for (const theme of ['light', 'dark']) for (const [w, url] of Object.entries(r.stills[theme]).filter(([k]) => /^\d+$/.test(k))) {
    const src = path.join(tmp, `${n}-${theme}-${w}.png`); fs.writeFileSync(src, pngData(url));
    const base = `still-${theme}-${w * 2}`;
    // Encode, then check against the lossless render (lib/still-quality.mjs): no banding (the
    // paint's grain kept) and no jagged steps. Up a quality ladder until it passes, or the render
    // fails (2026-12-13: banding and jaggedness came back from low-quality 4:2:0 encodes).
    const out = ext => path.join(tmp, `${base}.${ext}`), dec = path.join(tmp, `${base}-dec.png`), srcBuf = fs.readFileSync(src);
    const ladder = (ext, steps, enc, decode) => {
      for (const q of steps) {
        enc(q); decode();
        const c = compareStill(srcBuf, fs.readFileSync(dec));
        if (c.ok) return c;
        if (q === steps[steps.length - 1]) throw new Error(`${base}.${ext} fails the still check at q${q}: ${JSON.stringify(c)}`);
      }
    };
    ladder('avif', [80, 86, 92], q => execFileSync('avifenc', ['-q', String(q), '-s', '4', '-y', '444', '-d', '10', '--jobs', '4', src, out('avif')], { stdio: 'ignore' }),
      () => execFileSync('avifdec', ['--depth', '8', out('avif'), dec], { stdio: 'ignore' }));
    // Lossy WebP is always 4:2:0, so it has a floor: a still with fine saturated edges can stay at
    // p995 8.3 even at q100 (seen 2026-12-15). Near-lossless is the last step: about 300 KB at
    // 780 px, only for browsers without AVIF.
    ladder('webp', [92, 95, 98, 'nl60'], q => execFileSync('cwebp', [...(typeof q === 'string' ? ['-near_lossless', q.slice(2)] : ['-q', String(q), '-sharp_yuv']), '-m', '6', src, '-o', out('webp')], { stdio: 'ignore' }),
      () => execFileSync('dwebp', ['-quiet', out('webp'), '-o', dec], { stdio: 'ignore' }));
    for (const ext of ['avif', 'webp']) put(`${base}.${ext}`, fs.readFileSync(path.join(tmp, `${base}.${ext}`)));
  }
  if (r.og) put(OG_IMAGE, pngData(r.og));   // the link preview's image (lib/linkpreview.mjs)
  let clip = null;
  if (r.clip) {   // the link preview's flyover (lib/linkpreview.mjs): 2x speed, light, muted H.264
    try {
      const mp4 = mux({ width: r.clip.w, height: r.clip.h, fps: r.clip.fps, avcC: Buffer.from(r.clip.avcC, 'base64'), samples: r.clip.samples.map(([k, d]) => ({ key: !!k, data: Buffer.from(d, 'base64') })) });
      if (mp4.length > 5e6) throw new Error(`${(mp4.length / 1e6).toFixed(1)} MB is too big for a link preview`);
      put(OG_VIDEO, mp4);
      clip = { w: r.clip.w, h: r.clip.h, frames: r.clip.samples.length, bytes: mp4.length, ms: r.clip.ms };
    } catch (e) { r.clipError = e.message; }
  }
  const { heights, ...scene } = Hd.scene;
  const data = { ...scene, terrainEnc: 'delta+gzip', turf: r.turf, trees: r.treeTotal, species: r.treeCounts, canopy: r.canopy, buildings: r.buildings.map(b => ({ h: b.h, pts: b.pts.map(p => p.map(v => +v.toFixed(5))), col: b.col })), notes: r.notes, aspect: r.views.aspect };
  put('hole.json', Buffer.from(JSON.stringify(data)));
  fs.writeFileSync(path.join(work, 'files.json'), JSON.stringify(files));
  return { files, clip };
}

// Debug stills (GOLF_DEBUG=<dir>): every still the browser half returned, as PNGs, and the notes.
export function writeDebug(dir, n, r) {
  for (const theme of ['light', 'dark']) for (const [w, url] of Object.entries(r.stills[theme])) fs.writeFileSync(path.join(dir, `h${n}-${theme}-${w}.png`), pngData(url));
  fs.writeFileSync(path.join(dir, `h${n}-notes.json`), JSON.stringify(r.notes));
}
