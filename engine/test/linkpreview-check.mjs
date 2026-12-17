#!/usr/bin/env node
// The link preview (lib/linkpreview.mjs, lib/mp4.mjs): no browser, no network.
//
//   node engine/test/linkpreview-check.mjs [<built page dir>]
//
// 1. The stats line: every part, a part left out when its data is missing, one round, and the
//    120-character cap (the course name goes first).
// 2. The mp4 writer: boxes parse, moov before mdat (faststart), the chunk offset lands on the
//    first sample, the sync samples and the frame size read back.
// 3. With a built page dir: its <head> has the tags, absolute URLs on one host, and the files they
//    name exist; the page body never references the og files; the stats line names the featured
//    round (data-invariants-check.mjs --out writes a build whose featured round is not the latest).
// 5. A shared ?round= or ?year= link: the round line, a year's line and round. With a built page
//    dir: og.json (the blocks a host swaps in for such a link) has every round and year, its files
//    exist, and a shot round, a shot-less round and a year have their own lines and URLs. (Serving
//    them is the host's job.)
// Exit 1 on any failure.
import fs from 'node:fs';
import path from 'node:path';
import * as LP from '../lib/linkpreview.mjs';
import * as G from '../lib/golfdata.mjs';
import * as S from '../lib/site.mjs';
import { mux, boxes } from '../lib/mp4.mjs';

