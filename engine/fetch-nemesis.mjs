#!/usr/bin/env node
// The Nemesis tile's course maps (nemesis per year, on each year's most-played
// course, golfdata.year). Fetches the OSM map of each year's nemesis course that isn't cached yet,
// once per run, into the course cache ($GOLF_CACHE/courses/<slug>/). build.sh runs it before
// the course-renderer, as its own step: the map isn't a render input of any round shown. It never
// touches the course-renderer's outputs.
// Never fatal: a course without a map shows its tile without the hole sketch, and a later run
// tries again.
//
//   node engine/fetch-nemesis.mjs --in <golf.json>
import * as G from './lib/golfdata.mjs';
import { fetchOsm } from './fetch-course.mjs';

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
try {
  const g = G.load(arg('--in') || undefined);
  const slugs = [...new Set(G.years(g).map(y => G.year(g, y).nemesis?.course).filter(Boolean))];
  for (const slug of slugs) {
    if (!g.courses[slug]?.location || G.courseGeo(slug)) continue;
    try { await fetchOsm(slug, g.courses[slug]); } catch (e) { console.error(`nemesis course map: OSM fetch failed for ${slug} (its tile has no hole sketch): ${e.message}`); }
  }
} catch (e) { console.error(`nemesis course maps: ${e.message}`); }
process.exit(0);
