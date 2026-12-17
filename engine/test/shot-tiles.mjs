#!/usr/bin/env node
// Screenshot named page tiles, or any element with "sel:<css selector>" (lossless PNG), light and dark, at given widths, for checking
// and for review.  node engine/test/shot-tiles.mjs <page url> <out dir> "Courses,Longest drive" [390,1440]
import fs from 'node:fs';
import path from 'node:path';
import { launch, each, concurrency } from '../lib/browser.mjs';
const [url, out, namesArg = 'Courses,Longest drive,Misses by club', widthsArg = '390,1440'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Each width and theme in a tab of one headless Chrome, a few at a time (lib/browser.mjs); the
// paths print in the same order as before.
const browser = await launch();
const jobs = widthsArg.split(',').map(Number).flatMap(w => ['light', 'dark'].map(theme => [w, theme]));
const done = [], printed = { n: 0 };
const flush = () => { while (done[printed.n]) { for (const l of done[printed.n]) console.log(l); printed.n++; } };
await each(jobs, concurrency(), async ([w, theme], tab, i) => {
  const send = tab.send, ev = tab.ev, log = [];
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 2, mobile: w < 700 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
  await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 't=' + Date.now() }); await sleep(2500);
  await ev('document.fonts.ready.then(() => true)');
  for (const raw of namesArg.split(',')) {
    const open = raw.endsWith('!open'), sel = /@(\d+)$/.exec(raw), name = raw.replace(/!open$/, '').replace(/@\d+$/, '');   // "Tile@N": select its Nth tappable element   // "!open": open the credits tooltip first, and capture above it
    if (open) await ev(`(() => { const d = document.querySelector('details.credits'); if (d) d.open = true; return 1; })()`);
    if (name.startsWith('view:')) {   // "view:<selector>": scroll it into view and capture the whole viewport
      await ev(`(() => { document.querySelector(${JSON.stringify(name.slice(5))})?.scrollIntoView({ block: 'center' }); return 1; })()`); await sleep(2600);
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const f = path.join(out, `view-${name.slice(5).replace(/\W+/g, '-')}-${theme}-${w}.png`); fs.writeFileSync(f, Buffer.from(shot.result.data, 'base64')); log.push(f); continue;
    }
    const box = await ev(`(() => { const f = ${JSON.stringify(name)}.startsWith('sel:') ? document.querySelector(${JSON.stringify(name.slice(4))}) : [...document.querySelectorAll('figure.tile')].find(f => f.querySelector('figcaption')?.textContent.trim().startsWith(${JSON.stringify(name)})); if (!f) return null; f.scrollIntoView({ block: 'center' }); const r = f.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })()`);
    if (!box) { log.push(`no tile "${name}"`); continue; }
    if (sel) await ev(`(() => { const f = [...document.querySelectorAll('figure.tile')].find(f => f.querySelector('figcaption')?.textContent.trim().startsWith(${JSON.stringify(name)})); const h = f?.querySelectorAll('.hit')[${sel?.[1]}]; h?.classList.add('on'); return 1; })()`);
    await sleep(2600);   // the draw-in animation (staggered)
    const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: box.x - 4, y: box.y - 4 - (open ? 280 : 0), width: box.w + 8, height: box.h + 8 + (open ? 280 : 0), scale: 1 }, captureBeyondViewport: true });
    const f = path.join(out, `tile-${name.toLowerCase().replace(/\W+/g, '-')}${open ? '-open' : ''}${sel ? '-sel' + sel[1] : ''}-${theme}-${w}.png`);
    fs.writeFileSync(f, Buffer.from(shot.result.data, 'base64')); log.push(f);
  }
  done[i] = log; flush();
}, browser);
await browser.close();   // Chrome and its profile go on this and every other exit (lib/tmpdir.mjs)
