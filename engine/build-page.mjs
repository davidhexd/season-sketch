#!/usr/bin/env node
// Build the page from golf.json: static HTML with every chart pre-drawn as SVG, the pencil
// clock (the only first-load script), and the 3D hole viewer and rendered holes on demand.
//
//   node engine/build-page.mjs --in <golf.json> --out <dir> [--holes <holes dir>]
//
// Atomic: builds into a temp directory next to <dir>, validates it (golf.json against the
// schema, index.html present, every referenced asset present), and only then replaces <dir>.
// Exits nonzero on any failure, leaving <dir> untouched. Asset names carry a content hash;
// index.html and golf.json keep stable names.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import subsetFont from 'subset-font';
import Ajv from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import * as G from './lib/golfdata.mjs';
import * as S from './lib/site.mjs';
import * as C from './lib/charts.mjs';
import { checkPenalties } from './lib/penaltycheck.mjs';
import * as LP from './lib/linkpreview.mjs';
import { FACES, faceCss } from './lib/handfont.mjs';
import { hName } from './course-renderer/fingerprint.mjs';

// Timing (one line per step at the end, so the build is measured, not guessed): "engine start" is
// Node's start and loading this script's modules; fingerprinting (naming past rounds' h/ files) is
// timed wherever it happens and left out of the step it happens in.
const timing = { steps: [['engine start', performance.now()]], mark: performance.now(), fp: 0, fpMark: 0 };
const lap = name => { const now = performance.now(); timing.steps.push([name, now - timing.mark - (timing.fp - timing.fpMark)]); timing.mark = now; timing.fpMark = timing.fp; };
const timed = fn => { const t = performance.now(); try { return fn(); } finally { timing.fp += performance.now() - t; } };

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const IN = path.resolve(arg('--in') || path.join(G.HERE, 'fixture/golf.json'));
if (!arg('--out')) { console.error('build-page: --out <dir> is required (golf/ in the checkout holds only the fallback page)'); process.exit(2); }
const OUT = path.resolve(arg('--out'));
const HOLES = path.resolve(arg('--holes') || path.join(G.CACHE, 'holes'));
const HERE = G.HERE;

const fail = msg => { console.error(`build-page: ${msg}`); process.exit(1); };
const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const hash = buf => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
const tmp = fs.mkdtempSync(path.join(path.dirname(OUT), `.${path.basename(OUT)}-build-`));
process.on('exit', code => { if (code) fs.rmSync(tmp, { recursive: true, force: true }); });

// ---------- 1. data ----------
const raw = fs.readFileSync(IN);
let g;
try { g = JSON.parse(raw); } catch (e) { fail(`${IN} is not JSON: ${e.message}`); }
const ajv = new Ajv({ strict: false, allErrors: true }); addFormats(ajv);
const validate = ajv.compile(JSON.parse(fs.readFileSync(path.join(HERE, 'golf.schema.json'), 'utf8')));
if (!validate(g)) fail(`golf.json fails the schema:\n${validate.errors.slice(0, 8).map(e => `  ${e.instancePath} ${e.message}`).join('\n')}`);
if (!g.rounds.length) fail('golf.json has no rounds');
// The drop rule for the generated penalty tee shots (lib/penaltycheck.mjs): a warning, never a
// failure (a new round shouldn't hold up the page; test/penalty-check.mjs is the strict check).
try {
  const bad = checkPenalties(g).filter(x => !x.ok);
  if (bad.length) console.warn(`build-page: WARNING: ${bad.length} penalty tee shot(s) break the drop rule (node engine/test/penalty-check.mjs):\n${bad.map(x => `  ${x.where}: ${x.why}`).join('\n')}`);
} catch (e) { console.warn(`build-page: WARNING: the penalty check didn't run: ${e.message}`); }

lap('data (read, schema, penalty check)');

// ---------- 2. assets with hashed names ----------
const emit = (rel, buf) => {   // rel like 'golf.js' -> 'golf.<hash>.js'
  const ext = path.extname(rel), name = `${rel.slice(0, -ext.length)}.${hash(buf)}${ext}`;
  fs.mkdirSync(path.dirname(path.join(tmp, name)), { recursive: true });
  fs.writeFileSync(path.join(tmp, name), buf);
  return name;
};
const bundle = async entry => Buffer.from((await esbuild.build({ entryPoints: [path.join(HERE, 'src', entry)], bundle: true, format: 'esm', minify: true, write: false,
  target: ['safari15', 'chrome100', 'firefox100'], legalComments: 'eof', logLevel: 'error' })).outputFiles[0].contents);
const golfJs = emit('golf.js', await bundle('golf.js'));
const hole3dJs = emit('hole3d.js', await bundle('hole3d.js'));
const yearsJs = emit('years.js', await bundle('years.js'));   // the year switch, loaded when wanted (golf.js)
const roundsJs = emit('rounds.js', await bundle('rounds.js'));   // the round picker, loaded when wanted (golf.js)
// The site's optional repository link (site.mjs), read once: the footer and licences.txt use it.
const repo = S.repoLink();
// Licences for what ships: three.js (MIT, also kept as a comment at the end of the bundle) and
// the two hand fonts (SIL OFL 1.1). Linked from the footer.
{
  const read = f => fs.readFileSync(path.join(HERE, f), 'utf8').trim();
  const ofl = read('fonts/OFL-Kalam.txt');
  const oflBody = ofl.slice(ofl.indexOf('-----'));
  const parts = [
    ['three.js (hole3d.*.js)', 'MIT License', read('node_modules/three/LICENSE')],
    ['Kalam (the hand font, kalam-*.woff2)', 'SIL Open Font License 1.1', ofl],
    ['EMS Tech (the clock\'s single-stroke letters, in golf.*.js)', 'Copyright (c) Sheldon B. Michaels, a derivative of Architects Daughter by Kimberly Geswein.\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.', oflBody],
    // GitHub's mark, only on a page with the repository link. The mark is GitHub's trademark.
    ...(repo ? [['GitHub mark (Octicons mark-github, the repository link in the footer)', 'MIT License', read('assets/LICENSE-octicons.txt')]] : []),
  ];
  fs.writeFileSync(path.join(tmp, 'licenses.txt'), S.licensesHeader() + '\n\n' + parts.map(([what, head, text]) => `${'='.repeat(72)}\n${what}\n${head}\n${'='.repeat(72)}\n\n${text}\n`).join('\n'));
}

lap('bundles (esbuild) and licences');

// ---------- 3. the page ----------
const round = G.featuredRound(g), year = G.year(g), course = g.courses[round.course];
const player = g.player.name, first = g.player.short || player.split(' ')[0];
const sc = (() => { try { return C.scorecard(g, round, first); } catch (e) { console.warn(`build-page: WARNING: ${round.id}: scorecard left out (${e.message})`); return { wide: '', split: '' }; } })();

