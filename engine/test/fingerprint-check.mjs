#!/usr/bin/env node
// Past rounds' h/ names from the manifests' fingerprints (course-renderer/fingerprint.mjs) give the
// same page as reading the files: on a copy of a rendered holes directory, build-page.mjs runs
//   A. with the fingerprints taken out of every manifest (the files are read, as before them),
//   B. with fingerprints (render-past.mjs --budget 0 adds them) and the files there,
//   C. with fingerprints and every past round's files deleted (a host that keeps h/ itself),
// and A, B and C must match byte for byte, except that C leaves out the h/ files, which are then
// exactly the ones h.json lists. D: a present file that no longer matches its fingerprint (one
// byte changed) is named from its content, with a warning, never written under the stale name.
// No Chrome: the holes directory must already be rendered.
//
//   node engine/test/fingerprint-check.mjs --in <golf.json> --holes <rendered holes dir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as G from '../lib/golfdata.mjs';
import { hName as hName } from '../course-renderer/fingerprint.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
if (!arg('--in') || !arg('--holes')) { console.error('usage: fingerprint-check.mjs --in <golf.json> --holes <rendered holes dir>'); process.exit(2); }
const IN = path.resolve(arg('--in')), g = G.load(IN), featured = G.featuredRound(g);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'golf-fp-'));
let failed = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); if (!ok) failed++; };
const node = (args, env = {}) => spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, ...env } });
const manifests = d => fs.readdirSync(d).filter(f => /^manifest-.*\.json$/.test(f));
const page = (holes, out) => { const r = node([path.join(G.HERE, 'build-page.mjs'), '--in', IN, '--out', out, '--holes', holes]); if (r.status) console.error(r.stderr); return r; };
const files = d => { const out = []; const walk = (p, rel) => { for (const f of fs.readdirSync(p)) { const q = path.join(p, f); if (fs.statSync(q).isDirectory()) walk(q, `${rel}${f}/`); else out.push(`${rel}${f}`); } }; walk(d, ''); return out.sort(); };
const same = (a, b, skip = () => false) => { const fa = files(a).filter(f => !skip(f)), fb = files(b).filter(f => !skip(f)); return fa.join() === fb.join() && fa.every(f => fs.readFileSync(path.join(a, f)).equals(fs.readFileSync(path.join(b, f)))); };

// A: no fingerprints
const hA = path.join(tmp, 'holes-a'); fs.cpSync(path.resolve(arg('--holes')), hA, { recursive: true });
for (const f of manifests(hA)) { const p = path.join(hA, f), m = JSON.parse(fs.readFileSync(p, 'utf8')); for (const h of Object.values(m.holes || {})) { delete h.fp; delete h.page; } fs.writeFileSync(p, JSON.stringify(m, null, 1) + '\n'); }
check('A: page without fingerprints', page(hA, path.join(tmp, 'page-a')).status === 0);
// B: fingerprints, files there
const hB = path.join(tmp, 'holes-b'); fs.cpSync(hA, hB, { recursive: true });
const rp = node([path.join(G.HERE, 'course-renderer/render-past.mjs'), '--in', IN, '--out', hB, '--budget', '0']);
const nfp = +(/, (\d+) fingerprinted/.exec(rp.stdout)?.[1] || 0);
check('render-past --budget 0 fingerprints the rendered past rounds and renders none', rp.status === 0 && nfp > 0 && /past rounds: 0 rendered/.test(rp.stdout), rp.stdout.split('\n')[0]);
check('B: page with fingerprints', page(hB, path.join(tmp, 'page-b')).status === 0);
check('B == A, byte for byte', same(path.join(tmp, 'page-a'), path.join(tmp, 'page-b')));
// C: fingerprints, past rounds' files gone
const hC = path.join(tmp, 'holes-c'); fs.cpSync(hB, hC, { recursive: true });
let gone = 0;
for (const f of manifests(hC)) { const m = JSON.parse(fs.readFileSync(path.join(hC, f), 'utf8')); if (m.round === featured.id) continue; for (const h of Object.values(m.holes || {})) { fs.rmSync(path.join(hC, h.dir), { recursive: true, force: true }); gone++; } }
const rC = page(hC, path.join(tmp, 'page-c'));
check(`C: page with ${gone} past hole folders deleted`, rC.status === 0 && gone > 0, (/(\d+) past rounds' h\/ files named/.exec(rC.stdout) || [])[0]);
const listed = JSON.parse(fs.readFileSync(path.join(tmp, 'page-a', 'h.json'), 'utf8'));
const missing = files(path.join(tmp, 'page-a')).filter(f => f.startsWith('h/') && !fs.existsSync(path.join(tmp, 'page-c', f))).map(f => f.slice(2));
check('C == A apart from h/ files', same(path.join(tmp, 'page-a'), path.join(tmp, 'page-c'), f => f.startsWith('h/')));
check('C: the h/ files it leaves out are in h.json', missing.length > 0 && missing.every(f => listed.includes(f)), `${missing.length} left out`);
// D: one byte of a past round's terrain.bin changed after its fingerprint was taken
const hD = path.join(tmp, 'holes-d'); fs.cpSync(hB, hD, { recursive: true });
// (a past round's file the page uses: terrain.bin when there is one, else a card's og image)
let victim = null;
for (const want of ['terrain.bin', 'og-light-1200x630.jpg']) for (const f of manifests(hD)) {
  if (victim) break;
  const m = JSON.parse(fs.readFileSync(path.join(hD, f), 'utf8')); if (m.round === featured.id) continue;
  const h = Object.values(m.holes || {}).find(x => x.fp?.[want] && listed.includes(x.fp[want].h + path.extname(want)));
  if (h) victim = path.join(hD, h.dir, want);
}
if (victim) {
  const buf = fs.readFileSync(victim); buf[buf.length - 1] ^= 1; fs.writeFileSync(victim, buf);
  const rD = page(hD, path.join(tmp, 'page-d')), hDir = path.join(tmp, 'page-d', 'h');
  check('D: a file that no longer matches its fingerprint is warned about', rD.status === 0 && /doesn't match its manifest fingerprint/.test(rD.stderr), rD.stderr.split('\n').find(l => /fingerprint/.test(l)) || '');
  const bad = fs.readdirSync(hDir).filter(f => hName(fs.readFileSync(path.join(hDir, f))) + path.extname(f) !== f);
  check('D: every h/ file is named for its content', bad.length === 0, bad.join(', '));
  check('D: the edited file is in h/ under its own content hash', fs.readdirSync(hDir).includes(hName(buf) + path.extname(victim)), path.basename(victim));
} else check('D: a past round with a fingerprinted file the page uses, to edit', false);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
