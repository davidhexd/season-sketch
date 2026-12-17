#!/usr/bin/env node
// render-past.mjs's "past rounds pending: N" line (a host builds again while N > 0, 2026-12-14):
// it counts the past rounds not done after the pass, where done means rendered from the same
// inputs and code, or failed PAST_TRIES (3) times with them; a manifest under the old bake key
// counts as done while the code is the migrated code, and is rewritten with the new key.
// Synthetic manifests, no render (budget 0).
//
//   node engine/test/past-pending-check.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as G from '../lib/golfdata.mjs';
import { roundKey, legacyRoundKey, legacyActive, codeHash } from '../course-renderer/key.mjs';

let failed = false;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); failed ||= !ok; };

const IN = path.join(G.HERE, 'fixture/golf.json');
const g = G.load(IN), featured = G.featuredRound(g), code = codeHash();
const key = (r, c = code) => roundKey(g, r, c);
const past = g.rounds.filter(r => r !== featured);
if (past.length < 4) { console.error(`the fixture needs 4 past rounds, has ${past.length}`); process.exit(2); }
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'golf-pending-'));
const man = (r, m) => fs.writeFileSync(path.join(OUT, `manifest-${r.id}.json`), JSON.stringify({ round: r.id, holes: {}, ...m }));

const run = () => {
  const res = spawnSync(process.execPath, [path.join(G.HERE, 'course-renderer/render-past.mjs'), '--in', IN, '--out', OUT, '--budget', '0'], { encoding: 'utf8' });
  const m = /^past rounds pending: (\d+)$/m.exec(res.stdout);
  return { status: res.status, pending: m ? +m[1] : null, out: res.stdout.trim() };
};

// Nothing rendered: every past round is pending.
let r = run();
check('nothing rendered: all past rounds pending', r.status === 0 && r.pending === past.length, r.out);

const [a, b, c, d] = past;
man(a, { past: true, src: key(a) });                                    // rendered
man(b, { past: true, tried: key(b), tries: 3 });                        // failed 3 times: given up
man(c, { past: true, tried: key(c), tries: 2 });                        // failed twice: tries left
man(d, { past: true, src: key(d, 'oldcode00000') });                    // rendered with older code
r = run();
check('rendered and given-up rounds are not pending; tries left and old code are', r.pending === past.length - 2, r.out);

for (const x of past) man(x, { past: true, src: key(x) });
r = run();
check('all rendered: pending 0', r.pending === 0, r.out);

// The old bake key: done while the code is the migrated code (and rewritten), else pending.
for (const x of past) man(x, { past: true, src: legacyRoundKey(g, x) });
r = run();
const upgraded = past.every(x => JSON.parse(fs.readFileSync(path.join(OUT, `manifest-${x.id}.json`), 'utf8')).src === key(x));
if (legacyActive(code)) check('bake-key manifests count as done and get the new key', r.pending === 0 && upgraded && /carried over from the bake key/.test(r.out), r.out);
else check('bake-key manifests are pending once the output code has changed', r.pending === past.length && !upgraded, r.out);

fs.rmSync(OUT, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