// Rendered holes for this round (course-renderer/render.mjs), copied in with hashed names. Missing -> 2D sketch.
let manifest = null;
try { manifest = JSON.parse(fs.readFileSync(path.join(HOLES, `manifest-${round.id}.json`), 'utf8')); } catch {}
if (manifest && manifest.round !== round.id) { console.warn(`build-page: rendered holes are for ${manifest.round}, not ${round.id}: using 2D sketches`); manifest = null; }
function bakedHole(n) {
  // card: a shot-less hole's link-preview image only (course-renderer), never a 3D hole.
  const h = manifest && Object.values(manifest.holes).find(x => x.n === n && !x.card);
  if (!h) return null;
  const src = path.join(HOLES, h.dir), files = {};
  try {
    for (const name of Object.keys(h.files).filter(x => !LP.previewOnly(x))) files[name] = path.basename(emit(`holes/${h.dir}/${name}`, fs.readFileSync(path.join(src, name))));
    // Rendered without stills (the course-renderer since 2026-12-16: the featured round drawn live):
    // drawn as a past round's hole is, its sketch at once and the 3D overview painted in the page.
    const live = !Object.keys(files).some(x => x.startsWith('still-'));
    return { dir: `holes/${h.dir}/`, files, data: JSON.parse(fs.readFileSync(path.join(src, 'hole.json'), 'utf8')), ...(live ? { past: true, featured: true } : {}) };
  } catch (e) { console.warn(`build-page: rendered No. ${n} unusable (${e.message}): 2D sketch`); return null; }
}

let firstBaked = null;   // the first 3D hole on the page: its files are preloaded
// Past rounds: their best and worst holes are rendered without stills (course-renderer/render.mjs
// --rounds): scene, heights and maps only. Those files are content addressed, h/<sha 16>.<ext>,
// so a file the next release still needs is never uploaded again (a host can store h/ once and
// serve it across releases). The page shows the hole's pencil sketch at once and paints the 3D
// overview in the browser when the round is shown (rounds.js, hole3d.js still()).
const hFiles = new Set();   // h/ files this release references (h.json, for pruning)
const emitH = (buf, ext) => timed(() => { const name = `${hName(buf)}${ext}`; fs.mkdirSync(path.join(tmp, 'h'), { recursive: true }); fs.writeFileSync(path.join(tmp, 'h', name), buf); hFiles.add(name); return name; });
// A past round's h/ file: when it's in the holes directory, read and named from its content (as
// before fingerprints), with a warning if the manifest's fingerprint disagrees (the file wins: an
// h/ name is never given other content). When it isn't, named from the manifest's fingerprint
// (course-renderer/fingerprint.mjs) and not written: a host that keeps h/ across releases already
// has it (hStored; h.json lists it). null: neither (an older manifest without fingerprints).
const hStored = new Set();
const pastFile = (h, name) => {
  const src = path.join(HOLES, h.dir, name), e = h.fp?.[name], ext = path.extname(name);
  if (fs.existsSync(src)) {
    const got = emitH(timed(() => fs.readFileSync(src)), ext);
    if (e?.h && got !== `${e.h}${ext}`) console.warn(`build-page: WARNING: ${h.dir}/${name} doesn't match its manifest fingerprint (${e.h}); named from its content, ${got}`);
    return got;
  }
  if (!e?.h) return null;
  const out = `${e.h}${ext}`;
  hFiles.add(out); hStored.add(`h/${out}`);
  return out;
};
const pastManifest = r => { try { const m = JSON.parse(fs.readFileSync(path.join(HOLES, `manifest-${r.id}.json`), 'utf8')); return m.round === r.id ? m : null; } catch { return null; } };
const HOLE_FILES = ['hole.json', 'terrain.bin', 'maps.bin'];
function pastHole(r, n) {
  const m = pastManifest(r), h = m && Object.values(m.holes).find(x => x.n === n && !x.card);   // card: a shot-less hole's link-preview image only
  if (!h) return null;
  const src = path.join(HOLES, h.dir), files = {};
  try {
    for (const name of HOLE_FILES) if (!(files[name] = pastFile(h, name))) throw new Error(`no ${name} and no fingerprint for it`);
    // the callouts and vertical factor: from hole.json when it's here, else from the manifest
    const data = fs.existsSync(path.join(src, 'hole.json')) ? timed(() => JSON.parse(fs.readFileSync(path.join(src, 'hole.json'), 'utf8')))
      : Array.isArray(h.page?.notes) ? { notes: h.page.notes, ...(h.page.ex ? { ex: h.page.ex } : {}) } : null;
    if (!data) throw new Error('no hole.json and no page data in the manifest');
    return { dir: 'h/', files, data, past: true };
  } catch (e) { console.warn(`build-page: ${r.id} No. ${n} render unusable (${e.message}): sketch only`); return null; }
}
// Until the shot-based hole match lands, a hole whose shots don't sit on its matched OSM hole is
// drawn as nothing at all: never a wrong hole (golfdata holeMatches; the course-renderer skips it too).
const holeMatches = (r, n) => G.holeMatches(g, r, n);
// Shot-in-hole (data invariant, 2026-12-14): every played hole with shots, in every round, sits
// within G.FIT_M of its matched OSM hole (median swing distance), else it's flagged: the build
// warns, and a flagged best or worst hole is drawn as its sketch, never as a 3D hole or the link
// preview's picture. Never a failure.
const misfit = new Set();   // "<round id> <n>"
{
  const flagged = [];
  for (const r of g.rounds) for (let n = 1; n <= r.holes.length; n++) {
    let f = null; try { f = G.holeFit(g, r, n); } catch (e) { flagged.push(`${r.id} No. ${n}: not checked (${e.message})`); continue; }
    if (f && !f.ok) { misfit.add(`${r.id} ${n}`); flagged.push(`${r.id} No. ${n}: median ${f.median.toFixed(0)} m over ${f.swings} swing(s)`); }
  }
  if (flagged.length) console.warn(`build-page: WARNING: ${flagged.length} hole(s) whose shots sit more than ${G.FIT_M} m from the matched OSM hole (the wrong course?), drawn as sketches:\n${flagged.slice(0, 12).map(x => `  ${x}`).join('\n')}${flagged.length > 12 ? `\n  … and ${flagged.length - 12} more` : ''}`);
}
const fits = (r, n) => !misfit.has(`${r.id} ${n}`);
// An old course map (one OSM way per number, before 2026-12-14) can't tell courses sharing land
// apart; the course-renderer refetches the featured round's, but a past round's may still be one.
{
  const old = [...new Set(g.rounds.filter(r => r.shots?.length).map(r => r.course))].filter(c => { try { const geo = G.courseGeo(c); return geo && !geo.ways; } catch { return false; } });
  if (old.length) console.warn(`build-page: WARNING: old-format course map (no hole ways; the next render of a round there refetches it): ${old.join(', ')}`);
}
const notesHtml = data => (data.notes || []).map(x => `<span class="note${x.left ? ' r' : ''}" data-pt="${x.ax ?? ''},${x.ay ?? ''}" style="left:${((x.left ? x.xr : x.x) * 100).toFixed(2)}%;top:${(x.y * 100).toFixed(2)}%">${x.html}</span>`).join('');   // .r: anchored by its right edge
function holeCard(r, role, n, baked) {
  const st = G.holeStory(g, r, n), rows = G.shotRows(st);
  if (st.noShots) baked = null;   // a hole without shots is its score on the map (charts.holeSketch)
  if (!fits(r, n)) baked = null;   // shots off the matched hole: the sketch, never 3D (misfit above)
  // Each hole's label is its title: "BEST HOLE · NO. 10", then the
  // score in orange beneath: only the score against par ("4 on a par 4").
  // A bogey-free round has no worst hole: its second hole is labelled for that instead.
  const clean = role === 'worst' && r.holes.every((h, i) => !h || h.strokes <= G.pars(g, r)[i]);
  const label = role === 'best' ? 'Best hole' : role === 'worst' ? (clean ? 'Bogey-free' : 'Worst hole') : 'The hole';
  // Only the score against par (no "· triple bogey"), kept whole on one line.
  const score = `<span class="nb">${st.strokes} on a par ${st.par}</span>`;
  const cap = `<figcaption><span class="printed-label">${label} · No. ${n}</span><span class="pen res">${score}</span></figcaption>`;
  const alt = `No. ${n} in watercolour, with the shots drawn in orange: ${rows.map(x => [x[1], x[2], x[3]].filter(Boolean).join(' ')).join('; ')}`;
  const go = `<button class="go3d" type="button" aria-label="Play the flyover of No. ${n}">${PLAYMARK}</button>`;
  if (baked?.past) {
    // No still: the sketch now, the 3D overview painted in the page over it (golf.js for the shown
    // round, rounds.js for another). The shown round's first hole has its 3D data preloaded.
    if (baked.featured) firstBaked ??= baked;
    if (baked.data.ex) exs.push(baked.data.ex);
    return `<figure class="holecard past" data-notes="${(baked.data.notes || []).length}" data-hole="${baked.dir}" data-files="${esc(JSON.stringify(baked.files))}" data-alt="${esc(alt)}">${cap}<div class="shot3d sketchbox">${C.holeSketch(st, g)}<div class="notes">${notesHtml(baked.data)}</div>${go}</div></figure>`;
  }
  if (baked) {
    const lead = !firstBaked;   // the first hole's still: the page's largest paint on every width
    firstBaked ??= baked;
    const f = baked.files, still = (th, w) => `${baked.dir}${f[`still-${th}-${w}.avif`]}`, webp = (th, w) => `${baked.dir}${f[`still-${th}-${w}.webp`]}`;
    // The holes sit side by side at every width (golf.css .pair): each slot is half the width
    // less the page and card padding and the gap (89 px from 1100, 61 from 700, 34 below), at
    // most 531 px (1240 px page). Exact, so a 390 px phone at 3x and a 2x tablet take the 780.
    const set = (fn, th) => `${fn(th, 780)} 780w, ${fn(th, 1200)} 1200w`, sizes = '(min-width: 1240px) 531px, (min-width: 1100px) calc(50vw - 89px), (min-width: 700px) calc(50vw - 61px), calc(50vw - 34px)';
    // Both stills are on the first screen (a phone's too), so they load at once rather than lazily
    // (a lazy image waits for layout, after the whole page has arrived); the first is the LCP and
    // goes first. The 3D preload (preload3d) is low priority; the sky waits for load.
    const load = lead ? 'fetchpriority="high"' : 'loading="eager"';
    const stage = `<div class="shot3d"><picture class="still">
<source media="(prefers-color-scheme: dark)" type="image/avif" srcset="${set(still, 'dark')}" sizes="${sizes}">
<source media="(prefers-color-scheme: dark)" type="image/webp" srcset="${set(webp, 'dark')}" sizes="${sizes}">
<source type="image/avif" srcset="${set(still, 'light')}" sizes="${sizes}">
<img src="${webp('light', 780)}" srcset="${set(webp, 'light')}" sizes="${sizes}" width="780" height="600" ${load} decoding="async" alt="${esc(alt)}"></picture>
<div class="notes">${notesHtml(baked.data)}</div>${go}</div>`;
    if (baked.data.ex) exs.push(baked.data.ex);
    return `<figure class="holecard" data-notes="${(baked.data.notes || []).length}" data-hole="${baked.dir}" data-files="${esc(JSON.stringify(baked.files))}">${cap}${stage}</figure>`;
  }
  return `<figure class="holecard no3d${st.noShots ? ' noshot' : ''}">${cap}<div class="shot3d sketchbox">${C.holeSketch(st, g)}</div></figure>`;
}

