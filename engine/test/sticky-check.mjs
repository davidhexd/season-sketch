#!/usr/bin/env node
// Sticky year bar check (2026-12-15: "a sticky header at the top so that while you scroll
// down and view others, you can quickly change between years"; golf.css .yh). Loads a built page
// in headless Chrome at a few widths, light and dark, and checks:
//   - loaded at the top, the bar sits in place in "The year" and isn't stuck;
//   - scrolled to the tiles, it is stuck at the top of the screen (the safe area's top), on top of
//     what scrolls under it, with its hairline showing; its height, the page's height and every
//     tile's place are the same stuck or not (nothing moves when it sticks);
//   - "<year>, in numbers" with its text under the stuck bar hides its underline;
//   - a jump from where the bar is below the screen straight to the tiles sticks it too;
//   - a year switch while stuck keeps the reader's place (scrollY) and the bar where it is;
//   - a tile brought into view (scrollIntoView, as focus or a link does) lands below the bar;
//   - at the end of the page the bar stays within its section (it never covers the footer);
//   - the bar stays one line (it doesn't wrap) at every width;
//   - on a phone in portrait (the phone widths, emulated touch) the stuck bar is at least 20 px down
//     (out of iOS's tap-to-scroll-to-top edge), and the strip above it is the bar's paper: nothing
//     under it shows or takes a tap (2026-12-16);
//   - no page errors.
// Exit 1 on any problem.
//   node engine/test/sticky-check.mjs <url> [<widths, e.g. 320,390,1280>] [--shots <dir>]
// --shots saves a screenshot of each width and theme, unstuck and stuck (sticky-<w>-<theme>-<state>.png).
import fs from 'node:fs';
import path from 'node:path';
import { launch } from '../lib/browser.mjs';
const args = process.argv.slice(2), url = args.find(a => /^https?:/.test(a));
const opt = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const shots = opt('--shots'), widths = (args.find(a => /^\d+(,\d+)*$/.test(a)) || '320,390,820,1280').split(',').map(Number);
if (!url) { console.error('usage: sticky-check.mjs <url> [<widths>] [--shots <dir>]'); process.exit(2); }
if (shots) fs.mkdirSync(shots, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const browser = await launch(), tab = await browser.tab(), send = tab.send, ev = tab.evaluate, logs = [], problems = [];
tab.on('Runtime.exceptionThrown', p => logs.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
await send('Page.enable'); await send('Runtime.enable');
// (no WebGL: the holes' 3D isn't what's checked here)
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (k, o) { return /webgl/.test(k) ? null : g.call(this, k, o); }; })()` });

const BAR = `(() => {
  const b = document.querySelector('.block.year > .yh'); if (!b) return null;
  const r = b.getBoundingClientRect(), sec = b.parentNode.getBoundingClientRect(), h2 = b.querySelector('.printed-h').getBoundingClientRect();
  const links = [...b.querySelectorAll('nav.ys a')].map(a => a.getBoundingClientRect());
  const x = Math.round(r.left + r.width / 2), hit = document.elementFromPoint(x, Math.round(r.top + r.height / 2));
  const strip = r.top < 1 ? true : [0.5, r.top / 2, r.top - 1].every(y => !!document.elementFromPoint(x, y)?.closest('.yh'));
  const tiles = [...document.querySelectorAll('.block.year figure[data-slot]')].map(f => { const q = f.getBoundingClientRect(); return [f.dataset.slot, q.left, q.top + scrollY, q.width, q.height]; });
  return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), height: +r.height.toFixed(1), secBottom: +sec.bottom.toFixed(1), stuck: b.classList.contains('stuck'),
    hair: +getComputedStyle(b, '::after').opacity, strip, onTop: !!hit?.closest('.yh'), oneLine: !links.length || (links.every(l => Math.abs(l.top - links[0].top) < 2) && Math.abs(h2.top + h2.height / 2 - (links[0].top + links[0].height / 2)) < 12),
    stickTop: parseFloat(getComputedStyle(b).top) || 0, y: Math.round(scrollY), docH: document.documentElement.scrollHeight, tiles,
    footer: document.querySelector('footer')?.getBoundingClientRect().top ?? null };
})()`;
// the slots whose box differs by more than a pixel (or that are missing)
const moved = (a, b) => a.filter(([k, ...r], i) => !b[i] || b[i][0] !== k || r.some((v, j) => Math.abs(v - b[i][j + 1]) > 1)).map(([k]) => k);
const shot = async name => {
  if (!shots) return;
  const data = (await send('Page.captureScreenshot', { format: 'png' })).result?.data;
  fs.writeFileSync(path.join(shots, `sticky-${name}.png`), Buffer.from(data, 'base64'));
};

for (const w of widths) for (const theme of ['light', 'dark']) {
  const tag = `${w} ${theme}`, H = 844;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: H, deviceScaleFactor: w < 700 ? 3 : 2, mobile: w < 700 });
  await send('Emulation.setTouchEmulationEnabled', { enabled: w < 700, maxTouchPoints: w < 700 ? 5 : 1 });   // (a phone: pointer: coarse; 600-699 a wide touch screen)
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const loaded = tab.once('Page.loadEventFired');
  await send('Page.navigate', { url: url + (url.includes('?') ? '&' : '?') + 'st=' + Date.now() });
  await loaded; await ev('document.fonts.ready.then(() => 1)'); await sleep(600);
  const a = await ev(BAR);
  if (!a) { problems.push(`${tag}: no year bar (.block.year > .yh)`); continue; }
  // one year: no switcher, and the heading doesn't stick
  if (!(await ev(`!!document.querySelector('.block.year > .yh nav.ys')`))) {
    const pos = await ev(`getComputedStyle(document.querySelector('.block.year > .yh')).position`);
    if (pos === 'sticky') problems.push(`${tag}: one year (no switcher), but "The year" sticks`);
    console.log(`${tag}: one year, no switcher: the heading doesn't stick (${pos})`); continue;
  }
  if (a.stuck) problems.push(`${tag}: stuck at the top of the page`);
  if (!a.oneLine) problems.push(`${tag}: the bar wraps (${a.height} px tall)`);
  // unstuck, in view: "The year" on screen, the bar a little below the top
  await ev(`(() => { const b = document.querySelector('.block.year > .yh'); scrollBy(0, b.getBoundingClientRect().top - 120); return 1; })()`); await sleep(500);
  const u = await ev(BAR);
  if (u.stuck || Math.abs(u.top - 120) > 2) problems.push(`${tag}: unstuck, the bar isn't in its place (${JSON.stringify({ top: u.top, stuck: u.stuck })})`);
  if (u.hair > .01) problems.push(`${tag}: unstuck, the hairline shows (${u.hair})`);
  await shot(`${w}-${theme}-unstuck`);
  // a page too short to scroll the bar to the top never sticks: nothing more to check at this size
  const room = await ev(`(() => { const b = document.querySelector('.block.year > .yh'); return document.documentElement.scrollHeight - innerHeight - (b.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(b).top) || 0)); })()`);
  if (room < 40) { console.log(`${tag}: the page is too short to scroll the bar to the top (${Math.round(room)} px): skipped`); continue; }
  // stuck: scrolled to the tiles
  await ev(`(() => { const n = document.querySelector('.block.numbers'), b = document.querySelector('.block.year > .yh'); scrollTo(0, Math.max(n.getBoundingClientRect().top - 140, b.getBoundingClientRect().top + 200) + scrollY); return 1; })()`); await sleep(500);
  const s = await ev(BAR);
  if (!s.stuck) problems.push(`${tag}: scrolled to the tiles, the bar isn't stuck`);
  if (Math.abs(s.top - s.stickTop) > .5) problems.push(`${tag}: stuck, the bar's top is ${s.top}, not ${s.stickTop}`);
  if (!s.onTop) problems.push(`${tag}: stuck, something is drawn over the bar`);
  if (!s.strip) problems.push(`${tag}: stuck, what scrolls under it shows above the bar (top ${s.top})`);
  if (w < 600 && s.stickTop < 20) problems.push(`${tag}: stuck on a touch screen, the bar is ${s.stickTop} px from the top, in iOS's tap-to-scroll-to-top edge`);
  if (w >= 600 && s.stickTop !== 0) problems.push(`${tag}: stuck on a wide screen, the bar is ${s.stickTop} px from the top, not 0`);
  if (s.hair < .99) problems.push(`${tag}: stuck, the hairline doesn't show (${s.hair})`);
  if (s.height !== u.height) problems.push(`${tag}: the bar's height changes when it sticks (${u.height} → ${s.height})`);
  if (s.docH !== u.docH) problems.push(`${tag}: the page's height changes when the bar sticks (${u.docH} → ${s.docH})`);
  if (moved(u.tiles, s.tiles).length) problems.push(`${tag}: a chart or tile moves when the bar sticks: ${moved(u.tiles, s.tiles).join(' ')}`);
  await shot(`${w}-${theme}-stuck`);
  // a jump from where the bar is below the screen straight to the tiles (a link, a fast fling): it
  // sticks, though it never crossed the screen on the way (iOS, 2026-12-16)
  await ev(`(() => { const b = document.querySelector('.block.year > .yh'); scrollBy(0, b.getBoundingClientRect().top - innerHeight - 80); return 1; })()`); await sleep(400);
  await ev(`scrollTo(0, ${s.y}), 1`); await sleep(400);
  const j = await ev(BAR);
  if (!j.stuck || !j.strip) problems.push(`${tag}: a jump from below the screen to the tiles leaves the bar unstuck (stuck ${j.stuck}, strip ${j.strip})`);
  // "<year>, in numbers" with its text under the stuck bar: its underline, peeking out below the
  // bar, is hidden (one underline under "The year", not two)
  await ev(`(() => { const h = document.querySelector('.block.numbers > .printed-h'), b = document.querySelector('.block.year > .yh'); scrollBy(0, h.getBoundingClientRect().bottom - b.getBoundingClientRect().bottom - 4); return 1; })()`); await sleep(500);
  const ul = await ev(`(() => { const h = document.querySelector('.block.numbers > .printed-h'), b = document.querySelector('.block.year > .yh'); return { stuck: b.classList.contains('stuck'), over: Math.round(b.getBoundingClientRect().bottom - h.getBoundingClientRect().top), op: +getComputedStyle(h, '::after').opacity }; })()`);
  if (ul.stuck && ul.over > 0 && ul.op > .01) problems.push(`${tag}: "in numbers" under the stuck bar, its underline still shows below it (${JSON.stringify(ul)})`);
  await ev(`scrollTo(0, ${s.y}), 1`); await sleep(400);
  // a year switch while stuck: the place is kept
  const other = await ev(`[...document.querySelectorAll('nav.ys a[data-year]:not([aria-current])')].map(a => a.dataset.year).pop() || null`);
  if (other) {
    await ev(`document.querySelector('nav.ys a[data-year="${other}"]').click(), 1`); await sleep(2600);
    const t = await ev(BAR), ring = await ev(`document.querySelector('nav.ys a[aria-current]')?.dataset.year`);
    if (ring !== other) problems.push(`${tag}: the switch to ${other} didn't happen (ringed ${ring})`);
    if (t.y !== s.y) problems.push(`${tag}: a switch while stuck moved the page (scrollY ${s.y} → ${t.y})`);
    if (t.top !== s.top || !t.stuck) problems.push(`${tag}: a switch while stuck moved the bar (${s.top} → ${t.top}, stuck ${t.stuck})`);
    if (moved(s.tiles, t.tiles).length) problems.push(`${tag}: a switch while stuck moved a chart or tile: ${moved(s.tiles, t.tiles).join(' ')}`);
    if (theme === 'light') await shot(`${w}-${theme}-stuck-${other}`);
  }
  // a tile brought into view lands below the bar (scroll-margin-top)
  const land = await ev(`(() => { const f = [...document.querySelectorAll('.block.numbers .tiles > figure[data-slot]')][2]; f.scrollIntoView({ block: 'start' }); const b = document.querySelector('.block.year > .yh').getBoundingClientRect(); return [Math.round(f.getBoundingClientRect().top), Math.round(b.bottom)]; })()`);
  await sleep(200);
  if (land[0] < land[1]) problems.push(`${tag}: a tile scrolled into view lands under the bar (tile top ${land[0]}, bar bottom ${land[1]})`);
  // the end of the page: the bar stays within its section, above the footer
  await ev(`scrollTo(0, document.documentElement.scrollHeight), 1`); await sleep(400);
  const e = await ev(BAR);
  if (e.bottom > e.secBottom + .5) problems.push(`${tag}: at the end of the page the bar leaves its section (${e.bottom} > ${e.secBottom})`);
  if (e.footer != null && e.bottom > e.footer + .5) problems.push(`${tag}: at the end of the page the bar covers the footer`);
  console.log(`${tag}: bar ${u.height} px; unstuck top ${u.top}; stuck top ${s.top} (hairline ${s.hair}); switch kept scrollY ${s.y}; end: bar bottom ${e.bottom} / section ${e.secBottom}`);
}
await browser.close();
for (const l of logs) problems.push(`page error: ${l}`);
for (const p of problems) console.log('  FAIL ' + p);
console.log(problems.length ? `${problems.length} problem(s)` : 'ok');
process.exit(problems.length ? 1 : 0);
