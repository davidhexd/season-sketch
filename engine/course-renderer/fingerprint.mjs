// Fingerprints of a rendered hole's files, kept in the round's manifest (render.mjs, render-past.mjs)
// so the page build can name a past round's h/ files without reading them (build-page.mjs): a host
// then needn't restore past rounds' render files before a build. Orchestration, not output code:
// the manifest's fp and page entries describe files after they are written and change no render.
//
// A manifest hole entry gains:
//   fp:   { <file>: { h: <the h/ name's hash>, size: <bytes> } } for every file in its files.json
//   page: what the page build reads from the files: { notes: [...], ex } from hole.json (the
//         callouts, drawn over a past round's sketch, and the vertical factor in the footer), and
//         clip: { width, height } from the flyover mp4.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { OG_VIDEO, mp4Size } from '../lib/linkpreview.mjs';

// The content hash in a past round's h/ file names (h/<hName>.<ext>).
export const hName = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);

// fp and page for one manifest hole entry ({ dir, files }) under the holes directory.
export function fingerprint(holes, entry) {
  const dir = path.join(holes, entry.dir), fp = {}, page = {};
  for (const name of Object.keys(entry.files || {}).sort()) {
    const buf = fs.readFileSync(path.join(dir, name));
    fp[name] = { h: hName(buf), size: buf.length };
    if (name === 'hole.json') { const d = JSON.parse(buf); page.notes = d.notes || []; if (d.ex) page.ex = d.ex; }
    if (name === OG_VIDEO) page.clip = mp4Size(buf);
  }
  return { fp, page };
}

// Fills in fp and page for every hole entry of a manifest that lacks them and whose files are
// all there. Returns how many entries it filled; never throws (an entry it can't read stays as it
// was, and the page build reads its files).
export function addFingerprints(holes, manifest) {
  let n = 0;
  for (const entry of Object.values(manifest?.holes || {})) {
    if (entry.fp && entry.page && (!entry.files?.['hole.json'] || Array.isArray(entry.page.notes)) && Object.keys(entry.files || {}).every(f => entry.fp[f])) continue;
    try { Object.assign(entry, fingerprint(holes, entry)); n++; } catch {}
  }
  return n;
}
