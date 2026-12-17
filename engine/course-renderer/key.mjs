// The course-renderer's keys: when a round or a hole has to be rendered again. A render is redone
// only when its declared inputs (inputs.mjs) or the output code (deps.json codeHash) change.
//
// - round key (a past round's manifest `src`): its declared golf.json inputs, the content hashes
//   (sha256) of the declared course files it reads (courseInputs: the course's map, trees,
//   buildings, water and species prior, and its best and worst holes' elevation and imagery),
//   codeHash and RENDER_ENV. An edited course seed or a refetched map re-renders the rounds on that
//   course, and only those. The file hashes come from hashOf(slug, name): by default the local
//   course cache and seeds; a host can pass its own (its archive lists each file's sha256).
// - hole key (a hole folder's `key` file): the hole's full input (prepare.mjs, which includes what
//   it took from the course files) + codeHash + RENDER_ENV + the options it was rendered with
//   (prepare.mjs holeOptions, without the clip's time budget and the debug views).
// - card key: the card's own HTML and RENDER_ENV (chrome.mjs), not codeHash.
//
// Before 2026-12-16 the keys hashed 13 whole files' bytes (lib/bakekey.mjs toolHash), so any edit,
// even a comment, re-rendered every round. Manifests and folders keyed that way are accepted as they
// are while the output code is still the code proved to render the same bytes as the last
// release that used those keys (MIGRATED_CODE), and are rewritten with the new keys on the way;
// any output-code change after that re-renders them, as it should. Only manifests are rewritten
// in bulk (render-past); a hole folder's key file keeps its old form until its round renders
// again, so the legacy rule may only be dropped together with a codeHash change (which re-renders
// everything anyway).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as G from '../lib/golfdata.mjs';
import { renderInput, canonical } from './inputs.mjs';
import { codeHash as readCodeHash } from './deps.mjs';
import { RENDER_ENV } from './chrome.mjs';

const sha1 = s => crypto.createHash('sha1').update(s).digest('hex');
export const codeHash = readCodeHash;
export { RENDER_ENV };

// sha256 of a course file as the course-renderer would read it: the course cache's copy, then the
// seed's (golfdata courseFile). A host that restores only some courses' files before a build
// passes GOLF_COURSE_HASHES, a JSON file { <slug>: { <name>: sha256 } } of its cache: a file it
// lists but didn't restore counts as in the cache, as it will be when it's restored. Else null.
// Cached per file for one process.
const fileHashes = new Map();
let hostHashes;
// Forget the cached hashes (after other processes have fetched or rewritten course files).
export const clearHashes = () => fileHashes.clear();
const sha256File = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
export function localHash(slug, name) {
  const k = `${slug}/${name}`;
  if (!fileHashes.has(k)) {
    const cached = path.join(G.CACHE, 'courses', slug, name);
    hostHashes ??= process.env.GOLF_COURSE_HASHES ? JSON.parse(fs.readFileSync(process.env.GOLF_COURSE_HASHES, 'utf8')) : {};
    const seed = G.courseFile(slug, name);
    fileHashes.set(k, fs.existsSync(cached) ? sha256File(cached) : hostHashes[slug]?.[name] ?? (seed ? sha256File(seed) : null));
  }
  return fileHashes.get(k);
}
// The declared course files a round's renders read (inputs.mjs COURSE_FILES), with their hashes
// ({ name: sha256 | null }): the course-level files, and each of its best and worst holes'
// elevation and imagery. Needs the course's OSM map (to find the holes); without one, {} (the
// round has no 3D). hashOf(slug, name): see above.
export function courseInputs(g, round, hashOf = localHash) {
  const geo = G.courseGeo(round.course);
  if (!geo) return {};
  const P = renderInput(g, round), r = P.rounds[0], names = [`${geo.prefix}-osm.json`, `${geo.prefix}-trees.json`, `${geo.prefix}-buildings.json`, `${geo.prefix}-water.json`, 'species-prior.json'];
  let bw = null; try { bw = G.bestWorst(P, r); } catch {}
  for (const n of [bw?.best, bw?.worst]) if (n != null) { const ref = G.osmRef(P, r, n); names.push(`h${ref}-dem.json`, `naip-h${ref}-rgb.png`, `naip-h${ref}-cir.png`); }
  return Object.fromEntries([...new Set(names)].sort().map(n => [n, hashOf(round.course, n)]));
}

export const roundKey = (g, round, code = codeHash(), files = courseInputs(g, round), env = RENDER_ENV) =>
  `r${sha1([canonical(renderInput(g, round)), canonical(files), code, canonical(env), 'past'].join('\n')).slice(0, 12)}`;
// A hole's render options as keyed: without the clip's time budget (the deadline: a clip that
// didn't fit is the key file's -noclip mark) and the debug views (GOLF_DEBUG).
export const keyOptions = opts => { const { extraViews, clip, ...rest } = opts; return { ...rest, clip: clip ? (({ budgetS, ...c }) => c)(clip) : null }; };
export const holeKey = (Hd, code, opts, env = RENDER_ENV) => sha1(JSON.stringify(Hd) + code + canonical(keyOptions(opts)) + canonical(env)).slice(0, 8);
export const cardKey = (html, env = RENDER_ENV) => sha1(html + canonical(env)).slice(0, 8);

