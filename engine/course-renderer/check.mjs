#!/usr/bin/env node
// course-renderer-check: are the course-renderer's declared inputs and code dependencies complete?
//
//   node engine/course-renderer/check.mjs [--in <golf.json> ...] [--all]
//
// 1. deps.json is current (deps.mjs --check): the committed code hash is the code's.
// 2. For every round (default: the sample fixtures; --in: your golf.json files, with their course
//    cache in GOLF_CACHE), the output code's Node half runs on the round's declared inputs with
//    every golf.json field outside inputs.mjs DECLARED recorded on read, and every course file
//    read checked against COURSE_FILES: the plan (which holes), each 3D hole's input
//    (prepare.mjs) and the card (card.mjs). Any undeclared read fails the check, and so does any
//    difference from the same work done on the full golf.json. The browser half
//    gets only the hole input, and the files it fetches are the declared NAIP crops and the fonts
//    (render.mjs's server refuses anything else).
// 3. Declared fields never read in any round are listed (a stale declaration only costs needless
//    re-renders, so it warns).
// Rounds whose course has no cached map are skipped (counted). Light: no Chrome, no network.
// Exit 0: complete. 1: something undeclared, or deps.json stale. 2: usage.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as G from '../lib/golfdata.mjs';
import { DECLARED, renderInput, strict, courseFileRe } from './inputs.mjs';
import { plan, courseInputs, prepareHole } from './prepare.mjs';
import { cardHtml } from './card.mjs';
import { legacyActive, MIGRATED_CODE, LEGACY_TOOL } from './key.mjs';
import { strippedOutsideGlsl } from './deps.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ins = process.argv.flatMap((a, i, v) => (a === '--in' ? [v[i + 1]] : []));
const golfs = ins.length ? ins : ['fixture/golf.json', 'fixture/pebble-beach.json'].map(f => path.join(G.HERE, f));
let bad = 0;
const fail = m => { console.error(`FAIL ${m}`); bad++; };

// 1. deps.json
const d = spawnSync(process.execPath, [path.join(HERE, 'deps.mjs'), '--check'], { encoding: 'utf8' });
if (d.status === 0) console.log(`ok   ${d.stdout.trim()}`); else fail(`${d.stderr.trim()}`);
// normHash leaves out every whole-line `//` comment; each must be a JS comment or a GLSL line.
{
  const bad = await strippedOutsideGlsl();
  if (bad.length) fail(`a stripped \`//\` line is neither a JS comment nor GLSL (normHash would miss a change): ${bad.map(b => `${b.module}: ${b.line}`).join('; ')}`);
  else console.log('ok   normHash strips only JS comments and GLSL comment lines');
}
console.log(`info old bake keys (toolHash ${LEGACY_TOOL}) ${legacyActive() ? 'accepted: this is the migrated code' : `no longer accepted (migrated code ${MIGRATED_CODE}): such renders re-render`}`);

// 2. the course files the output code reads: every fs read under a course directory
const courseDirs = () => [path.join(G.CACHE, 'courses'), process.env.GOLF_COURSE_SEED ? path.resolve(process.env.GOLF_COURSE_SEED) : path.join(G.HERE, 'course')];
const fileReads = new Set();
for (const fn of ['readFileSync', 'existsSync', 'readdirSync']) {
  const orig = fs[fn];
  fs[fn] = function (p, ...rest) {
    const f = typeof p === 'string' ? path.resolve(p) : null;
    for (const dir of f ? courseDirs() : []) if (f.startsWith(dir + path.sep)) { const rel = path.relative(dir, f).split(path.sep); fileReads.add(`${fn === 'readdirSync' ? '(list) ' : ''}${rel.slice(1).join('/') || '(course dir)'}`); }
    return orig.call(this, p, ...rest);
  };
}
const seen = { read: new Set(), undeclared: new Set() };
let rounds = 0, holes = 0, cards = 0, skipped = 0;
for (const file of golfs) {
  const g = G.load(path.resolve(file));
  for (const round of g.rounds) {
    if (!G.courseGeo(round.course)) { skipped++; continue; }
    rounds++;
    const { P } = strict(renderInput(g, round), seen);
    const files = { has: n => !!G.courseFile(round.course, n), buffer: n => fs.readFileSync(G.courseFile(round.course, n)), json: n => JSON.parse(fs.readFileSync(G.courseFile(round.course, n), 'utf8')) };
    // The same work on the full golf.json must give the same result (the projection loses nothing).
    const run = (PP, rr) => {
      const out = [];
      for (const past of [false, true]) {
        const pl = plan(PP, { past });
        out.push(JSON.stringify(pl));
        if (pl.none || past) continue;
        let C = null;
        for (const { n, ref } of pl.roles) {
          if (!G.courseFile(rr.course, `h${ref}-dem.json`) || !G.courseFile(rr.course, `naip-h${ref}-rgb.png`)) continue;   // not fetched: nothing to read
          C ??= courseInputs(files, pl.prefix);
          try { out.push(JSON.stringify(prepareHole(PP, n, files, C, new Map()))); holes += PP === P; } catch (e) { out.push(`hole ${n}: ${e.message}`); }
        }
        if (pl.card) { try { out.push(cardHtml(PP, pl.card.n, { worst: pl.card.worst, css: '' })); cards += PP === P; } catch (e) { out.push(`card ${pl.card.n}: ${e.message}`); } }
      }
      return out;
    };
    try {
      const a = run(P, round), b = run({ ...g, rounds: [round] }, round);
      if (a.length !== b.length || a.some((x, i) => x !== b[i])) fail(`${file} ${round.id}: the declared inputs give a different render than the full golf.json`);
    } catch (e) { fail(`${file} ${round.id}: ${e.message}`); }
  }
}
const undeclaredFiles = [...fileReads].filter(f => !f.startsWith('(list)') && f !== '(course dir)' && !courseFileRe.test(f));
for (const u of [...seen.undeclared].sort()) fail(`golf.json field read but not declared (inputs.mjs DECLARED): ${u}`);
for (const f of undeclaredFiles.sort()) fail(`course file read but not declared (inputs.mjs COURSE_FILES): ${f}`);
console.log(`${bad ? 'FAIL' : 'ok  '} declared inputs: ${rounds} rounds, ${holes} 3D holes, ${cards} cards from ${golfs.length} golf.json file(s)${skipped ? `; ${skipped} rounds skipped (no cached course map)` : ''}`);
// 3. declarations never read
const read = new Set([...seen.read].map(s => s.replace(/ \((in|keys)\)$/, '')));
const unread = Object.entries(DECLARED).flatMap(([k, fields]) => fields.map(f => `${k}.${f}`)).filter(f => !read.has(f));
if (unread.length) console.log(`warn declared but never read here: ${unread.join(', ')}`);
process.exit(bad ? 1 : 0);
