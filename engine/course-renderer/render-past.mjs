#!/usr/bin/env node
// Render past rounds' best and worst holes for the round picker, newest first, within a time
// budget: the scene, heights and maps only (render.mjs --past), no page stills; plus each round's
// link preview (its preview hole's og image and clip, or its card). A round already rendered from
// the same declared inputs and output code (key.mjs roundKey, its manifest's src) is skipped
// without starting anything. New courses fetch their map data on the way (fetch-course.mjs,
// cached), so the first pass over every round takes a few nights; each night picks up where it
// stopped.
//
//   node engine/course-renderer/render-past.mjs --in <golf.json> --out <holes dir> [--budget <s>] [--plan]
//
// --plan: render nothing, write nothing; list the past rounds that would render and why.
// Never fatal: a round that fails is retried next time; the page shows its sketch meanwhile.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as G from '../lib/golfdata.mjs';
import { codeHash, roundKey, pastState, upgradeManifest, readManifest, writeManifest, clearHashes } from './key.mjs';
import { addFingerprints } from './fingerprint.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const IN = arg('--in'), OUT = path.resolve(arg('--out') || path.join(G.CACHE, 'holes'));
const PLAN = process.argv.includes('--plan');
const budget = +(arg('--budget') || process.env.GOLF_PAST_RENDER_BUDGET || process.env.GOLF_PAST_BAKE_BUDGET || 420);
const t0 = Date.now(), left = () => budget - (Date.now() - t0) / 1000;
const g = G.load(IN), featured = G.featuredRound(g), code = codeHash();
// Done: rendered from the same inputs and code, or failed PAST_TRIES times with them (render.mjs;
// a new codeHash or a changed round tries again). A manifest under the old bake key that is still
// valid (key.mjs legacy) counts as done and gets the new key. A done round's manifest without file
// fingerprints (fingerprint.mjs; manifests from before them) gets them when its files are here.
let carried = 0, fingerprinted = 0;
const done = r => {
  const m = readManifest(OUT, r.id), key = roundKey(g, r, code), st = pastState(m, g, r, code, key);
  if (st !== null && !PLAN) {
    const out = st === 'legacy' ? upgradeManifest(m, key) : m, n = addFingerprints(OUT, out);
    if (st === 'legacy' || n) writeManifest(OUT, out);
    fingerprinted += n ? 1 : 0;
  }
  if (st === 'legacy') carried++;
  return st !== null;
};
// Every round but the featured one: a round without shots still gets its link preview's card
// (render.mjs --past), so a shared ?round= link shows that round (2026-12-14).
const todo = g.rounds.filter(r => r !== featured && !done(r)).reverse();
let rendered = 0, failed = 0, skipped = g.rounds.length - 1 - todo.length;
if (PLAN) {
  console.log(`code ${code}; past rounds: ${g.rounds.length - (featured ? 1 : 0)}; already done ${skipped}${carried ? ` (${carried} under the bake key, carried over)` : ''}; to render ${todo.length}`);
  for (const r of todo) console.log(`  ${r.id}: ${readManifest(OUT, r.id) ? 'inputs or code changed' : 'never rendered'}`);
  console.log(`to re-render: ${todo.length} of ${g.rounds.length - (featured ? 1 : 0)}`);
  process.exit(0);
}
for (const r of todo) {
  const s = Math.floor(left());
  if (s < 45) break;   // not enough for a round with a new course: next time
  const res = spawnSync(process.execPath, [path.join(G.HERE, 'course-renderer/render.mjs'), '--in', path.resolve(IN), '--out', OUT, '--round', r.id, '--past'],
    { env: { ...process.env, GOLF_RENDER_DEADLINE: String(s) }, encoding: 'utf8', timeout: (s + 30) * 1000 });
  const out = `${res.stdout || ''}${res.stderr || ''}`.trim();
  if (out) console.log(out.split('\n').map(l => `  ${r.id}: ${l}`).join('\n'));
  if (res.status === 0) rendered++; else { failed++; console.error(`past round ${r.id}: render failed (exit ${res.status ?? res.signal}); retried next time`); }
}
const waiting = todo.length - rendered - failed;
console.log(`past rounds: ${rendered} rendered, ${failed} failed, ${skipped} already done${carried ? ` (${carried} carried over from the bake key)` : ''}${fingerprinted ? `, ${fingerprinted} fingerprinted` : ''}${waiting ? `, ${waiting} waiting for next time` : ''} (${Math.round((Date.now() - t0) / 1000)} s)`);
// Rounds still to render after this pass: the ones left waiting, plus failed ones with tries left
// (PAST_TRIES). A host can build again on the next run while it's above 0, so the backfill carries
// on without new data (2026-12-14); 0 lets the next run be "unchanged" again.
carried = 0; fingerprinted = 0; clearHashes();   // the renders above may have fetched course files
console.log(`past rounds pending: ${g.rounds.filter(r => r !== featured && !done(r)).length}`);