// ---- the bake keys before 2026-12-16 (v0.2.0-rc.9), frozen ----
// toolHash of rc.9's 13 files, and the codeHash of the first course-renderer release, whose
// renders are byte-identical to rc.9's (task record 2026-12-16 course render, part 1).
export const LEGACY_TOOL = '64fd2fe6';
export const MIGRATED_CODE = 'e0338050c647';
// rc.9's Chrome settings and per-hole options: an old key is accepted only for a render that would
// be made the same way now.
const RC9_ENV = { chrome: ['--headless=new', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--force-color-profile=srgb'], card: { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false, colorScheme: 'light', format: 'jpeg', quality: 88 } };
const rc9Options = (n, past, clip) => ({ widths: past ? [] : [390, 600], seed: 11 + n * 7, og: !past || clip, notes: past, clip: clip ? { w: 600, fps: 15, speed: 2 } : null });
export const legacyActive = (code = codeHash(), env = RENDER_ENV) => code === MIGRATED_CODE && canonical(env) === canonical(RC9_ENV);
const h8 = s => sha1(s).slice(0, 8);
const bakeHoles = holes => holes.map(h => { if (!h || !('firstPuttFt' in h)) return h; const { firstPuttFt, ...rest } = h; return rest; });
export const legacyRoundKey = (g, round) => h8(JSON.stringify({ id: round.id, holes: bakeHoles(round.holes), shots: round.shots || [], ...(round.source === 'arccos' ? { pars: (g.courses[round.course]?.holes || []).map(h => h.par) } : {}) }) + LEGACY_TOOL + ' past');
const legacyHoleKey = (Hd, past, clip) => h8(JSON.stringify(Hd) + LEGACY_TOOL + (past ? ' past' : '') + (clip ? ' clip' : ''));
// An old hole key for these options: only when they are what rc.9 used for a (past round?, clip?)
// render of this hole, else null.
const legacyHoleKeyFor = (Hd, opts, past, clip) =>
  canonical(keyOptions(opts)) === canonical(rc9Options(Hd.scene.hole, past, clip)) ? legacyHoleKey(Hd, past, clip) : null;

// Does a hole folder's `key` file hold this hole's current render? text: the file's text (a
// "-noclip" suffix marks a render whose clip didn't come out); opts: the options it would be
// rendered with now (holeOptions); legacy: { past, clip } as rc.9 keyed it. Returns 'current',
// 'legacy' (an old key, accepted while legacyActive: the caller rewrites it) or null.
export function holeKeyState(text, Hd, code, opts, legacy) {
  if (text == null) return null;
  if (text === holeKey(Hd, code, opts)) return 'current';
  if (legacy && legacyActive(code) && text === legacyHoleKeyFor(Hd, opts, legacy.past, legacy.clip)) return 'legacy';
  return null;
}
// The new key text for a folder whose key was 'legacy' (keeps the -noclip mark).
export const upgradeHoleKey = (text, Hd, code, opts) => holeKey(Hd, code, opts) + (text.endsWith('-noclip') ? '-noclip' : '');
// A featured render reused by a past round: its key against each candidate ({ opts, legacy }: the
// featured round's options with and without the clip), the -noclip mark stripped. Returns
// { state: 'current' | 'legacy', cand } or null.
export function featuredKeyState(text, Hd, code, candidates) {
  const k = text?.replace(/-noclip$/, '');
  if (k == null) return null;
  for (const cand of candidates) {
    if (k === holeKey(Hd, code, cand.opts)) return { state: 'current', cand };
    if (legacyActive(code) && k === legacyHoleKeyFor(Hd, cand.opts, cand.legacy.past, cand.legacy.clip)) return { state: 'legacy', cand };
  }
  return null;
}
export const cardKeyState = (text, html, code) => text == null ? null : text === cardKey(html) ? 'current'
  : legacyActive(code) && text === h8(html + LEGACY_TOOL) ? 'legacy' : null;

// A past round's state from its manifest: 'done' (rendered from these inputs and code), 'given-up'
// (failed PAST_TRIES times with them), 'legacy' (done or given up under the old bake key, still
// valid: render-past rewrites the manifest), or null (to render). key: the round's key now
// (roundKey), computed once by the caller.
export const PAST_TRIES = 3;
export function pastState(m, g, round, code = codeHash(), key = roundKey(g, round, code)) {
  if (!m?.past) return null;
  if (m.src === key) return 'done';
  if (m.tried === key && m.tries >= PAST_TRIES) return 'given-up';
  if (legacyActive(code)) {
    const old = legacyRoundKey(g, round);
    if (m.src === old || (m.tried === old && m.tries >= PAST_TRIES)) return 'legacy';
  }
  return null;
}
// The manifest with the new round key in place of the old one (state 'legacy').
export function upgradeManifest(m, key) {
  const out = { ...m };
  if (out.src) out.src = key;
  if (out.tried) out.tried = key;
  return out;
}
// Reads <holes>/manifest-<id>.json (null if there's none or it doesn't parse).
export function readManifest(holes, id) {
  try { return JSON.parse(fs.readFileSync(path.join(holes, `manifest-${id}.json`), 'utf8')); } catch { return null; }
}
// Writes it atomically (a temp file, then rename): a crash never leaves a truncated manifest.
export function writeManifest(holes, m) {
  const f = path.join(holes, `manifest-${m.round}.json`), tmp = `${f}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(m, null, 1) + '\n');
  fs.renameSync(tmp, f);
}
// For the hosting tools: is this past round rendered (or given up), so a build won't render it?
// hashOf: the course files' hashes (default: the local cache), as for courseInputs.
export const isRendered = (m, g, round, code = codeHash(), hashOf = localHash) => pastState(m, g, round, code, roundKey(g, round, code, courseInputs(g, round, hashOf))) !== null;