// The play mark (no instruction text): a pencil circle and a filled
// triangle, bottom right of the hole. The whole picture is the button.
const PLAYMARK = '<svg class="mark" viewBox="0 0 40 40" aria-hidden="true"><path d="M20.5 4.2c8.6.3 15.6 7.3 15.3 16.1-.3 8.7-7.6 15.4-16.2 15.3C11 35.4 4.3 28.3 4.5 19.8 4.8 11.2 12 3.9 20.9 4.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M16.4 12.4l11.4 7.8-11.7 7.2.3-15z" fill="currentColor" fill-opacity=".8" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
const exs = [];   // vertical exaggeration of the rendered holes, stated in the footer
// The best and worst holes of a round (its section's inner HTML), or '' when there are none to
// show. The card's hole numbers aren't always OSM's, so holes are looked up by their
// OSM match. The featured round uses its rendered stills; any other round its stills-less render.
function holesOf(r, featured) {
  const geoR = G.courseGeo(r.course); if (!geoR) return '';
  const bwR = G.bestWorst(g, r); if (!bwR) return '';
  // A hole with shots is drawn only where they sit on its matched OSM hole (never a wrong hole); a
  // hole without shots is its score on the map.
  const ok = n => { if (!geoR.holes[G.osmRef(g, r, n)]) return false; const st = G.holeStory(g, r, n); return !!st && (st.noShots || featured || holeMatches(r, n)); };
  const bk = n => featured ? bakedHole(n) : pastHole(r, n);
  const roles = bwR.same ? [['one', bwR.best]] : [['best', bwR.best], ...(bwR.worst ? [['worst', bwR.worst]] : [])];
  const shown = roles.filter(([, n]) => ok(n));
  if (!shown.length || (featured && !ok(roles[0][1]))) return '';
  const cards = shown.map(([role, n]) => holeCard(r, role, n, bk(n))).join('');
  const same = bwR.same ? `<p class="single-note">${bwR.allD === 0 ? 'all pars, no drama' : `every hole a ${G.RESULT[bwR.allD]?.toLowerCase() || 'match'}, no drama`}</p>` : '';
  return `<h2 class="vh">${bwR.same ? 'The hole of the round' : 'Best and worst holes'}</h2>${same}<div class="pair">${cards}</div>`;
}
const holesInner = (() => { try { return holesOf(round, true); } catch (e) { console.warn(`build-page: WARNING: ${round.id}: holes left out (${e.message})`); return ''; } })();
const holesBlock = `<section class="block holes"${holesInner ? '' : ' hidden'}>${holesInner}
</section>`;
// The traced round is gone: the header (option D) has no map.
// Tiles fill whole rows (never a dangling row): with 3 columns (phones, tablets) and 5
// (desktop), the first tiles span two columns until the last row is full.
// The Earliest tee sunrise: two baked watercolour sprites (make-sky.mjs), light and dark.
const sky = Object.fromEntries(['light', 'dark'].map(t => [t, emit(`sky-${t}.webp`, fs.readFileSync(path.join(HERE, `assets/sky-${t}.webp`)))]));
// Past years: every year with a round can be shown. The current year is in the
// page; each past year's charts and tiles are a fragment (year-<y>.<hash>.html) that golf.js
// fetches on intent and swaps in, slot by slot (src/years.js). Every year shows the same slots: a
// slot any year fills is kept in every year, empty where that year lacks the data (charts.mjs
// tiles), so the grid never changes between years and a switch never moves a tile.
const variants = (fn, a, b) => `<div class="v-n">${fn(...a)}</div><div class="v-w">${fn(...b)}</div>`;
const yearsAll = G.years(g), yearData = Object.fromEntries(yearsAll.map(Y => [Y, G.year(g, Y)]));
// Misses by club: the groups any year has, in the mapper's order, so each keeps its place.
const groupKeys = [...new Set(yearsAll.flatMap(Y => (G.yearDispersion(g, Y)?.groups || []).map(gr => gr.key)))];
const tilesBy = Object.fromEntries(yearsAll.map(Y => [Y, C.tiles(g, yearData[Y], { sky, groupKeys })]));
const slotKeys = new Set(yearsAll.flatMap(Y => tilesBy[Y].filter(t => !t[3]?.empty).map(t => t[3].key)));
for (const Y of yearsAll) tilesBy[Y] = tilesBy[Y].filter(t => slotKeys.has(t[3].key));
const tileList = tilesBy[year.year];
// Cells each tile takes: a wide tile (misses by club) is the whole row on phones, two from 640 px. The first ordinary tiles
// widen until the cells fill whole rows (3 columns on phones, 5 from 640 px).
// On phones (3 columns) the wide tile takes the whole row so its four groups have room.
// The same slots every year, so the same spans.
const baseCells = c => tileList.reduce((a, t) => a + (t[3]?.wide ? (c === 3 ? 3 : 2) : 1), 0);
const spanFor = c => (c - baseCells(c) % c) % c;   // how many ordinary tiles must be double-width
// On phones two to four double-width tiles (as before the Rounds tile left:
// the phone tiles stay as roomy): fewer than two get three more, which still fill whole rows,
// but only while each double-width tile keeps a single-width one to share its row. With few tiles
// (a short example file), three more would leave each alone with an empty cell beside it.
const ordinal = []; tileList.forEach((t, i) => { if (!t[3]?.wide) ordinal.push(i); });
const span3 = (() => { let n = spanFor(3); while (n < 2 && n + 3 <= ordinal.length - (n + 3)) n += 3; return n; })();
const spanClass = i => { const k = ordinal.indexOf(i); return k < 0 ? ' wide' : (k < span3 ? ' w3' : '') + (k < spanFor(5) ? ' w5' : ''); };
const tilesHtml = Y => tilesBy[Y].map(([lab, svg, mc, o], i) => `<figure class="tile${spanClass(i)}${o.empty ? ' empty' : ''}" data-slot="${o.key}" style="--mc: var(--m-${mc || 'blue'})"><figcaption class="printed-label">${esc(lab)}</figcaption>${svg}</figure>`).join('');
// The ring's legend only in a year with a ringed round (a new best against all history); a year
// without one keeps it invisible (and unread), so the caption row is the same height every year.
// The year's round count, in the Every round caption (option A: the Rounds tile
// of "in numbers" folded in here): "23 rounds (5 nine-hole, 2 unfinished)".
const roundsNote = Y => {
  const y = yearData[Y], n = y.rounds.length, aside = [y.nine.length ? `${y.nine.length} nine-hole` : '', y.partial?.length ? `${y.partial.length} unfinished` : ''].filter(Boolean).join(', ');
  // (on phones the aside and the ring's legend take a second line: .br, golf.css)
  return `<span class="rn"><b>${n}</b> round${n === 1 ? '' : 's'}</span><b class="br"></b><i class="rn-aside">${aside ? `(${aside})` : ''}</i>`;
};
const ringLegend = Y => `<span class="legend"${G.newBests(yearData[Y]).length ? '' : ' style="visibility:hidden" aria-hidden="true"'}>◯ ringed: a new best</span>`;
// Without a handicap (golf.json's handicap is optional) the year has the rounds chart only.
const chartsHtml = Y => `${g.handicap ? `<figure class="tile wide" data-slot="hcp" style="--mc: var(--m-blue)"><figcaption class="printed-label">Handicap index</figcaption>${variants((w, h) => C.handicapChart(g, w, h, Y), [342, 124], [540, 170])}</figure>
  ` : ''}<figure class="tile wide" data-slot="every" style="--mc: var(--m-blue)"><figcaption class="printed-label rnc"><span>Every round</span>${roundsNote(Y)}${ringLegend(Y)}</figcaption>${variants((w, h) => C.roundsChart(g, yearData[Y], w, h), [342, 124], [540, 170])}</figure>`;
