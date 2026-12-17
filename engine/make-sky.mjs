#!/usr/bin/env node
// Paints the Earliest tee tile's sunrise into two small WebP sprites, assets/sky-light.webp and
// assets/sky-dark.webp (watercolour washes like the 3D holes' paint). The
// watercolour (wet, irregular edges, pigment pooled at the rims, granulation, colours bleeding into
// each other) is painted once here with SVG filters in headless Chrome. The page only cross-fades
// and moves these still pictures (transform and opacity), so no filter ever runs while it animates.
//
//   node engine/make-sky.mjs        (needs Google Chrome and cwebp; commit the two .webp)
//
// Each sprite is a column of cells, each the tile's sky (160 x 52 tile units, from y 28 down to the
// horizon at y 80): 0 night, 1 first light, 2 sunrise (the final sky), 3 the sun (a gold blot
// bleeding into an orange rim), 4 its rays. golf.css knows this order (.sky .c0 to .c4).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchChrome, tempDir } from './lib/tmpdir.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const K = +(process.env.SKY_SCALE || 1.5);   // pixels per tile unit (the washes are soft; 1.5 keeps the pair small)
const W = Math.round(160 * K), H = Math.round(52 * K), CELLS = 5, SX = 188, SY = 68, SR = 24;   // painted at 2 px a unit (320 x 104), then scaled by K / 2

// Sky washes: [colour, cx, cy, rx, ry, opacity] blobs, painted in order so later ones bleed into
// earlier ones; all sit on the horizon (the cell's bottom edge) around the sun.
const THEMES = {
  light: {
    sky: [
      [['#b9b0d0', 172, 118, 132, 76, .55], ['#d6c9de', 200, 112, 105, 52, .45]],
      [['#e9a3b0', 170, 120, 134, 78, .5], ['#f2a07a', 192, 116, 98, 50, .55], ['#f6c09a', 196, 110, 52, 28, .5]],
      [['#f3c6a4', 174, 122, 130, 78, .42], ['#f6d68c', 190, 114, 112, 60, .62], ['#f8e7b4', 190, 106, 58, 34, .6]],
    ],
    sun: ['#e8602a', '#f0b832'], rays: '#e2a52a', stars: null, rim: 1.7,
  },
  dark: {
    sky: [
      [['#22305e', 172, 118, 132, 78, .6], ['#2c2a58', 200, 112, 100, 50, .45]],
      [['#3d2c5c', 170, 120, 134, 78, .6], ['#7a3a52', 192, 116, 98, 50, .55], ['#a0504a', 196, 112, 46, 24, .45]],
      [['#3b2c50', 174, 122, 130, 78, .5], ['#8a4a3c', 190, 116, 110, 58, .55], ['#c07a3a', 190, 108, 54, 30, .5]],
    ],
    sun: ['#b8482a', '#dc9a3a'], rays: '#c98c38', rim: 1.9,
    stars: [[30, 26], [62, 14], [104, 34], [250, 20], [286, 44], [226, 36], [140, 12]],
  },
};

