#!/usr/bin/env node
// The live clock's ticks (pencil.js), in headless Chrome: each tick erases only what it should,
// and ends exactly as a fresh drawing of the new value, flush left (review, 2026-12-14: a check on
// the digits' x erased and rewrote the whole line every minute).
//
//   node engine/test/counter-check.mjs
//
// Each case plays one tick deterministically (prepare, then render to the end) and checks: the
// number of fields erased; the strokes and labels equal a fresh set() of the new value; the first
// stroke starts at x = 0 (within .5 units); nothing is left of the old layer or the smudges; and
// the eraser's leftover strokes fade out (no step over .15 opacity between 50 ms samples, at 0
// before they're cleared) instead of vanishing in one frame (2026-12-17); the eraser crumbs are
// 2-5 per erased field, none wider than 3.2 units, in the band under the line, and the same on a
// second play of the same tick (seeded, 2026-12-17).
// Exit 1 on any failure.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../lib/browser.mjs';

const SRC = path.join(path.dirname(new URL(import.meta.url).pathname), '../src');
const M = 6e4, H = 36e5, D = 864e5;
// [name, from (ms since the round), to, fields erased]
const CASES = [
  ['minute', 49 * D + 9 * H + 12 * M, 49 * D + 9 * H + 13 * M, 1],
  ['minute, digits change width (11 -> 12)', 49 * D + 9 * H + 11 * M, 49 * D + 9 * H + 12 * M, 1],
  ['minute, one digit to two (9 -> 10)', 49 * D + 9 * H + 9 * M, 49 * D + 9 * H + 10 * M, 1],
  ['hour rollover', 49 * D + 9 * H + 59 * M, 49 * D + 10 * H, 2],
  ['day rollover (49 -> 50)', 49 * D + 23 * H + 59 * M, 50 * D, 3],
  ['day, digit count (99 -> 100)', 99 * D + 23 * H + 59 * M, 100 * D, 3],
  ['day, same width (1 -> 2)', 1 * D + 23 * H + 59 * M, 2 * D, 3],
  ['under a day, hour (9 -> 10)', 9 * H + 59 * M, 10 * H, 2],
  ['under a day, minute', 9 * H + 12 * M, 9 * H + 13 * M, 1],
  ['under an hour -> hours', 59 * M, H, 1],
  ['just now -> a minute', 30e3, M, 1],
];
const PAGE = `<!doctype html><meta charset="utf-8"><body><script type="module">
import { card, since } from './pencil.js';
const NS = 'http://www.w3.org/2000/svg', CASES = ${JSON.stringify(CASES)};
const mk = () => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 200 22'); s.setAttribute('width', 600); s.setAttribute('height', 66); document.body.append(s); return s; };
const ink = s => { const ps = [...s.querySelectorAll('g.graphite:not([mask]) path.stroke')]; return { d: ps.map(p => p.getAttribute('d')).join('|'), left: ps.length ? Math.min(...ps.map(p => p.getBBox().x)) : null }; };
const labels = s => [...s.querySelectorAll('text.plabel')].map(t => t.getAttribute('x') + ':' + t.textContent).join(' ');
window.__out = CASES.map(([name, a, b, want]) => {
  const from = since(0, a), to = since(0, b);
  const s = mk(), c = card(s, { size: 15, base: 17, gap: 4 }); c.set(from);
  const end = c.prepare(from, to), erased = s.querySelector('mask g').children.length, old = s.querySelector('g.graphite[mask]');
  const crumbs = [...s.querySelectorAll('path.crumb')], boxes = crumbs.map(p => p.getBBox());
  const s3 = mk(), c3 = card(s3, { size: 15, base: 17, gap: 4 }); c3.set(from); c3.prepare(from, to);
  const crumbInfo = { n: crumbs.length, maxW: Math.max(...boxes.map(b => b.width)), minY: Math.min(...boxes.map(b => b.y)), maxY: Math.max(...boxes.map(b => b.y + b.height)),
    same: [...s3.querySelectorAll('path.crumb')].map(p => p.getAttribute('d')).join('|') === crumbs.map(p => p.getAttribute('d')).join('|') };
  let op = 1, jump = 0, atClear = null;
  for (let t = 0; t <= end + .05; t += .05) {
    const had = old.children.length; c.render(t);
    if (had && !old.children.length) atClear = op;   // the opacity they were last drawn at
    const o = +(old.getAttribute('opacity') ?? 1); jump = Math.max(jump, op - o); op = o;
  }
  const got = ink(s), leftovers = s.querySelector('g.graphite[mask]').children.length + s.querySelector('g.smudges').children.length;
  const f = mk(), c2 = card(f, { size: 15, base: 17, gap: 4 }); c2.set(to); const fresh = ink(f);
  return { name, want, erased, same: got.d === fresh.d, labels: labels(s) === labels(f), left: got.left, leftovers, jump, atClear, crumbInfo };
});
</script>`;

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  if (u === '/' || u === '/index.html') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PAGE); }
  const f = path.join(SRC, path.normalize(u).replace(/^\/+/, ''));
  if (!f.startsWith(SRC) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/javascript' }); fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await launch({ hideScrollbars: false }), tab = await browser.tab(), send = tab.send, ev = tab.ev;
await send('Page.enable');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.navigate', { url });
let out = null; for (let i = 0; i < 50 && !out; i++) { await sleep(200); out = await ev('window.__out'); }
let bad = 0;
if (!out) { console.error('counter-check: the page did not run'); bad++; }
for (const r of out || []) {
  const why = [r.erased !== r.want && `erased ${r.erased}, want ${r.want}`, !r.same && 'strokes differ from a fresh drawing', !r.labels && 'labels differ',
    (r.left == null || Math.abs(r.left) > .5) && `first stroke at x ${r.left?.toFixed(2)}`, r.leftovers && `${r.leftovers} leftovers`,
    r.jump > .15 && `leftover strokes drop ${r.jump.toFixed(2)} opacity in one step`, r.atClear == null ? 'leftover strokes never cleared' : r.atClear > .01 && `leftover strokes cleared at opacity ${r.atClear.toFixed(2)}`,
    (r.crumbInfo.n < 2 * r.erased || r.crumbInfo.n > 5 * r.erased) && `${r.crumbInfo.n} crumbs for ${r.erased} fields`,
    r.crumbInfo.maxW > 3.21 && `a crumb ${r.crumbInfo.maxW.toFixed(2)} wide (max 3.2)`,
    (r.crumbInfo.minY < 17 + 15 * .12 + 3.3 || r.crumbInfo.maxY > 17 + 15 * .12 + 8) && `crumbs outside the band (y ${r.crumbInfo.minY.toFixed(1)}-${r.crumbInfo.maxY.toFixed(1)})`,
    !r.crumbInfo.same && 'crumbs differ on a second play'].filter(Boolean);
  console.log(`${why.length ? 'FAIL' : 'ok  '} ${r.name}: erased ${r.erased}, ${r.crumbInfo.n} crumbs${why.length ? ' (' + why.join('; ') + ')' : ''}`);
  bad += why.length ? 1 : 0;
}
await browser.close(); server.close(); process.exit(bad ? 1 : 0);   // Chrome and its profile go on every exit (lib/tmpdir.mjs)
