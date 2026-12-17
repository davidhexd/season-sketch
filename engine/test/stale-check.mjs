#!/usr/bin/env node
// An old page never shows new data (2026-12-14, src/fresh.js): a built page meets another
// release's golf.json, in headless Chrome. Release A is the build as it is; release B is its
// golf.json with a new "updated" and another featured round (so a patch would show another
// course and date in the header), and its index.html with data-release B.
//
//   node engine/test/stale-check.mjs <built dir>     (build-page.mjs --out <dir>)
//
// 1. Page A, golf.json B (the stale page): one reload, then none; the header stays as built.
// 2. Page A, golf.json A: no reload, the header as built.
// 3. Then B is published and the page comes back from the back/forward cache (a pageshow with
//    persisted, dispatched; lib/browser.mjs turns the real cache off): it reloads.
// 4. Page B, golf.json B: no reload, and the runtime refresh still applies (the clock's round).
// Local server on a port the OS picks. Exit 1 on any failure.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../lib/browser.mjs';

const DIR = path.resolve(process.argv[2] || '');
if (!process.argv[2] || !fs.existsSync(path.join(DIR, 'index.html'))) { console.error('usage: stale-check.mjs <built dir>'); process.exit(2); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;
const check = (what, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${info ? `  (${info})` : ''}`); if (!ok) bad++; };

// ---------- the two releases ----------
const htmlA = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8'), jsonA = JSON.parse(fs.readFileSync(path.join(DIR, 'golf.json'), 'utf8'));
const relA = /<html[^>]* data-release="([^"]+)"/.exec(htmlA)?.[1];
if (!relA || relA !== jsonA.updated) { console.error(`stale-check: the page's data-release (${relA}) isn't its golf.json's "updated" (${jsonA.updated})`); process.exit(1); }
const shownA = jsonA.featured?.round, courseA = jsonA.rounds.find(r => r.id === shownA)?.course;
const other = [...jsonA.rounds].reverse().find(r => r.course !== courseA && r.id !== shownA);
if (!other) { console.error('stale-check: the build needs a round at another course'); process.exit(1); }
const relB = new Date(Date.parse(relA) + 864e5).toISOString().replace('.000Z', 'Z');
const jsonB = { ...jsonA, updated: relB, featured: { ...jsonA.featured, round: other.id } };
const htmlB = htmlA.replace(` data-release="${relA}"`, ` data-release="${relB}"`);
const nameB = (jsonA.courses[other.course]?.short || '').replace(/^The\s+/, '');

// ---------- the server ----------
const TYPES = { html: 'text/html; charset=utf-8', json: 'application/json', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif', png: 'image/png', jpg: 'image/jpeg' };
const serve = { html: 'A', json: 'B' }, hits = { html: 0, json: 0 };
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  if (p === 'index.html') { hits.html++; res.writeHead(200, { 'content-type': TYPES.html, 'cache-control': 'no-cache' }); return res.end(serve.html === 'A' ? htmlA : htmlB); }
  if (p === 'golf.json') { hits.json++; res.writeHead(200, { 'content-type': TYPES.json, 'cache-control': 'no-cache' }); return res.end(JSON.stringify(serve.json === 'A' ? jsonA : jsonB)); }
  const f = path.join(DIR, p);
  if (!f.startsWith(DIR + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f).slice(1)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const URL0 = `http://127.0.0.1:${server.address().port}/`;

// The header as the page shows it, and its release.
const HEAD = `(() => { const t = s => document.querySelector(s)?.textContent.trim() || ''; return { where: t('.hd-where'), date: t('.hd-date'), tee: t('.hd-tee'), release: document.documentElement.dataset.release, note: sessionStorage.getItem('golf-reload') }; })()`;
// Wait until the page has fetched golf.json n times in all, then a moment for the guard (and any reload) to run.
const settle = async (n, ms = 1500) => { for (let i = 0; i < 100 && hits.json < n; i++) await sleep(100); await sleep(ms); };
const loaded = tab => tab.ev(`new Promise(r => document.readyState === 'complete' ? r(1) : addEventListener('load', () => r(1), { once: true }))`);

const browser = await launch();
try {
  const built = await (async () => { const t = await browser.tab({ context: true }); serve.json = 'A'; await t.send('Page.enable'); await t.send('Page.navigate', { url: URL0 }); await loaded(t); const h = await t.ev(HEAD); await t.close(); return h; })();
  check('the built header reads', !!(built.where && built.date), JSON.stringify(built));

  // 1. the stale page
  {
    const t = await browser.tab({ context: true }); await t.send('Page.enable');
    serve.html = 'A'; serve.json = 'B'; hits.html = 0; hits.json = 0;
    await t.send('Page.navigate', { url: URL0 });
    await settle(2, 2500);   // the first check, the reload, and the reloaded page's check
    await loaded(t);
    const h = await t.ev(HEAD);
    check('stale page: reloaded once, not in a loop', hits.html === 2 && hits.json === 2, `${hits.html} page loads, ${hits.json} golf.json fetches`);
    check('stale page: the header stays as built (no mixed render)', h.where === built.where && h.date === built.date && h.tee === built.tee, `${JSON.stringify(h)}; B would say ${nameB}`);
    check('stale page: the reload is noted for this tab', !!h.note && JSON.parse(h.note).to === relB, h.note);
    await t.close();
  }
  // 2-4 in one tab
  {
    const t = await browser.tab({ context: true }); await t.send('Page.enable');
    serve.html = 'A'; serve.json = 'A'; hits.html = 0; hits.json = 0;
    await t.send('Page.navigate', { url: URL0 });
    await settle(1); await loaded(t);
    let h = await t.ev(HEAD);
    check('same release: no reload', hits.html === 1 && hits.json === 1, `${hits.html} page loads, ${hits.json} golf.json fetches`);
    check('same release: the header as built', h.where === built.where && h.date === built.date, JSON.stringify(h));

    // 3. B goes live; the page returns from the back/forward cache
    serve.json = 'B'; serve.html = 'B';
    await t.ev(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })), 1`);
    await settle(3, 2500);   // pageshow's fetch, then the reloaded page B's own
    await loaded(t);
    h = await t.ev(HEAD);
    check('back/forward restore with a new release: reloaded', hits.html === 2, `${hits.html} page loads, ${hits.json} golf.json fetches`);
    check('after the reload: page B, the note cleared', h.release === relB && !h.note, JSON.stringify(h));
    // 4. page B with its own golf.json: the refresh applies (the header follows B's featured round)
    check('page B: the runtime refresh still applies', !nameB || h.where === nameB, `${h.where} vs ${nameB}`);
    await sleep(1500);
    check('page B: no further reload', hits.html === 2, `${hits.html} page loads`);
    // a plain pageshow (a normal load, not a restore) does nothing
    await t.ev(`dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false })), 1`);
    await sleep(800);
    check('a pageshow that isn\'t a restore: no fetch', hits.json === 3, `${hits.json} golf.json fetches`);
    await t.close();
  }
} finally {
  await browser.close();
  server.close();
}
console.log(bad ? `stale-check: ${bad} failed` : 'stale-check: ok');
process.exit(bad ? 1 : 0);
