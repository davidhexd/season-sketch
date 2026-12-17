#!/usr/bin/env node
// The course-renderer's code dependencies, found statically and hashed normalised: deps.json.
//
//   node engine/course-renderer/deps.mjs           write deps.json
//   node engine/course-renderer/deps.mjs --check   exit 1 if deps.json is stale (course-renderer-check)
//
// The output code is three entry points (ENTRIES). esbuild bundles each one the way it runs (Node or
// the browser), tree-shaken, with npm packages and Node's own modules left out. esbuild prints the
// bundle again from its syntax tree: comments and formatting are gone, and a function nothing in the
// renderer calls is dropped, so only code that can change a render is in it. The printed bundle
// marks where each module starts (`// lib/golfdata.mjs`); each module's part is hashed on its own,
// so deps.json shows which module changed. Also hashed: the npm packages the output code imports,
// at their package-lock.json versions; the files it reads at render time (ASSETS); and the esbuild
// version (another esbuild could print the same code differently).
//
// codeHash, the hash of all of that, is the code half of every render key (key.mjs). deps.json is
// committed, so the hosting tools read codeHash without esbuild; render.mjs recomputes it at start
// and refuses to render with a stale deps.json.
//
// esbuild's print still keeps a few comments: those inside object literals and argument lists,
// and the GLSL comments inside the shaders' template strings (string content to esbuild). So
// normHash hashes the same thing with every whole-line `//` comment left out (stripComments), and
// a change that leaves normHash as it was keeps the committed codeHash: rewording a comment
// re-renders nothing. Every stripped line must be proven a JS comment or a comment line in a GLSL
// shader (unsafeStripped); if any isn't, codeHash is the printed code's own hash (fail closed), and
// check.mjs fails and names the line.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENGINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEPS_FILE = path.join(ENGINE, 'course-renderer/deps.json');
// The output code: everything that decides a render's bytes. Orchestration (render.mjs,
// render-past.mjs: which rounds, when, caching, fetching, deadlines) and the content-keyed card
// (card.mjs) are not in it.
export const ENTRIES = [
  { file: 'course-renderer/prepare.mjs', platform: 'node' },
  { file: 'course-renderer/outputs.mjs', platform: 'node' },
  { file: 'course-renderer/browser.js', platform: 'browser' },
];
// Files the output code reads while it renders, besides the course inputs: the hand font the
// callouts are measured in (lib/handfont.mjs FACES).
export const ASSETS = ['fonts/Kalam-Regular.ttf', 'fonts/Kalam-Bold.ttf'];

const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
const short = buf => sha(buf).slice(0, 16);

// The printed bundle split at esbuild's module markers: { '<module>': code }. The text before the
// first marker (imports of npm packages) goes under '(imports)'.
export function splitModules(text) {
  const out = {}; let cur = '(imports)';
  for (const line of text.split('\n')) {
    const m = /^\/\/ (\S+\.(?:m?js))$/.exec(line);
    if (m) { cur = m[1]; out[cur] ??= ''; continue; }
    out[cur] = (out[cur] ?? '') + line + '\n';
  }
  for (const k of Object.keys(out)) if (!out[k].trim()) delete out[k];
  return out;
}

// The codeHash to write: the committed one while the comment-free code (normHash) is the same,
// else the hash of the code as printed (fresh).
// Never while a stripped line is unproven (unsafe > 0): then always the fresh one.
export const pickCodeHash = (committed, normHash, fresh, unsafe = 0) => (!unsafe && committed?.codeHash && committed.normHash === normHash ? committed.codeHash : fresh);

// A module's printed code without its whole-line `//` comments (normHash).
const isCommentLine = line => line.trimStart().startsWith('//');
export const stripComments = code => code.split('\n').filter(l => !isCommentLine(l)).join('\n');

const build = (esbuild, engine, e, extra = {}) => esbuild.build({
  entryPoints: [path.join(engine, e.file)], absWorkingDir: engine, bundle: true, write: false, metafile: true,
  format: 'esm', platform: e.platform, packages: 'external', legalComments: 'none', logLevel: 'error', charset: 'utf8', ...extra,
});
const loadEsbuild = engine => import(pathToFileURL(path.join(engine, 'node_modules/esbuild/lib/main.js')).href).catch(() => import('esbuild'));

