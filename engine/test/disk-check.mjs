#!/usr/bin/env node
// The built page opens from disk (or, given an http URL, from a local server, with its scripts): loads <out>/index.html as a file:// URL in headless Chrome,
// scrolls it through, and fails on uncaught exceptions, console errors, or a page that didn't
// draw (no scorecard, no tiles). Failed file:// fetches are listed: the page must still work
// without them (it falls back to what's inlined).
//
//   node engine/test/disk-check.mjs <out dir> [<width>]
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { launch } from '../lib/browser.mjs';

const dir = process.argv[2], width = +(process.argv[3] || 390), http = /^https?:/.test(dir || '');
if (!dir || (!http && !fs.existsSync(path.join(dir, 'index.html')))) { console.error('usage: disk-check.mjs <out dir with index.html | http url> [width]'); process.exit(2); }
const url = http ? dir : pathToFileURL(path.resolve(dir, 'index.html')).href;
const b = await launch({ prefix: 'golf-disk-' });
let bad = 0;
try {
  const t = await b.tab();
  const errors = [], failed = [];
  await t.send('Runtime.enable'); await t.send('Log.enable'); await t.send('Network.enable'); await t.send('Page.enable');
  t.on('Runtime.exceptionThrown', p => errors.push('exception: ' + (p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || '').split('\n')[0]));
  t.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') errors.push('console.error: ' + p.args.map(a => a.value ?? a.description).join(' ').slice(0, 200)); });
  const urls = new Map();
  t.on('Network.requestWillBeSent', p => urls.set(p.requestId, p.request.url));
  t.on('Network.loadingFailed', p => failed.push(path.basename(urls.get(p.requestId) || '?') + ' ' + p.errorText));
  await t.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: width < 700 });
  const loaded = t.once('Page.loadEventFired');
  await t.send('Page.navigate', { url });
  await loaded;
  await t.ev(`(async () => { const H = document.documentElement.scrollHeight; for (let y = 0; y < H; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 250)); } scrollTo(0, 0); await new Promise(r => setTimeout(r, 1500)); })()`);
  const s = await t.ev(`({ title: document.title, svgs: document.querySelectorAll('svg').length, tiles: document.querySelectorAll('.tile, [class*="tile"]').length, text: document.body.innerText.length, scorecard: !!document.querySelector('[class*="scorecard"], [class*="card"]') })`);
  console.log(`${url} at ${width}px: title "${s.title}", ${s.svgs} svgs, ${s.tiles} tiles, ${s.text} chars of text, scorecard ${s.scorecard}`);
  if (failed.length && !http) console.log(`note: ${failed.length} file:// loads failed (expected from disk; the page must cope): ${[...new Set(failed)].join(', ')}`);
  if (failed.length && http) { console.log(`FAIL ${failed.length} loads failed over http: ${[...new Set(failed)].join(', ')}`); bad++; }
  if (http) { const js = await t.ev(`document.fonts.check('16px "Kalam"') && [...document.scripts].some(x => x.type === 'module')`); if (!js) { console.log('FAIL the font or the page script did not load over http'); bad++; } }
  for (const e of errors) console.log('FAIL ' + e);
  bad += errors.length;
  if (!s.scorecard || s.svgs < 5 || s.text < 500) { console.log('FAIL the page did not draw'); bad++; }
} finally { await b.close(); }
console.log(bad ? `${bad} problem(s)` : 'disk-check: ok');
process.exit(bad ? 1 : 0);
