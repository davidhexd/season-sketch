#!/usr/bin/env node
// The stale-page guard (src/fresh.js, 2026-12-14): refetched golf.json is applied only when it is
// the page's own release; otherwise the page reloads once, never in a loop. No browser.
//
//   node engine/test/fresh-check.mjs
//
// The browser half (a built page meeting another release's golf.json) is test/stale-check.mjs.
import { verdict, guard, KEY, WINDOW } from '../src/fresh.js';

let bad = 0;
const check = (what, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${info ? `  (${info})` : ''}`); if (!ok) bad++; };
const A = '2026-12-14T15:43:35-08:00', B = '2026-12-14T23:01:02-08:00', T = 1.8e12;

// ---------- verdict ----------
check('same release: apply', verdict(A, A, null, T) === 'same');
check('same release, after a reload: apply', verdict(A, A, { to: A, at: T - 1000 }, T) === 'same');
check('another release: reload', verdict(A, B, null, T) === 'reload');
check('an older golf.json than the page: reload too', verdict(B, A, null, T) === 'reload');
check('reloaded for it a second ago, still old: no loop', verdict(A, B, { to: B, at: T - 1000 }, T) === 'stale');
check(`reloaded for it ${WINDOW / 1e3 + 1} s ago: reload again`, verdict(A, B, { to: B, at: T - WINDOW - 1000 }, T) === 'reload');
check('reloaded for other data: reload', verdict(A, B, { to: 'x', at: T - 1000 }, T) === 'reload');
check('a clock that went back: reload', verdict(A, B, { to: B, at: T + 5000 }, T) === 'reload');
check('storage unusable: never reload', verdict(A, B, undefined, T) === 'stale');
check('a page without data-release: patch nothing', verdict(undefined, B, null, T) === 'stale');
check('golf.json without "updated": patch nothing', verdict(A, undefined, null, T) === 'stale');

// ---------- guard (side effects) ----------
const mem = (init = {}, { throws = false } = {}) => {
  const m = new Map(Object.entries(init));
  return { m, getItem: k => { if (throws) throw new Error('blocked'); return m.has(k) ? m.get(k) : null; },
    setItem: (k, v) => { if (throws) throw new Error('blocked'); m.set(k, v); }, removeItem: k => m.delete(k) };
};
{
  const s = mem(); let n = 0;
  const v1 = guard(B, { page: A, storage: s, now: T, reload: () => n++ });
  const v2 = guard(B, { page: A, storage: s, now: T + 2000, reload: () => n++ });   // the reload served the old page again
  check('one reload, then none: the second load keeps the page as built', v1 === 'reload' && v2 === 'stale' && n === 1, `${v1}, ${v2}, ${n} reloads`);
  const v3 = guard(B, { page: B, storage: s, now: T + 3000, reload: () => n++ });   // the new page arrived
  check('the new page: apply, and forget the reload', v3 === 'same' && !s.m.has(KEY) && n === 1);
}
{
  let n = 0;
  const v = guard(B, { page: A, storage: mem({}, { throws: true }), now: T, reload: () => n++ });
  check('storage that throws: no reload', v === 'stale' && n === 0);
  const w = guard(B, { page: A, storage: null, now: T, reload: () => n++ });
  check('no storage: no reload', w === 'stale' && n === 0);
}
{
  let n = 0;
  const v = guard(B, { page: A, storage: mem({ [KEY]: '{not json' }), now: T, reload: () => n++ });
  check('a garbled note: overwritten, one reload', v === 'reload' && n === 1);
}
{
  let n = 0;
  const s = { getItem: () => null, setItem: () => {}, removeItem: () => {} };   // accepts writes, keeps nothing
  const v = guard(B, { page: A, storage: s, now: T, reload: () => n++ });
  check('storage that drops writes: no reload', v === 'stale' && n === 0);
}
{
  let n = 0;
  const v = guard(A, { page: A, storage: mem(), now: T, reload: () => n++ });
  check('same release: no reload', v === 'same' && n === 0);
}

console.log(bad ? `fresh-check: ${bad} failed` : 'fresh-check: ok');
process.exit(bad ? 1 : 0);
