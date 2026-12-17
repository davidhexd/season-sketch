#!/usr/bin/env node
// Paints the card's paper grain into two small seamless WebP tiles, assets/paper-light.webp and
// assets/paper-dark.webp, which build-page.mjs inlines into the page's CSS (golf.css --grain).
// The grain used to be an SVG image with feTurbulence in the CSS, rasterised by the browser at
// paint time; a tile painted once here can't arrive after the card's colour, and the page runs no
// filter for it. The marks' own texture is geometry (lib/media.mjs); their translucent washes let
// this grain show through.
//
//   node engine/make-paper.mjs        (needs Google Chrome and cwebp; commit the two .webp)
//
// The noise is the old CSS image's (fractal noise, base frequency .55, 3 octaves, seed 9; a warm
// grey at 6% at most on the light card, near-white at 3.5% on the dark one), stitched so the tile
// repeats without seams, 128 px (lossless: about 9 and 6 KB).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from './lib/browser.mjs';
import { tempDir } from './lib/tmpdir.mjs';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const T = 128;
const TINT = { light: '0 0 0 0 .4 0 0 0 0 .38 0 0 0 0 .3 0 0 0 .06 0', dark: '0 0 0 0 1 0 0 0 0 1 0 0 0 0 .95 0 0 0 .035 0' };
const svg = m => `<svg xmlns="http://www.w3.org/2000/svg" width="${T}" height="${T}"><filter id="f"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="3" seed="9" stitchTiles="stitch"/><feColorMatrix values="${m}"/></filter><rect width="100%" height="100%" filter="url(#f)"/></svg>`;

const tmp = tempDir('paper-');
const browser = await launch();
try {
  const tab = await browser.tab();
  await tab.send('Emulation.setDeviceMetricsOverride', { width: T, height: T, deviceScaleFactor: 1, mobile: false });
  await tab.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const [theme, m] of Object.entries(TINT)) {
    await tab.send('Page.navigate', { url: 'data:text/html,' + encodeURIComponent(`<body style="margin:0;background:transparent">${svg(m)}</body>`) });
    await tab.ev('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))');
    const shot = await tab.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: T, height: T, scale: 1 } });
    const png = path.join(tmp, `${theme}.png`), out = path.join(HERE, `assets/paper-${theme}.webp`);
    fs.writeFileSync(png, Buffer.from(shot.result?.data ?? shot.data, 'base64'));
    execFileSync('cwebp', ['-quiet', '-lossless', '-z', '9', '-exact', '-metadata', 'none', png, '-o', out]);
    console.log(`${path.relative(process.cwd(), out)} ${fs.statSync(out).size} bytes`);
  }
} finally { await browser.close(); }