// The paint: a displaced (wet, ragged) edge, pooled pigment along it, soft bleed, granulation
// (in the colour, not the alpha: a smooth alpha plane keeps the WebP small), glaze variation.
const filter = (id, seed, wet, rim, grain = .9) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
<feTurbulence type="fractalNoise" baseFrequency=".009 .016" numOctaves="4" seed="${seed}" result="lo"/>
<feDisplacementMap in="SourceGraphic" in2="lo" scale="${wet}" xChannelSelector="R" yChannelSelector="G" result="shape"/>
<feGaussianBlur in="shape" stdDeviation="1.6" result="soft"/>
<feGaussianBlur in="shape" stdDeviation="${(wet / 6).toFixed(1)}" result="wide"/>
<feComposite in="soft" in2="wide" operator="arithmetic" k2="${(1 + rim).toFixed(2)}" k3="${(-rim * .82).toFixed(2)}" result="pooled"/>
<feGaussianBlur in="pooled" stdDeviation=".7" result="bled"/>
<feTurbulence type="fractalNoise" baseFrequency=".6" numOctaves="2" seed="${seed + 5}" result="hi"/>
<feColorMatrix in="hi" type="matrix" values="0 0 0 ${-grain * .5} ${(1 + grain * .2).toFixed(2)}  0 0 0 ${-grain * .5} ${(1 + grain * .2).toFixed(2)}  0 0 0 ${-grain * .5} ${(1 + grain * .2).toFixed(2)}  0 0 0 0 1" result="grain"/>
<feComposite in="bled" in2="grain" operator="arithmetic" k1="1" result="gr"/>
<feTurbulence type="fractalNoise" baseFrequency=".03" numOctaves="2" seed="${seed + 9}" result="glz"/>
<feColorMatrix in="glz" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -1.2 1.45" result="glaze"/>
<feComposite in="gr" in2="glaze" operator="in"/></filter>`;

function cell(theme, k) {
  const T = THEMES[theme];
  let defs = '', body = '';
  if (k < 3) {
    T.sky[k].forEach(([c, cx, cy, rx, ry, o], i) => {
      const id = `w${k}${i}`; defs += filter(id, 11 + k * 7 + i * 3, 34 - i * 6, T.rim);
      body += `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${c}" fill-opacity="${o}" filter="url(#${id})"/>`;
    });
    if (k === 0 && T.stars) for (const [x, y] of T.stars) body += `<circle cx="${x}" cy="${y}" r="1.5" fill="#e8e2d4" fill-opacity=".85"/>`;
  } else if (k === 3) {
    defs += filter('s', 44, 7, T.rim * .7, .6) + filter('t', 47, 5, T.rim * .5, .5);
    body += `<circle cx="${SX}" cy="${SY}" r="${SR}" fill="${T.sun[0]}" filter="url(#s)"/><circle cx="${SX + 1}" cy="${SY - 1}" r="${SR - 5}" fill="${T.sun[1]}" filter="url(#t)"/>`;
  } else {
    defs += filter('r', 53, 3, .4, .5);
    let rays = '';
    for (let i = 0; i < 7; i++) {
      const a = (-165 + i * 25) * Math.PI / 180, r0 = SR + 9, r1 = SR + 20;
      rays += `<path d="M${(SX + Math.cos(a) * r0).toFixed(1)},${(SY + Math.sin(a) * r0).toFixed(1)} L${(SX + Math.cos(a) * r1).toFixed(1)},${(SY + Math.sin(a) * r1).toFixed(1)}"/>`;
    }
    body += `<g stroke="${T.rays}" stroke-width="3.8" stroke-linecap="round" filter="url(#r)">${rays}</g>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 320 104" style="display:block"><defs>${defs}</defs>${body}</svg>`;
}

const tmp = tempDir('golf-render-');
const port = 9560 + Math.floor(Math.random() * 300);
launchChrome('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'golf-render-', ['--headless=new', `--remote-debugging-port=${port}`, '--hide-scrollbars', 'about:blank']);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let t; for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(x => x.type === 'page'); } catch {} }
if (!t) throw new Error('make-sky: Chrome did not start');
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r, { once: true }));
let id = 0; const pending = new Map(); ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H * CELLS, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
fs.mkdirSync(path.join(HERE, 'assets'), { recursive: true });
for (const theme of Object.keys(THEMES)) {
  const html = `<!doctype html><html><body style="margin:0;background:transparent">${Array.from({ length: CELLS }, (_, k) => cell(theme, k)).join('')}</body></html>`;
  const file = path.join(tmp, `${theme}.html`); fs.writeFileSync(file, html);
  await send('Page.navigate', { url: `file://${file}` }); await sleep(800);
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H * CELLS, scale: 1 } });
  const png = path.join(tmp, `${theme}.png`), out = path.join(HERE, 'assets', `sky-${theme}.webp`);
  fs.writeFileSync(png, Buffer.from(shot.result.data, 'base64'));
  if (process.env.SKY_PNG) fs.copyFileSync(png, path.join(process.env.SKY_PNG, `sky-${theme}.png`));
  execFileSync('cwebp', ['-quiet', '-q', process.env.SKY_Q || '40', '-alpha_q', process.env.SKY_AQ || '45', '-alpha_filter', 'best', '-m', '6', '-af', png, '-o', out]);
  console.log(`make-sky: ${path.relative(process.cwd(), out)} ${(fs.statSync(out).size / 1024).toFixed(1)} KB`);
}
process.exit(0);
