#!/usr/bin/env node
// The site's optional repository link (lib/site.mjs repoLink, build-page.mjs footer): a colophon
// under the credits, "Made with Season Sketch" and GitHub's mark. Builds the Pebble Beach fixture without 3D (engine/build.sh, GOLF_NO_RENDER=1)
// under four site configs. No browser, no network after the engine's npm install.
//
//   node engine/test/repo-link-check.mjs
//
// 1. Unset: no link, no GitHub mark, no Octicons licence.
// 2. An upper-case scheme and host with commas in the path and query: the build passes its asset
//    check (an absolute link is never a local file, commas and all), the href is the normalised
//    URL, the default accessible name, the colophon's words and the unmodified mark.
// 3. A label: it completes the aria-label ("Made with …") and is the title, never visible text.
// 4. A javascript: URL: no link, a warning, and the build still passes.
// Exit 1 on any failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const engine = path.join(here, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'repolink-'));
let bad = 0;
const check = (name, ok, detail = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); };
const MARK = 'M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256';   // the start of GitHub's mark (Octicons mark-github-24)

function build(name, site) {
  const cfg = path.join(tmp, `${name}.json`), out = path.join(tmp, name);
  fs.writeFileSync(cfg, JSON.stringify(site));
  const r = spawnSync(path.join(engine, 'build.sh'), [path.join(engine, 'fixture/pebble-beach.json'), out],
    { env: { ...process.env, GOLF_NO_RENDER: '1', GOLF_SITE_CONFIG: cfg }, encoding: 'utf8' });
  const ok = r.status === 0;
  const html = ok ? fs.readFileSync(path.join(out, 'index.html'), 'utf8') : '';
  const footer = (html.match(/<footer class="tear">.*?<\/footer>/s) || [''])[0];
  const lic = ok ? fs.readFileSync(path.join(out, 'licenses.txt'), 'utf8') : '';
  const link = (footer.match(/<a class="repo"[^>]*>/) || [''])[0];
  return { ok, stderr: r.stderr || '', html, footer, lic, link };
}
const last = s => s.split('\n').filter(Boolean).pop();

try {
  let b = build('unset', {});
  check('unset: builds', b.ok, last(b.stderr));
  check('unset: footer is the credits line only', /^<footer class="tear"><div class="perf"><\/div><p class="printed-note credits">.*<a href="licenses\.txt">Licences<\/a><\/p><\/footer>$/s.test(b.footer));
  check('unset: no GitHub mark anywhere', !b.html.includes(MARK) && !b.html.includes('class="repo"'));
  check('unset: no Octicons licence', !b.lic.includes('Octicons'));

  b = build('upper-comma', { repoLink: { url: 'HTTPS://Example.TEST/a,b?x=1,2' } });
  check('upper-case scheme, commas: builds (asset check)', b.ok, last(b.stderr));
  check('normalised href', b.link.includes('href="https://example.test/a,b?x=1,2"'), b.link);
  check('default accessible name, label in name', b.link.includes('aria-label="Made with Season Sketch on GitHub"') && b.link.includes('title="Season Sketch on GitHub"'), b.link);
  check('rel=noopener', b.link.includes('rel="noopener"'), b.link);
  check('the colophon: words then the mark (inline SVG, currentColor, hidden from AT), one link', new RegExp(`<p class="colo"><a class="repo"[^>]*><span class="colo-t">Made with <span class="colo-u">Season Sketch</span></span><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d="${MARK.replace(/[.]/g, '\\.')}[^"]*"/></svg></a></p>`).test(b.footer), b.footer.slice(b.footer.indexOf('<p class="colo"'), b.footer.indexOf('<p class="colo"') + 160));
  check('credits line unchanged by the link', /<p class="printed-note credits">/.test(b.footer));
  check('the mark is after the credits, in the footer', b.footer.indexOf('Licences</a></p>') < b.footer.indexOf('class="repo"'));
  check('Octicons licence in licenses.txt', b.lic.includes('GitHub mark (Octicons mark-github') && b.lic.includes('Copyright (c) 2026 GitHub Inc.'));

  b = build('label', { repoLink: { url: 'https://example.test/season-sketch', label: 'My sketch on GitHub' } });
  check('label: builds', b.ok);
  check('label completes the accessible name and is the tooltip', b.link.includes('aria-label="Made with My sketch on GitHub"') && b.link.includes('title="My sketch on GitHub"'), b.link);
  check('label is never visible text', !b.footer.replace(/<[^>]+>/g, '').includes('My sketch on GitHub'));

  b = build('js', { repoLink: { url: 'javascript:alert(1)' } });
  check('javascript: url: builds', b.ok);
  check('javascript: url: no link', !b.html.includes('javascript:alert') && !b.footer.includes('class="repo"'));
  check('javascript: url: warns', b.stderr.includes('repoLink.url must be an http(s) URL'));
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(bad ? `${bad} failed` : 'all ok');
process.exit(bad ? 1 : 0);
