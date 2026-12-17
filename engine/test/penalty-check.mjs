#!/usr/bin/env node
// Check the generated penalty tee shots against the drop rule (lib/penaltycheck.mjs: the crossing
// is never further from the hole than the drop, the drop is in bounds and near it, and the drawn
// flight last leaves play there). Every hole of every round with shots, in each file; with --fuzz,
// also every logged penalty's drop moved -40..40 m in 10 m steps under two seeds (deterministic).
// Exit 1 on a failure.
//   GOLF_CACHE=<cache> node engine/test/penalty-check.mjs [--fuzz] [--quiet] [<golf.json> ...]
// With no files: the fixture and the penalty fixture (test/penalties.json), fuzzed.
import path from 'node:path';
import { HERE, load } from '../lib/golfdata.mjs';
import { checkPenalties, fuzzRounds } from '../lib/penaltycheck.mjs';

const args = process.argv.slice(2), files = args.filter(a => !a.startsWith('--')), quiet = args.includes('--quiet');
const fuzz = args.includes('--fuzz') || !files.length;
if (!files.length) files.push(path.join(HERE, 'fixture/golf.json'), path.join(HERE, 'test/penalties.json'));
let n = 0, bad = 0;
for (const file of files) {
  const g = load(file), runs = [['', checkPenalties(g)]];
  if (fuzz) { const f = fuzzRounds(g); runs.push([' fuzz', checkPenalties(g, f.rounds, f.only)]); }
  for (const [tag, res] of runs) {
    for (const x of res) { n++; if (!x.ok) bad++; if (!x.ok) console.log('FAIL', path.basename(file) + tag, x.where, x.why); else if (!quiet) console.log('ok  ', path.basename(file) + tag, x.where, x.note); }
    console.log(`${path.basename(file)}${tag}: ${res.length} penalised tee shots with a lateral drop, ${res.filter(x => !x.ok).length} failures`);
  }
}
console.log(`${n} checked, ${bad} failures`);
process.exit(bad ? 1 : 0);