const yearSum = Y => `${Y}: ${yearData[Y].rounds.length} round${yearData[Y].rounds.length === 1 ? '' : 's'}`;
const fragments = {};   // year -> file name
for (const Y of yearsAll) if (Y !== year.year) fragments[Y] = emit(`year-${Y}.html`, Buffer.from(`<div data-year="${Y}">${chartsHtml(Y)}\n${tilesHtml(Y)}</div>\n`));
// The sticky year bar (2026-12-15): "The year" and its switcher (.yh) stay at the top of the
// screen while the charts and "<year>, in numbers" scroll under them, so "<year>, in numbers" sits
// inside the year's section: a sticky box sticks only within its parent (golf.css .yh).
// The switcher (option A): the years in pencil just after "The year", the
// shown one ringed in orange; links (?year=) that work without the script, which animates them.
const RING = `<span class="ys-ring" aria-hidden="true"><svg viewBox="0 0 58 30"><g class="pen">${C.pencil(7700).ellipse(29, 15, 26, 11.5, { stroke: 'var(--accent)', w: 1.7 })}</g></svg></span>`;
const switcher = yearsAll.length < 2 ? '' : `<nav class="ys" aria-label="Year" data-js="./${yearsJs}">${yearsAll.map(Y => `<a href="${Y === year.year ? './' : `?year=${Y}`}" data-year="${Y}"${fragments[Y] ? ` data-src="${fragments[Y]}"` : ''} data-sum="${esc(yearSum(Y))}"${Y === year.year ? ' aria-current="page"' : ''}>${Y === year.year ? RING : ''}<span>${Y}</span></a>`).join('')}</nav><p class="vh" aria-live="polite" id="ys-said"></p>`;