let bad = 0;
const check = (name, ok, detail = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`); };

// ---------- 1. the stats line ----------
const P4 = Array.from({ length: 18 }, () => ({ par: 4 }));
const round = (id, start, strokes, course = 'c', n = 18) => ({ id, course, start, holes: Array.from({ length: n }, (_, i) => ({ strokes: i < n - 1 ? 4 : strokes - 4 * (n - 1) })) });
const base = () => ({
  player: { name: 'Sam Sample' }, handicap: { index: 18.04 }, courses: { c: { name: 'Harding Park – Fleming Nine', short: 'Harding Park', holes: P4 } },
  rounds: [round('2025-06-01-c', '2025-06-01T08:00:00-07:00', 85), round('2026-03-01-c', '2026-03-01T08:00:00-08:00', 89), round('2026-05-01-c', '2026-05-01T08:00:00-07:00', 79)],
});
check('title', LP.title(base()) === S.title('Sam'), LP.title(base()));
let s = LP.statsLine(base());
check('full line', s === 'Handicap 18.0 · 2 rounds in 2026 · Best 79 · May 1: 79 (+7) at Harding Park', s);
let g = base(); delete g.handicap.index;
check('no handicap: left out', LP.statsLine(g) === '2 rounds in 2026 · Best 79 · May 1: 79 (+7) at Harding Park', LP.statsLine(g));
g = base(); g.rounds = [round('2026-05-01-c', '2026-05-01T08:00:00-07:00', 39, 'c', 9)];
check('one 9-hole round: singular, no best', LP.statsLine(g) === 'Handicap 18.0 · 1 round in 2026 · May 1: 39 (+3) at Harding Park', LP.statsLine(g));
g = base(); g.rounds[2] = round('2026-05-01-c', '2026-05-01T08:00:00-07:00', 72);
check('even par is E', LP.statsLine(g).endsWith('May 1: 72 (E) at Harding Park'), LP.statsLine(g));
g = base(); g.courses.c.short = 'A Course With A Remarkably Long Name That Pushes The Line Past The Limit';
s = LP.statsLine(g);
check('the featured (pictured) round, by its date', LP.statsLine({ ...base(), featured: { round: '2026-03-01-c' } }).endsWith('Best 79 · Mar 1: 89 (+17) at Harding Park'), LP.statsLine({ ...base(), featured: { round: '2026-03-01-c' } }));
check('over 120: course dropped', s === 'Handicap 18.0 · 2 rounds in 2026 · Best 79 · May 1: 79 (+7)', `${s.length} ${s}`);

// the shared-link lines (5.)
const located = () => { const x = base(); x.courses.c.location = [37.77, -122.24]; return x; };
g = located();
check('round line', LP.roundLine(g, g.rounds[1]) === 'Mar 1, 2026 · 89 (+17) at Harding Park · Worst hole No. 18: 21 on a par 4', LP.roundLine(g, g.rounds[1]));
g = located(); g.courses.c.short = 'A Course With A Remarkably Long Name That Pushes The Line Well Past The Limit';
check('round line over 120: the hole goes first', LP.roundLine(g, g.rounds[1]) === `Mar 1, 2026 · 89 (+17) at ${g.courses.c.short}`, LP.roundLine(g, g.rounds[1]));
g = base(); g.handicap.history = [{ date: '2025-05-01', index: 21.3 }, { date: '2025-12-20', index: 20.04 }, { date: '2026-04-01', index: 18.04 }];
check('handicap at a year\'s end', LP.handicapAt(g, 2025) === 20.04 && LP.handicapAt(g, 2024) === null);
check('a year\'s round: its latest (with a preview)', LP.yearRound(g, 2025)?.id === '2025-06-01-c' && LP.yearRound(g, 2026)?.id === '2026-05-01-c' && LP.yearRound(g, 2025, () => false)?.id === '2025-06-01-c' && LP.yearRound({ ...g, featured: { round: '2025-06-01-c' } }, 2026, r => r.id === '2026-03-01-c')?.id === '2026-03-01-c' && LP.yearRound({ ...g, featured: { round: '2026-03-01-c' } }, 2026)?.id === '2026-03-01-c');
s = LP.statsLine(g, { year: 2025, round: g.rounds[0] });
check('a past year\'s line', s === 'Handicap 20.0 · 1 round in 2025 · Best 85 · Jun 1: 85 (+13) at Harding Park', s);
check('the current year\'s line is the page\'s', LP.statsLine(g, { year: 2026 }) === LP.statsLine(g));
const tq = LP.headTags({ title: 't', description: 'd', query: '?round=2026-03-01-c' });
check('og:url and canonical keep the query (none without a site URL)', S.url()
  ? tq.includes(`property="og:url" content="${S.url()}?round=2026-03-01-c"`) && tq.includes(`<link rel="canonical" href="${S.canonical()}?round=2026-03-01-c">`)
  : !tq.includes('og:url') && !tq.includes('rel="canonical"'));

// ---------- 2. the mp4 writer ----------
const avcC = Buffer.from([1, 0x42, 0xc0, 0x1f, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xc0, 0x1f, 1, 0, 4, 0x68, 0xce, 0x3c, 0x80]);
const samples = Array.from({ length: 31 }, (_, i) => ({ key: i % 30 === 0, data: Buffer.from([0, 0, 0, 2, i === 0 ? 0x65 : 0x41, i]) }));
const mp4 = mux({ width: 600, height: 462, fps: 15, avcC, samples });
const B = boxes(mp4), at = t => B.find(b => b.type === t);
check('mp4 boxes parse', ['ftyp', 'moov', 'trak', 'stbl', 'mdat'].every(t => !!at(t)));
check('faststart: moov before mdat', at('moov').start < at('mdat').start && at('ftyp').start === 0);
const stco = at('stbl') && (() => { const stbl = at('stbl'); const inner = boxes(mp4, stbl.start + 8, stbl.start + stbl.size); return inner.find(b => b.type === 'stco'); })();
check('chunk offset is the first sample', stco && mp4.readUInt32BE(stco.start + 16) === at('mdat').start + 8 && mp4.subarray(at('mdat').start + 8, at('mdat').start + 14).equals(samples[0].data));
check('mdat holds every sample', at('mdat').size === 8 + samples.reduce((n, x) => n + x.data.length, 0));
check('frame size reads back', JSON.stringify(LP.mp4Size(mp4)) === '{"width":600,"height":462}', JSON.stringify(LP.mp4Size(mp4)));
const stbl = at('stbl'), inner = boxes(mp4, stbl.start + 8, stbl.start + stbl.size), stss = inner.find(b => b.type === 'stss');
check('sync samples 1 and 31', mp4.readUInt32BE(stss.start + 12) === 2 && mp4.readUInt32BE(stss.start + 16) === 1 && mp4.readUInt32BE(stss.start + 20) === 31);
const mdhd = B.find(b => b.type === 'mdia') && boxes(mp4, at('mdia').start + 8, at('mdia').start + at('mdia').size).find(b => b.type === 'mdhd');
check('duration 31 frames at 15 fps', mp4.readUInt32BE(mdhd.start + 24) === 31 * 6000, String(mp4.readUInt32BE(mdhd.start + 24)));
let threw = false; try { mux({ width: 2, height: 2, fps: 15, avcC, samples: [{ key: false, data: Buffer.from([1]) }] }); } catch { threw = true; }
check('refuses a first sample that is not a key frame', threw);

// ---------- 3. a built page ----------
const dir = process.argv[2];
if (dir) {
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), head = html.slice(0, html.indexOf('</head>')), body = html.slice(html.indexOf('</head>'));
  const meta = {};
  for (const m of head.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)) meta[m[1]] = m[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  console.log(JSON.stringify(meta, null, 1));
  // The stats line names the round the page opens on (featured, which can be older than the latest).
  const pubG = JSON.parse(fs.readFileSync(path.join(dir, 'golf.json'), 'utf8')), fr = G.featuredRound(pubG), lr = G.latestRound(pubG);
  const T = LP.title(pubG).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  check('title tags', meta['og:title'] === LP.title(pubG) && meta['twitter:title'] === meta['og:title'] && head.includes(`<title>${T}</title>`), meta['og:title']);
  check('the stats line names the featured round', !!meta.description && meta.description.includes(`${G.local(fr.start).day}: ${G.total(fr)}`) && (fr === lr || !meta.description.includes(`${G.local(lr.start).day}: `)), `featured ${fr.id}${fr === lr ? '' : `, latest ${lr.id}`}: ${meta.description}`);
  check('description is the stats line, at most 120', meta['og:description'] && meta['og:description'] === meta.description && meta.description === meta['twitter:description'] && meta.description.length <= 120, meta.description);
  // With a site URL (GOLF_SITE or the site config): absolute https URLs on one host. Without one
  // (a page opened from disk): relative paths.
  const base = S.url() || 'file:///page/';
  const urls = ['og:url', 'og:image', 'og:video', 'og:video:secure_url', 'twitter:image'].filter(k => meta[k]).map(k => new URL(meta[k], base));
  if (S.url()) check('absolute https URLs on one host', urls.length >= (meta['og:image'] ? 2 : 1) && urls.every(u => u.protocol === 'https:' && u.host === urls[0].host), urls.map(u => u.host).join(' '));
  else check('relative URLs (no site URL)', ['og:image', 'og:video', 'twitter:image'].filter(k => meta[k]).every(k => !/^[a-z]+:/.test(meta[k])));
  for (const k of ['og:image', 'og:video']) if (meta[k]) {
    const rel = new URL(meta[k], base).pathname.slice(base === 'file:///page/' ? 6 : 1);
    check(`${k} file exists in the build`, fs.existsSync(path.join(dir, rel)), rel);
    check(`${k} is never referenced by the page body`, !body.includes(path.basename(rel)));
  }
  // No picture (no render, or the hole's shots sit off its matched hole: build-page's shot-in-hole
  // invariant): a plain summary card, never a video without its image.
  if (meta['og:image']) check('image tags', meta['og:image:width'] === '1200' && meta['og:image:height'] === '630' && !!meta['og:image:alt'] && meta['twitter:card'] === 'summary_large_image');
  else { check('no image: a summary card, no video', meta['twitter:card'] === 'summary' && !meta['og:video'] && !meta['twitter:image']); console.log('note: no og:image in this build'); }
  if (meta['og:video']) {
    const v = fs.readFileSync(path.join(dir, new URL(meta['og:video'], base).pathname.slice(base === 'file:///page/' ? 6 : 1))), sz = LP.mp4Size(v);
    check('video tags match the file', meta['og:video:type'] === 'video/mp4' && meta['og:video:secure_url'] === meta['og:video'] && +meta['og:video:width'] === sz.width && +meta['og:video:height'] === sz.height, `${sz.width}x${sz.height}, ${(v.length / 1024).toFixed(0)} KB`);
  } else console.log('note: no og:video in this build');
}
// 5. with a built page: og.json, and the release served through the Worker for shared links
if (dir) {
  const og = JSON.parse(fs.readFileSync(path.join(dir, 'og.json'), 'utf8')), pubG = JSON.parse(fs.readFileSync(path.join(dir, 'golf.json'), 'utf8'));
  check('og.json: every round and year', pubG.rounds.every(r => typeof og.rounds[r.id] === 'string') && G.years(pubG).every(Y => typeof og.years[Y] === 'string'), `${Object.keys(og.rounds).length} rounds, years ${Object.keys(og.years).join(' ')}`);
  const metaOf = h => { const m = {}; for (const x of h.matchAll(/<meta (?:property|name)="([^"]+)" content="([^"]*)">/g)) m[x[1]] = x[2].replace(/&amp;/g, '&').replace(/&quot;/g, '"'); const c = /<link rel="canonical" href="([^"]+)">/.exec(h); if (c) m.canonical = c[1].replace(/&amp;/g, '&'); return m; };
  let missing = [];
  for (const block of [...Object.values(og.rounds), ...Object.values(og.years)]) for (const k of ['og:image', 'og:video']) { const u = metaOf(block)[k], p = u && new URL(u, 'file:///page/').pathname.replace(/^\/(page\/)?/, ''); if (u && !fs.existsSync(path.join(dir, p))) missing.push(p); }
  check('og.json: every image and clip it names is in the build', !missing.length, missing.slice(0, 3).join(' '));
  // Each shared link's own block: a shot round, a shot-less round and a year.
  const ogOf = r => metaOf(og.rounds[r.id]), fr = G.featuredRound(pubG);
  const shotR = pubG.rounds.slice().reverse().find(r => r !== fr && ogOf(r)['og:video']);
  const noShot = pubG.rounds.slice().reverse().find(r => r !== fr && /no shots logged/.test(ogOf(r)['og:image:alt'] || ''));
  for (const [what, r] of [['shot round', shotR], ['shot-less round', noShot]].filter(([w, r]) => r || console.log(`note: no ${w} with its own preview in this build`))) {
    const m = ogOf(r), d = LP.roundLine(pubG, r);
    check(`${what} ${r.id}: its description and URL`, m.description === d && m['og:description'] === d && (!S.url() || (m['og:url'].endsWith(`/?round=${r.id}`) && m.canonical === `${S.canonical()}?round=${r.id}`)), m.description);
    if (what === 'shot-less round') check('shot-less round: no og:video', !m['og:video']);
  }
  const Y = G.years(pubG)[0], my = metaOf(og.years[Y]);
  check(`?year=${Y}: that year's line and URL`, my.description?.includes(` in ${Y}`) && (!S.url() || my['og:url'].endsWith(`/?year=${Y}`)), my.description);
}
if (bad) { console.log(`${bad} failed`); process.exit(1); }
console.log('all link preview checks pass');