export async function compute(engine = ENGINE) {
  const esbuild = await loadEsbuild(engine);
  const lock = JSON.parse(fs.readFileSync(path.join(engine, 'package-lock.json'), 'utf8'));
  const entries = {}, norm = {}, unsafe = [];
  for (const e of ENTRIES) {
    const r = await build(esbuild, engine, e);
    const parts = splitModules(r.outputFiles[0].text);
    unsafe.push(...(await unsafeStripped(esbuild, r.outputFiles[0].text)).map(u => ({ entry: e.file, ...u })));
    const modules = Object.fromEntries(Object.keys(parts).sort().map(k => [k, short(parts[k])]));
    norm[e.file] = Object.fromEntries(Object.keys(parts).sort().map(k => [k, short(stripComments(parts[k]))]));
    // npm packages imported (bare specifiers), at the lockfile's version
    const pkgs = new Set();
    for (const inp of Object.values(r.metafile.inputs)) for (const im of inp.imports) if (im.external && !im.path.startsWith('node:') && !/^[./]/.test(im.path)) pkgs.add(im.path.startsWith('@') ? im.path.split('/').slice(0, 2).join('/') : im.path.split('/')[0]);
    const packages = Object.fromEntries([...pkgs].sort().map(p => [p, lock.packages?.[`node_modules/${p}`]?.version ?? 'unknown']));
    // What's installed must be the lockfile's (npm ci), or the hash would describe other code.
    for (const [p, v] of Object.entries(packages)) {
      let got = null; try { got = JSON.parse(fs.readFileSync(path.join(engine, 'node_modules', p, 'package.json'), 'utf8')).version; } catch {}
      if (got && got !== v) throw new Error(`deps: node_modules has ${p} ${got}, the lockfile ${v}; install with npm ci`);
    }
    entries[e.file] = { platform: e.platform, modules, packages };
  }
  const assets = Object.fromEntries(ASSETS.map(f => [f, short(fs.readFileSync(path.join(engine, f)))]));
  const body = { esbuild: esbuild.version, entries, assets };
  // normHash: the same, with the modules' whole-line comments left out. While it equals the
  // committed one, the committed codeHash stands (a comment edit re-renders nothing).
  const normHash = sha(JSON.stringify({ esbuild: esbuild.version, norm, packages: Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, v.packages])), assets })).slice(0, 12);
  let committed = null; try { committed = readDeps(engine); } catch {}
  // Fail closed: if any stripped line isn't proven a JS comment or a GLSL comment line, normHash
  // can't vouch for the code, and codeHash is the printed code's own hash.
  const codeHash = pickCodeHash(committed, normHash, sha(JSON.stringify(body)).slice(0, 12), unsafe.length);
  return { about: 'Generated by engine/course-renderer/deps.mjs: the course-renderer\'s code dependencies, each hashed normalised (comments and formatting removed, unused code dropped). Do not edit; rerun it. codeHash keys every render; it stays while normHash (the code without its comment lines) is unchanged.', codeHash, normHash, ...body };
}