// Past rounds: the Round column steps through every round with two small
// arrow buttons after its label. Each other round is a fragment, round-<id>.<hash>.html, holding
// what follows the round: the Score cell, the Round cell's course, date and tee time (and the
// clock's start), the scorecard, and the best and worst holes. rounds.js fetches them on intent.
const teeName = t => t.toLowerCase().replace(/\s*tees?$/, '');   // tees as just their colour ("white"), so the cell stays one line
const sign = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v);
const thisYear = G.local(G.latestRound(g).start).y;
const dateOf = r => { const L = G.local(r.start); return L.y === thisYear ? L.long : `${L.long.replace(/^\w+, /, '')}, ${L.y}`; };   // another year: "Dec 11, 2025" (no weekday: fits 360 px)
// A header name that fits: "The Hills at Sample Ranch" is written "Hills at Sample Ranch" (the
// cell also shrinks a long name, golf.js fitWhere).
const headName = c => (c.short || c.name).replace(/^The\s+/, '');
const scoreCell = r => {
  const s2 = C.scorecard(g, r, first), tees = r.tees || g.courses[r.course].tees || '';
  const best = G.is18(r) && !s2.thru && G.year(g, G.local(r.start).y).best === r;
  return `<span class="hd-score">${s2.ring}<span class="pen hd-big">${s2.total}</span></span><span class="hd-note">${s2.thru ? `<span class="hd-thru">thru ${s2.thru}</span> · ` : ''}<span class="hd-over">${sign(s2.over)}</span>${tees && !s2.thru ? `<span class="hd-tees"> · ${esc(teeName(tees))}</span>` : ''}${best ? '<span class="hd-best"> · best of the year</span>' : ''}</span>`;
};
const whereCell = r => { const L = G.local(r.start), name = headName(g.courses[r.course]); return `<span class="pen hd-where" style="--n:${[...name].length}">${esc(name)}</span><span class="hd-note hd-when"><span class="hd-date">${esc(dateOf(r))}</span>${r.timeUnknown ? '' : ` · <span class="hd-tee">${esc(G.clock(L.h, L.mi))}</span>`}</span>`; };   // a date-only round (timeUnknown) shows no tee time
const shownAt = g.rounds.indexOf(round);
const roundLabel = r => { const L = G.local(r.start); return `${headName(g.courses[r.course])}, ${L.long.replace(/^\w+, /, '')}${L.y === thisYear ? '' : `, ${L.y}`}`; };
const roundFiles = {};   // round id -> fragment file
const roundsText = [];   // their text, for the hand font's subset
// One round's bad data (a stale course map, an odd hole) never fails the page: that round's
// holes, or the whole fragment but its course and date, are left out with a warning.
const pastHoles = r => { try { return holesOf(r, false); } catch (e) { console.warn(`build-page: WARNING: ${r.id}: holes left out (${e.message})`); return ''; } };
const safe = (r, what, fn) => { try { return fn(); } catch (e) { console.warn(`build-page: WARNING: ${r.id}: ${what} left out (${e.message})`); return ''; } };
for (const r of g.rounds) {
  if (r === round) continue;
  const s2 = safe(r, 'scorecard', () => C.scorecard(g, r, first)) || { wide: '', split: '' }, holes = pastHoles(r);
  const frag = `<div data-round="${esc(r.id)}" data-last="${esc(r.end || r.start)}">
<div data-part="score">${safe(r, 'score', () => scoreCell(r))}</div>
<div data-part="where">${safe(r, 'course and date', () => whereCell(r))}</div>
<div data-part="card"><div class="sc-wide">${s2.wide}</div><div class="sc-split">${s2.split}</div></div>
<div data-part="holes">${holes}</div>
</div>
`;
  roundsText.push(frag);
  roundFiles[r.id] = emit(`round-${r.id}.html`, Buffer.from(frag));
}
// The index rounds.js reads: every round in order, its label, what the live region says, and its fragment.
const roundsIndex = { at: shownAt, rounds: g.rounds.map(r => ({ id: r.id, label: roundLabel(r), said: `${roundLabel(r)}: ${G.total(r)}${G.holesNote(r)}`, src: roundFiles[r.id] || null, last: r === round ? null : r.end || r.start })) };
const roundsJson = emit('rounds.json', Buffer.from(JSON.stringify(roundsIndex)));
// The arrow buttons: one SVG each, the outline and the chevron in one 16-unit viewBox (so they
// snap to pixels together), the chevron centred on (8, 8) and nudged 0.15 px toward its point
// (optically centred: the ink's centroid on the box's centre).
const NUDGE = .15 * 16 / 14;   // px in viewBox units (the box is drawn 14 px wide)
const arrow = dir => { const x = v => +((dir < 0 ? v : 16 - v) + NUDGE * dir).toFixed(3), k = dir < 0 ? 1 : -1;
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><rect x=".7" y=".8" width="14.6" height="14.4" rx="3.6" transform="rotate(${dir > 0 ? .9 : -1} 8 8)"/><path d="M${x(9.35)} 5.1C${x(8.45)} 6.05 ${x(7.6)} 6.95 ${x(6.65)} 8c${k * .95} 1.05 ${k * 1.8} 1.95 ${k * 2.7} 2.9"/></svg>`; };
const stepLabel = (dir, i) => { const t = g.rounds[i + dir]; return t ? `${dir < 0 ? 'Earlier' : 'Later'} round: ${roundLabel(t)}` : dir < 0 ? 'Earlier round: none, this is the first' : 'Later round: none, this is the latest'; };
const stepBtn = dir => `<button class="rp-b" type="button" data-step="${dir}" aria-label="${esc(stepLabel(dir, shownAt))}"${g.rounds[shownAt + dir] ? '' : ' aria-disabled="true"'}>${arrow(dir)}</button>`;
const picker = g.rounds.length < 2 ? '' : `<span class="rp" role="group" aria-label="Rounds" data-js="./${roundsJs}" data-index="./${roundsJson}">${stepBtn(-1)}${stepBtn(1)}</span>`;

const exNote = exs.length ? ` (heights ×${Math.max(...exs).toFixed(1)})` : '';
const hcp = g.handicap;
const placeholder = g.placeholder ? '<p class="above"><span class="stamp">Placeholder data</span></p>'
  : g.rounds.some(r => r.source === 'reconstructed') ? '<p class="above"><span class="stamp">Real scores · illustrative shots</span></p>' : '';
// The clock counts from the shown round's end: the page opens on the featured
// round (the latest with shots), which may be older than the newest round; the picker reaches the rest.
const lastISO = G.roundEnd(round);
// The header: Index | Round | Score. The Round column is the shown round's
// course, date and tee time, and the live clock; Score is its total, over par and tees ("thru 16"
// for a partial round). rounds.js swaps both for another round.
// The title: "Sam's golf season – 2026", no subtitle; its year follows the
// year switch (years.js, every .yr-n). Plain text, read aloud with the dash as a pause (a hidden
// comma came out "season , 2026": Chrome spaces around the absolutely positioned span).
// The site's optional repository link (site.mjs repoLink): a centred colophon under the credits,
// "Made with Season Sketch" in the bio text colour, "Season Sketch" pen-underlined, and GitHub's mark
// (Octicons mark-github-24, unmodified, solid, in currentColor: the ink, never recoloured) between
// two pencil dashes, one link with a 44 px tap target. golf.css .colo.
const GH_MARK = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true" focusable="false"><path d="M10.226 17.284c-2.965-.36-5.054-2.493-5.054-5.256 0-1.123.404-2.336 1.078-3.144-.292-.741-.247-2.314.09-2.965.898-.112 2.111.36 2.83 1.01.853-.269 1.752-.404 2.853-.404 1.1 0 1.999.135 2.807.382.696-.629 1.932-1.1 2.83-.988.315.606.36 2.179.067 2.942.72.854 1.101 2 1.101 3.167 0 2.763-2.089 4.852-5.098 5.234.763.494 1.28 1.572 1.28 2.807v2.336c0 .674.561 1.056 1.235.786 4.066-1.55 7.255-5.615 7.255-10.646C23.5 6.188 18.334 1 11.978 1 5.62 1 .5 6.188.5 12.545c0 4.986 3.167 9.12 7.435 10.669.606.225 1.19-.18 1.19-.786V20.63a2.9 2.9 0 0 1-1.078.224c-1.483 0-2.359-.808-2.987-2.313-.247-.607-.517-.966-1.034-1.033-.27-.023-.359-.135-.359-.27 0-.27.45-.471.898-.471.652 0 1.213.404 1.797 1.235.45.651.921.943 1.483.943.561 0 .92-.202 1.437-.719.382-.381.674-.718.944-.943"/></svg>';
const repoHtml = repo ? `<p class="colo"><a class="repo" href="${esc(repo.url)}" rel="noopener" aria-label="Made with ${esc(repo.label)}" title="${esc(repo.label)}"><span class="colo-t">Made with <span class="colo-u">Season Sketch</span></span>${GH_MARK}</a></p>` : '';
const body = `<div class="page">
${placeholder}
<article class="card">
<header class="head hd">
  <h1 class="pen hd-t">${esc(first)}'s golf season – <span class="yr-n">${year.year}</span></h1>
  <dl class="hd-strip${hcp ? '' : ' no-idx'}">
    ${hcp ? `<div><dt class="printed-label">Index</dt><dd><span class="pen hd-big hd-idx">${hcp.index.toFixed(1)}</span>${hcp.previous != null && hcp.previous !== hcp.index ? `<span class="hd-note">was ${hcp.previous.toFixed(1)}</span>` : ''}</dd></div>` : ''}
    <div class="hd-w"><dt class="printed-label rl"><span class="rl-t">Round</span>${picker}</dt><dd>${whereCell(round)}<p class="hd-line"><svg class="pv" viewBox="0 0 200 22" data-size="15" data-base="17" data-gap="4" data-last="${esc(lastISO)}" aria-hidden="true"></svg><span class="vh pv-text">${esc(G.local(lastISO).long)}</span></p></dd></div>
    <div class="hd-s"><dt class="printed-label">Score</dt><dd>${scoreCell(round)}</dd></div>
  </dl>
  <p class="vh" aria-live="polite" id="rp-said"></p>
</header>
<section class="block scorecard">
  <div class="sc-wide">${sc.wide}</div><div class="sc-split">${sc.split}</div>
</section>
${holesBlock}
<section class="block year" data-current="${year.year}"><div class="yh"><h2 class="printed-h">The year</h2>${switcher}</div><div class="year-grid${g.handicap ? '' : ' solo'}">
  ${chartsHtml(year.year)}
</div>
<section class="block numbers"><h2 class="printed-h"><span class="yr-n">${year.year}</span>, in numbers</h2><div class="tiles">${tilesHtml(year.year)}</div></section>
</section>
<footer class="tear"><div class="perf"></div><p class="printed-note credits">${g.placeholder ? 'Placeholder scores, shots and stats · ' : ''}${S.roundsCredit(g) ? S.roundsCredit(g) + ' · ' : ''}Map: © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> (ODbL) · Elevation: USGS 3DEP${exNote} · Imagery: USDA NAIP · Tree species: GBIF.org (CC0, CC BY 4.0) · Fonts: Kalam, EMS Tech (OFL) · <a href="licenses.txt">Licences</a></p>${repoHtml}</footer>
</article>
</div>`;

lap('charts, sketches, holes and round fragments');

// Handwriting font: only the glyphs this page uses (pencil text in the HTML and the 3D notes).
// All the page's text is hand-lettered now: subset to basic Latin plus what the page uses.
const handText = [body, ...Object.keys(fragments).map(Y => chartsHtml(+Y) + tilesHtml(+Y)), ...roundsText].join(' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&') + ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_abcdefghijklmnopqrstuvwxyz{|}~·…–—’“”°×↑←'
  + '+1 drop re-tee lost ball OB slice! hook! fade draw into the trees right left rough water bunker 0123456789';
// Both weights get the same letters: either can be used anywhere (a note, a cell, a tile).
const handChars = [...new Set(handText.replace(/&amp;/g, '&') + ' ')].join('');
const handFonts = {};
for (const f of FACES) handFonts[f.weight] = emit(`${f.name}.woff2`, await subsetFont(fs.readFileSync(path.join(HERE, f.file)), handChars, { targetFormat: 'woff2' }));
// Rules marked "no handicap" are for a page without a handicap (golf.json's is optional); a page
// with one leaves them out.
const css = fs.readFileSync(path.join(HERE, 'src/golf.css'), 'utf8').replace(/^.*\/\* no handicap:.*\*\/\n/gm, m => g.handicap ? '' : m).replace('__HAND_FACES__', faceCss(f => handFonts[f.weight])).replace(/__PAPER_(LIGHT|DARK)__/g, (m, t) => `url(data:image/webp;base64,${fs.readFileSync(path.join(HERE, `assets/paper-${t.toLowerCase()}.webp`)).toString('base64')})`).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s*\n\s*/g, '\n');
lap('fonts (subset) and css');

// Time to 3D ("as fast as possible"): at the first paint, fetch three.js and
// the first hole's data (scene, heights and the ground's maps; the page paints the ground itself)
// at low priority. Starting them from the head cost first paint about a second on Slow 4G. Save-Data
// and slow connections fetch nothing (they get the 3D on a tap).
// A shared ?year= link (or a reload) opens on that year: the head fetches its fragment at once and
// keeps the year's charts and tiles hidden until golf.js has swapped it in (at most 3 s; then the
// current year shows). An unknown year is ignored (golf.js drops it from the URL).
function yearHead() {
  return `(()=>{const y=new URLSearchParams(location.search).get('year'),F=${JSON.stringify(Object.fromEntries(Object.entries(fragments).map(([k, v]) => [k, './' + v])))};`
    + `if(!y||!F[y])return;const d=document,l=d.createElement('link');l.rel='preload';l.as='fetch';l.crossOrigin='anonymous';l.href=F[y];l.fetchPriority='high';d.head.append(l);`
    + `const m=d.createElement('link');m.rel='modulepreload';m.href=${JSON.stringify('./' + yearsJs)};d.head.append(m);`
    + `d.documentElement.classList.add('yr-wait');setTimeout(()=>d.documentElement.classList.remove('yr-wait'),3000)})()`;
}
function preload3d(h) {
  const f = h.files, pick = [f['hole.json'], f['terrain.bin'], f['maps.bin']];
  return `(()=>{const c=navigator.connection;if(c&&(c.saveData||/(^|-)2g|3g/.test(c.effectiveType||'')))return;`
    + `const d=document,add=(u,m)=>{const l=d.createElement('link');l.rel=m?'modulepreload':'preload';if(!m){l.as='fetch';l.crossOrigin='anonymous'}l.href=u;l.fetchPriority='low';d.head.append(l)};`
    + `const F=${JSON.stringify(pick)},D=${JSON.stringify('./' + h.dir)};`
    // only where the 3D can run (review S3): WebGL and DecompressionStream, as golf.js checks
    + `const ok=()=>{try{const c=d.createElement('canvas'),x=c.getContext('webgl2')||c.getContext('webgl');x?.getExtension('WEBGL_lose_context')?.loseContext();return !!x&&'DecompressionStream' in window}catch{return false}};`
    + `const go=()=>{if(!ok())return;add(${JSON.stringify('./' + hole3dJs)},1);for(const u of F)add(D+u)};`
    // after the first paint, so on a slow link they never hold up the page itself. (Waiting for
    // load instead was tried, 2026-12-14: on the preview at Fast 4G the first live hole came
    // 0.2-0.8 s later and a tap at load took 1.1 s instead of 0.5 s. The stills go first anyway:
    // they're fetchpriority high, these low.)
    + `try{new PerformanceObserver((l,o)=>{o.disconnect();go()}).observe({type:'paint',buffered:true})}catch{addEventListener('load',go)}})()`;
}
// .js from the head, not only from golf.js: the clock's line (html:not(.js) svg.pv) then has its
// height from the first paint, instead of pushing the page down when golf.js arrives (CLS).
// The Earliest tee sunrise sprites (golf.css .sky) wait until the page has loaded (the first
// screen's stills, the LCP, come first), then load at idle (not while a tapped hole is loading),
// or sooner if the tile comes within half a screen: .lz holds them back, .near lets them load.
// Without IntersectionObserver (or without scripts) they load with the page. At idle, .lz itself
// goes too, so a sky added later (another year's tiles swapped in) isn't held back.
const LAZY_SKY = `if('IntersectionObserver' in window){const d=document;d.documentElement.classList.add('lz');`
  + `d.addEventListener('DOMContentLoaded',()=>{const S=[...d.querySelectorAll('.sky')],near=s=>s.classList.add('near'),`
  + `io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting){near(e.target);io.unobserve(e.target)}},{rootMargin:'50% 0px'});`
  + `for(const s of S)io.observe(s);`
  + `addEventListener('load',()=>{const all=()=>{if(d.querySelector('.holecard.loading'))return setTimeout(all,500);io.disconnect();d.documentElement.classList.remove('lz');S.forEach(near)};'requestIdleCallback' in window?requestIdleCallback(all,{timeout:1000}):setTimeout(all,200)},{once:true})})}`;
// The link preview's image and flyover clip (lib/linkpreview.mjs): release files named only in
// the <head> tags, never loaded by the page.
const og = (() => {
  const ph = LP.previewHole(manifest), out = { image: null, video: null };
  if (!ph) return out;
  if (!fits(round, ph.n)) { console.warn(`build-page: WARNING: no link preview image: No. ${ph.n}'s shots sit off its matched hole`); return out; }
  const file = name => fs.readFileSync(path.join(HOLES, ph.dir, name));
  try {
    out.image = { path: emit(`holes/${ph.dir}/${LP.OG_IMAGE}`, file(LP.OG_IMAGE)), width: 1200, height: 630,
      alt: LP.imageAlt(g, round, ph.n, ph === manifest.holes.worst ? 'worst' : 'best', !!ph.card) };
  } catch (e) { console.warn(`build-page: no link preview image (${e.message})`); return out; }
  try {
    if (ph.files[LP.OG_VIDEO]) { const buf = file(LP.OG_VIDEO); out.video = { path: emit(`holes/${ph.dir}/${LP.OG_VIDEO}`, buf), ...LP.mp4Size(buf) }; }
  } catch (e) { console.warn(`build-page: no link preview clip (${e.message})`); }
  return out;
})();
// A shared link's own preview (the link preview video is the worst shot
// for that round's course): og.json holds a <head> block per round (?round=<id>) and per year
// (?year=<y>), which the golf Worker swaps in for the page's own block (LP.OG_START..OG_END). A
// past round's image and clip (course-renderer/render.mjs --past) are content addressed, h/<sha 16>.jpg|mp4, so each
// goes up once (job.py) like its hole data. A round without its own image yet shows the featured
// one (with that image's own alt), under its own text.
const ogFiles = new Set();   // og files og.json names (checked below like the page's)
function previewOf(r) {
  if (r === round) return og;
  const m = pastManifest(r), ph = LP.previewHole(m), out = { image: null, video: null };
  if (!ph || !fits(r, ph.n)) return out;
  try {
    const img = pastFile(ph, LP.OG_IMAGE);
    if (!img) throw new Error(`no ${LP.OG_IMAGE} and no fingerprint for it`);
    out.image = { path: `h/${img}`, width: 1200, height: 630,
      alt: LP.imageAlt(g, r, ph.n, ph === m.holes.worst ? 'worst' : 'best', !!ph.card) };
    if (ph.files[LP.OG_VIDEO]) {
      const local = path.join(HOLES, ph.dir, LP.OG_VIDEO), size = fs.existsSync(local) ? timed(() => LP.mp4Size(fs.readFileSync(local))) : ph.page?.clip;
      const vid = size && pastFile(ph, LP.OG_VIDEO);
      if (vid) out.video = { path: `h/${vid}`, width: size.width, height: size.height };
      else throw new Error(`no ${LP.OG_VIDEO} and no fingerprint or size for it`);
    }
  } catch (e) { console.warn(`build-page: ${r.id}: no link preview of its own (${e.message})`); return { image: null, video: null }; }
  return out;
}
const ogJson = { rounds: {}, years: {} };
{
  const previews = new Map(g.rounds.map(r => [r, previewOf(r)]));
  const own = r => previews.get(r)?.image ? previews.get(r) : og;
  for (const [r] of previews) {
    try { ogJson.rounds[r.id] = LP.headTags({ title: LP.title(g), description: LP.roundLine(g, r), ...own(r), query: `?round=${encodeURIComponent(r.id)}` }); }
    catch (e) { console.warn(`build-page: ${r.id}: no link preview tags (${e.message})`); }
  }
  for (const Y of yearsAll) {
    const R = LP.yearRound(g, Y, r => !!previews.get(r)?.image);
    try { ogJson.years[Y] = LP.headTags({ title: LP.title(g), description: LP.statsLine(g, { year: Y, round: R }), ...(R ? own(R) : og), query: `?year=${Y}` }); }
    catch (e) { console.warn(`build-page: ${Y}: no link preview tags (${e.message})`); }
  }
  for (const p of previews.values()) for (const x of [p.image, p.video]) if (x) ogFiles.add(x.path);
  const n = [...previews.values()].filter(p => p !== og && p.image).length, v = [...previews.values()].filter(p => p !== og && p.video).length;
  console.log(`build-page: link previews: ${n} past rounds with their own image (${v} with a clip) of ${g.rounds.length - 1}`);
}
const html = `<!doctype html>
<html lang="en" data-release="${esc(g.updated)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#efe9dc" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0a09" media="(prefers-color-scheme: dark)">
${LP.OG_START}
${LP.headTags({ title: LP.title(g), description: LP.statsLine(g), ...og })}
${LP.OG_END}
${S.favicon() ? `<link rel="icon" href="${S.favicon()}" type="image/svg+xml">` : ''}
${FACES.map(f => `<link rel="preload" href="${handFonts[f.weight]}" as="font" type="font/woff2" crossorigin>`).join('\n')}
<style>${css}</style>
<script type="module" src="${golfJs}"></script>
${yearsAll.length > 1 ? `<script>${yearHead()}</script>` : ''}
<script>document.documentElement.classList.add('js');${g.rounds.length > 1 ? "if(/[?&]round=/.test(location.search)){const d=document.documentElement;d.classList.add('rd-wait');setTimeout(()=>d.classList.remove('rd-wait'),3000)}" : ''}${LAZY_SKY}</script>
<script>if(!matchMedia('(prefers-reduced-motion: reduce)').matches&&'IntersectionObserver' in window){document.documentElement.classList.add('drawin');setTimeout(()=>{if(!document.documentElement.dataset.drawin)document.querySelectorAll('svg.chart,svg.tile-svg,.sc').forEach(t=>t.classList.add('drawn'))},3000)}</script>
${firstBaked ? `<script>${preload3d(firstBaked)}</script>` : ''}
</head>
<body data-hole3d="./${hole3dJs}">
${body}
</body>
</html>
`;
lap('link previews and index.html');
fs.writeFileSync(path.join(tmp, 'index.html'), html);
// The published golf.json: only the shown round keeps its shots (the first load fetches it for the
// clock, so it stays small); past rounds' shots ship only inside their rendered holes (h/).
{
  const pub = g.rounds.some(r => r !== round && r.shots) ? Buffer.from(JSON.stringify({ ...g, rounds: g.rounds.map(r => r === round || !r.shots ? r : (({ shots, ...rest }) => rest)(r)) })) : raw;
  // Invariant (2026-12-14): what is published carries shots on the featured round only, and that
  // round keeps all of its own. A failure here is a build bug: the build fails (the job keeps the
  // last good page) rather than publish every round's GPS.
  const P = JSON.parse(pub), withShots = P.rounds.filter(r => r.shots?.length).map(r => r.id), fid = G.featuredRound(P)?.id;
  if (fid !== round.id) fail(`published golf.json features ${fid}, the page ${round.id}`);
  if (withShots.some(id => id !== round.id)) fail(`published golf.json has shots on ${withShots.filter(id => id !== round.id).join(', ')}, not only the featured ${round.id}`);
  if ((P.rounds.find(r => r.id === round.id)?.shots?.length || 0) !== (round.shots?.length || 0)) fail(`published golf.json lost shots of the featured ${round.id}`);
  fs.writeFileSync(path.join(tmp, 'golf.json'), pub);
}
fs.writeFileSync(path.join(tmp, 'og.json'), JSON.stringify(ogJson));   // per-round and per-year link previews, for a host that serves ?round= and ?year= links
// h.json: the h/ files this page uses, for a host that keeps rendered files across releases and
// prunes the rest. Host-only, so a user's own build (GOLF_NO_HOST_FILES) leaves it out.
if (!process.env.GOLF_NO_HOST_FILES) fs.writeFileSync(path.join(tmp, 'h.json'), JSON.stringify([...hFiles].sort()));

