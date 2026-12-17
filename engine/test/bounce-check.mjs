#!/usr/bin/env node
// Check the shot physics (src/scene.js): rollout() and bounceRoll() over every lie, club, length
// and apex. The simulation must itself stop on the recorded rest point (within 1 cm, not snapped
// there on the last sample), every sample must be finite, and the distance must never go
// backwards, the ball never speeds up at touchdown, and the landing speed handed to the bounces
// is the drawn flight's (short chips too).   node engine/test/bounce-check.mjs
import { rollout, bounceRoll, ballFlight } from '../src/scene.js';
const lies = ['fairway', 'fringe', 'green', 'tee', 'rough', 'trees', 'bunker', 'hole', 'unknown', 'water', 'ob', 'lost'];
const shots = [['tee', 'Driver'], ['tee', '3 Wood'], ['approach', '4 Hybrid'], ['approach', '5 Iron'], ['approach', '7 Iron'], ['approach', '9 Iron'],
  ['approach', 'Sand Wedge'], ['approach', 'PW'], ['approach', ''], ['chip', ''], ['punch', ''], ['bunker', ''], ['layup', '6 Iron']];
let n = 0, bad = 0;
const fail = (what, ctx) => { if (bad++ < 20) console.log('FAIL', what, JSON.stringify(ctx)); };
for (const lie of lies) for (const [type, club] of shots) for (const len of [0, .5, 3, 15, 40, 80, 120, 180, 250, 300]) for (const apex of [0, 2, 8, 25, 45]) for (const vLand of [0, 4, 12, 25, 45]) {   // vLand 0: no flight speed given (the fallback)
  n++;
  const ctx = { lie, type, club, len, apex, vLand }, roll = rollout({ type, club, lie }, len);
  if (!Number.isFinite(roll) || roll < 0) { fail('rollout', { ...ctx, roll }); continue; }
  if (roll === 0) continue;
  const r = bounceRoll(lie, roll, apex, 48, vLand);
  if (Math.abs(r.total - roll) > .01) fail('stops short or long', { ...ctx, roll, total: r.total });
  const last = r.path[r.path.length - 1];
  if (Math.abs(last[0] - roll) > .01 || Math.abs(last[1]) > .01) fail('last sample', { ...ctx, roll, last });
  if (!r.path.every(([d, y]) => Number.isFinite(d) && Number.isFinite(y)) || !Number.isFinite(r.play)) fail('NaN', ctx);
  if (r.path.some((q, k) => k && q[0] < r.path[k - 1][0] - 1e-6)) fail('goes backwards', ctx);
  // no snap: the step into the rest point is no bigger than the largest step before it
  const steps = r.path.slice(1).map((q, k) => q[0] - r.path[k][0]), lastStep = steps[steps.length - 1];
  if (lastStep > Math.max(...steps.slice(0, -1)) + .01) fail('snaps to the rest point', { ...ctx, lastStep });
  if (r.keep1 != null && r.keep1 > 1 + 1e-9) fail('faster after touchdown than before', { ...ctx, keep1: r.keep1 });   // review: never speeds up at touchdown
}
// The landing speed is the drawn flight's (review: under about 2 m the launch-speed floor flew
// the simulated ball further than the drawn carry, 2-3x too fast at touchdown): every carry,
// short chips included, against the speed of its own last samples.
for (const len of [.3, .5, .8, 1, 1.5, 2, 3, 8, 40, 150, 260]) {
  n++;
  const f = ballFlight(len), N = f.length - 1, drawn = (f[N][0] - f[N - 1][0]) * len / (f.T / N);
  if (!(Math.abs(f.vxLand / drawn - 1) < .05)) fail('landing speed is not the drawn one', { len, vxLand: f.vxLand, drawn });
}
console.log(`${n} cases, ${bad} failures`);
process.exit(bad ? 1 : 0);