// Which stripped lines (stripComments) are proven harmless, with esbuild itself as the judge: a
// unique marker goes at the end of every `//` line of the printed bundle, and the text is printed
// again with whitespace minified only (identifiers and syntax as they are). A marker in a JS
// comment is gone with the comment; a marker still there was template-string content, and that
// line is harmless only when its template is a GLSL shader (where `//` always starts a comment)
// and the line holds no `${}` expression. unsafeStripped returns every other stripped line as
// [{ module, line }]; anything it can't decide (the reprint fails) counts as unsafe.
// A shader, or a chunk of one: a GLSL declaration (`vec3 c = …`, `float f(…`), or a stage's main.
const GLSL = /\b(void\s+main\s*\(|gl_(FragColor|Position)\b|(uniform|varying|attribute)\s+\w+\s+\w+|(float|int|bool|[bi]?vec[234]|mat[234]|sampler2D)\s+\w+\s*[=;(,])/;
const MARK = i => `NHMARK${i}Z`;
export async function unsafeStripped(esbuild, text) {
  const lines = text.split('\n'), cands = [];
  let mod = '(imports)';
  for (let i = 0; i < lines.length; i++) {
    const m = /^\/\/ (\S+\.(?:m?js))$/.exec(lines[i]);
    if (m) { mod = m[1]; continue; }   // esbuild's module marker (splitModules), not code
    if (isCommentLine(lines[i])) cands.push({ i, module: mod, line: lines[i].trim() });
  }
  if (!cands.length) return [];
  if (text.includes('NHMARK')) return cands.map(({ module, line }) => ({ module, line }));
  const marked = lines.slice();
  for (const c of cands) marked[c.i] += MARK(c.i);
  let out;
  try {
    out = (await esbuild.transform(marked.join('\n'), { loader: 'js', format: 'esm', minifyWhitespace: true, legalComments: 'none', charset: 'utf8', logLevel: 'silent' })).code;
  } catch { return cands.map(({ module, line }) => ({ module, line })); }
  const bad = [];
  for (const c of cands) {
    const at = out.indexOf(MARK(c.i));
    if (at < 0) continue;   // a JS comment: the reprint dropped it with its marker
    const open = (() => { for (let k = at - 1; k >= 0; k--) if (out[k] === '`' && out[k - 1] !== '\\') return k; return -1; })();
    const close = (() => { for (let k = at; k < out.length; k++) if (out[k] === '`' && out[k - 1] !== '\\') return k; return -1; })();
    const tpl = open < 0 || close < 0 ? '' : out.slice(open + 1, close).replace(/NHMARK\d+Z/g, '').split('\n').filter(l => !isCommentLine(l)).join('\n');
    if (c.line.includes('${') || !GLSL.test(tpl)) bad.push({ module: c.module, line: c.line });
  }
  return bad;
}
export async function strippedOutsideGlsl(engine = ENGINE) {
  const esbuild = await loadEsbuild(engine);
  const bad = [];
  for (const e of ENTRIES) bad.push(...(await unsafeStripped(esbuild, (await build(esbuild, engine, e)).outputFiles[0].text)).map(u => ({ entry: e.file, ...u })));
  return bad;
}

// codeHash from the committed deps.json (what the hosting tools and the render keys use).
export const readDeps = (engine = ENGINE) => JSON.parse(fs.readFileSync(path.join(engine, 'course-renderer/deps.json'), 'utf8'));
export const codeHash = (engine = ENGINE) => readDeps(engine).codeHash;

// What differs between two deps objects, as lines (for the check's message and review).
export function diff(a, b) {
  const out = [];
  if (a.esbuild !== b.esbuild) out.push(`esbuild ${a.esbuild} -> ${b.esbuild}`);
  if (a.codeHash !== b.codeHash) out.push(`codeHash ${a.codeHash ?? '(none)'} -> ${b.codeHash ?? '(none)'}`);
  if (a.normHash !== b.normHash) out.push(`normHash ${a.normHash ?? '(none)'} -> ${b.normHash ?? '(none)'}`);
  if (a.about !== b.about) out.push('the about text');
  for (const e of new Set([...Object.keys(a.entries || {}), ...Object.keys(b.entries || {})])) {
    const x = a.entries?.[e] || { modules: {}, packages: {} }, y = b.entries?.[e] || { modules: {}, packages: {} };
    for (const [kind, X, Y] of [['module', x.modules, y.modules], ['package', x.packages, y.packages]])
      for (const k of new Set([...Object.keys(X), ...Object.keys(Y)])) if (X[k] !== Y[k]) out.push(`${e}: ${kind} ${k} ${X[k] ?? '(none)'} -> ${Y[k] ?? '(none)'}`);
  }
  for (const k of new Set([...Object.keys(a.assets || {}), ...Object.keys(b.assets || {})])) if (a.assets?.[k] !== b.assets?.[k]) out.push(`asset ${k} ${a.assets?.[k] ?? '(none)'} -> ${b.assets?.[k] ?? '(none)'}`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const now = await compute();
  const text = JSON.stringify(now, null, 1) + '\n';
  if (process.argv.includes('--check')) {
    let old = null; try { old = readDeps(); } catch {}
    if (old && JSON.stringify(old) === JSON.stringify(now)) { console.log(`deps.json is current: codeHash ${now.codeHash}`); process.exit(0); }
    console.error(`deps.json is stale (committed ${old?.codeHash ?? 'none'}, code now ${now.codeHash}):`);
    for (const l of old ? diff(old, now) : ['no deps.json']) console.error(`  ${l}`);
    console.error(`rerun: node engine/course-renderer/deps.mjs (${old?.codeHash === now.codeHash ? `codeHash stays ${now.codeHash}: nothing re-renders` : 'a new codeHash re-renders every round'})`);
    process.exit(1);
  }
  fs.writeFileSync(DEPS_FILE, text);
  console.log(`deps.json: codeHash ${now.codeHash}`);
}