// ---------- 4. validate, then swap ----------
const refs = new Set();
// An absolute http(s) link (any case, commas and all) is never a local file: skip it before
// splitting srcset-style lists on commas.
for (const m of html.matchAll(/(?:src|href|srcset|data-hole3d|data-js)="([^"]+)"/g)) { if (/^\s*https?:/i.test(m[1])) continue; for (const part of m[1].split(',')) { const u = part.trim().split(/\s+/)[0]; if (u && !/^(https?:|\/|#|data:|\?)/i.test(u)) refs.add(u.replace(/^\.\//, '')); } }
for (const m of html.matchAll(/--sky-[a-z]+:url\(([^)]+)\)/g)) refs.add(m[1]);   // the sunrise sprites
for (const m of html.matchAll(/data-hole="([^"]+)" data-files="([^"]+)"/g)) for (const f of Object.values(JSON.parse(m[2].replace(/&quot;/g, '"')))) refs.add(m[1] + f);
for (const f of Object.values(roundFiles)) for (const m of fs.readFileSync(path.join(tmp, f), 'utf8').matchAll(/data-hole="([^"]+)" data-files="([^"]+)"/g)) for (const x of Object.values(JSON.parse(m[2].replace(/&quot;/g, '"')))) refs.add(m[1] + x);
for (const r of roundsIndex.rounds) if (r.src) refs.add(r.src);
for (const f of ogFiles) refs.add(f);
// Past rounds' h/ files named from their manifests' fingerprints but not here are the host's
// (hStored above), so they're not looked for.
const missing = [...refs].filter(u => !hStored.has(u) && !fs.existsSync(path.join(tmp, u)));
if (hStored.size) console.log(`build-page: ${hStored.size} past rounds' h/ files named from their manifests, not in this build (the host keeps them)`);
if (missing.length) fail(`missing assets: ${missing.join(', ')}`);

const old = `${OUT}.old-${process.pid}`;
if (fs.existsSync(OUT)) fs.renameSync(OUT, old);
fs.renameSync(tmp, OUT);
fs.rmSync(old, { recursive: true, force: true });
lap('write (golf.json, og.json, h.json), validate and swap');
timing.steps.splice(1, 0, ['fingerprinting (past rounds\' h/ files)', timing.fp]);
for (const [name, ms] of timing.steps) console.log(`build-page: timing: ${name} ${(ms / 1000).toFixed(2)} s`);
console.log(`build-page: timing: total ${(performance.now() / 1000).toFixed(2)} s`);
const size = f => fs.statSync(path.join(OUT, f)).size;
console.log(`build-page: ${path.relative(process.cwd(), OUT) || OUT}/index.html ${(size('index.html') / 1024).toFixed(0)} KB, ${golfJs} ${(size(golfJs) / 1024).toFixed(1)} KB, ${FACES.map(f => `${handFonts[f.weight]} ${(size(handFonts[f.weight]) / 1024).toFixed(1)} KB`).join(', ')}, ${refs.size} assets checked`);
