#!/usr/bin/env node
// Fetch and cache a course's inputs for the 3D holes in course/<slug>/. Run once per course
// (trees and the species prior) and once per featured hole (elevation and imagery). Nothing
// here is fetched at runtime or deployed.
//
//   node engine/fetch-course.mjs <slug> trees            OSM trees with species tags + GBIF prior
//   node engine/fetch-course.mjs <slug> <hole> [<hole>]  3DEP DEM and NAIP RGB/CIR per hole
//   node engine/fetch-course.mjs <slug> water            mapped water: OSM water and coastline, USGS NHD
//
// Sources and licences:
//   OpenStreetMap API 0.6 map call (ODbL; credit "© OpenStreetMap contributors"). Light use only.
//   GBIF occurrence API, CC0 1.0 and CC BY 4.0 records only (the counts are kept for credit).
//   USGS 3DEP ImageServer exportImage (public domain).
//   USDA NAIP via USGS The National Map ImageServer (public domain).
//   OpenStreetMap water and coastline via the Overpass API (ODbL), one query per course.
//   USGS National Hydrography Dataset (NHD), The National Map MapServer (public domain), US only.
import fs from 'node:fs';
import path from 'node:path';
import { HERE, courseGeo, courseWriteDir, courseFiles } from './lib/golfdata.mjs';
import { TREE_FAMILIES } from './course-renderer/species.mjs';
import { clipRing, clipLine } from './course-renderer/clip.mjs';
export { clipRing, clipLine };

const UA = { 'user-agent': 'golf-page-build/1.0 (static site build; low volume)' };
// tries and deadline (an absolute Date.now() time) bound one call: no attempt starts or waits past
// the deadline, and an attempt's own timeout is cut to the time left (fetchWater, under the render's).
const get = async (url, as = 'json', body = null, { tries = 6, deadline = Infinity } = {}) => {
  // USGS image servers fail intermittently: retry with backoff (about a minute in all).
  // Each retry says so on stderr (a "warning" line, so the job's status keeps it): a slow or
  // failing server otherwise shows only as idle build minutes (night 1, 2026-12-15).
  for (let i = 0; i < tries; i++) {
    let r = null, why = '';
    const t = Date.now(), left = deadline - t;
    if (left < 1000) throw new Error(`out of time: ${url}`);
    const ms = Math.floor(Math.min(body ? 120000 : 60000, left));
    try {
      r = await fetch(url, body ? { method: 'POST', body, headers: { ...UA, 'content-type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(ms) } : { headers: UA, signal: AbortSignal.timeout(ms) });
      if (r.ok) return as === 'json' ? await r.json() : as === 'text' ? await r.text() : Buffer.from(await r.arrayBuffer());
    } catch (e) { r = null; why = e?.name === 'TimeoutError' ? 'timed out' : String(e?.cause?.code || e?.message || e); }
    if (r && r.status < 500 && r.status !== 429) throw new Error(`${r.status} ${url}`);
    const wait = Math.min(2500 * 2 ** i, Math.max(0, deadline - Date.now() - 1000)), last = i === tries - 1;
    console.error(`fetch-course: warning: ${new URL(url).host} attempt ${i + 1}/${tries} ${r ? `HTTP ${r.status}` : why} after ${Math.round((Date.now() - t) / 1000)} s${last ? '' : `; retrying in ${(wait / 1000).toFixed(1)} s`}`);
    if (!last) await new Promise(ok => setTimeout(ok, wait));
  }
  throw new Error(`failed: ${url}`);
};

export function holeBox(slug, n, margin = 150) {
  const { holes } = courseGeo(slug), L = holes[n]?.line;
  if (!L) throw new Error(`no OSM hole ${n} for ${slug}`);
  const lat = L.map(p => p[0]), lon = L.map(p => p[1]), mid = (Math.min(...lat) + Math.max(...lat)) / 2;
  const dLat = margin / 110540, dLon = margin / (111320 * Math.cos(mid * Math.PI / 180)), r = v => Math.round(v * 2000) / 2000;
  return [r(Math.min(...lon) - dLon), r(Math.min(...lat) - dLat), r(Math.max(...lon) + dLon), r(Math.max(...lat) + dLat)];
}

export async function fetchHole(slug, n) {
  const dir = courseWriteDir(slug), bbox = holeBox(slug, n);
  const [lon0, lat0, lon1, lat1] = bbox, W = (lon1 - lon0) * 111320 * Math.cos((lat0 + lat1) / 2 * Math.PI / 180), H = (lat1 - lat0) * 110540;
  const dw = Math.round(W / 2.4), dh = Math.round(H / 2.4), nw = Math.round(W), nh = Math.round(H);
  const box = `bbox=${bbox.join(',')}&bboxSR=4326&imageSR=4326`;
  const raw = await get(`https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?${box}&size=${dw},${dh}&format=bsq&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`, 'buf');
  const f = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4)).slice(0, dw * dh);
  if (f.length < dw * dh || f.some(v => !Number.isFinite(v) || v < -100 || v > 9000)) throw new Error('3DEP returned no usable elevation');
  const naip = bands => `https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage?${box}&size=${nw},${nh}&format=png&bandIds=${bands}&f=image`;
  const [rgb, cir] = [await get(naip('0,1,2'), 'buf'), await get(naip('3,0,1'), 'buf')];
  fs.writeFileSync(path.join(dir, `h${n}-dem.json`), JSON.stringify({ w: dw, h: dh, z: Array.from(f, v => +v.toFixed(2)), bbox, source: 'USGS 3DEP ImageServer exportImage, public domain' }));
  fs.writeFileSync(path.join(dir, `naip-h${n}-rgb.png`), rgb);
  fs.writeFileSync(path.join(dir, `naip-h${n}-cir.png`), cir);
  console.log(`${slug} No. ${n}: DEM ${dw}x${dh}, NAIP ${nw}x${nh}`);
}

// A course's golf geometry from the OSM API (golf=* ways, multipolygon outers, and the
// course's holes). Where several courses share an area, each hole number is taken from the
// hole whose tee is nearest the course location, preferring holes whose tags name the course.
export async function fetchOsm(slug, course, centre = null) {
  // The API refuses boxes with too many nodes (400); dense towns need a smaller box. Centred on the
  // round's shots when given (Garmin's course point can sit off the course).
  const [la, lo] = centre || course.location;
  let xml = null, bbox;
  for (const d of [.013, .009, .006]) {
    bbox = [lo - d * 1.25, la - d, lo + d * 1.25, la + d].map(v => +v.toFixed(4));
    try { xml = await get(`https://api.openstreetmap.org/api/0.6/map?bbox=${bbox.join(',')}`, 'text'); break; } catch (e) { if (!/^400 /.test(e.message)) throw e; }
  }
  if (!xml) throw new Error('OSM: too much data around the course even in a small box');
  const tagsOf = body => Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\/>/g)].map(m => [m[1], m[2].replace(/&apos;/g, "'").replace(/&amp;/g, '&')]));
  const nodes = new Map(), ways = new Map(), out = [];
  for (const m of xml.matchAll(/<node ([^>]*?)(\/>|>[\s\S]*?<\/node>)/g)) { const id = /\bid="(\d+)"/.exec(m[1])[1], lat = +/\blat="([^"]+)"/.exec(m[1])[1], lon = +/\blon="([^"]+)"/.exec(m[1])[1]; nodes.set(id, [lat, lon]); }
  for (const m of xml.matchAll(/<way id="(\d+)"[^>]*>([\s\S]*?)<\/way>/g)) {
    const geometry = [...m[2].matchAll(/<nd ref="(\d+)"\/>/g)].map(x => nodes.get(x[1])).filter(Boolean), tags = tagsOf(m[2]);
    ways.set(m[1], geometry);
    if ((tags.golf || tags.natural === 'water') && geometry.length > 1) out.push({ tags, geometry, way: m[1] });
  }
  for (const m of xml.matchAll(/<relation id="\d+"[^>]*>([\s\S]*?)<\/relation>/g)) {
    const tags = tagsOf(m[1]); if (!tags.golf && tags.natural !== 'water') continue;
    for (const w of m[1].matchAll(/<member type="way" ref="(\d+)" role="outer"\/>/g)) { const geometry = ways.get(w[1]); if (geometry?.length > 2) out.push({ tags: { ...tags, type: undefined }, geometry }); }
  }
  const words = course.name.toLowerCase().split(/\W+/).filter(w => w.length > 3);
  const named = t => words.some(w => JSON.stringify(t).toLowerCase().includes(w));
  const dist = ([a, b]) => Math.hypot(a - la, (b - lo) * Math.cos(la * Math.PI / 180));
  const byRef = {};
  for (const e of out.filter(e => e.tags.golf === 'hole' && e.tags.ref)) {
    const k = +e.tags.ref, score = dist(e.geometry[0]) - (named(e.tags) ? 1 : 0);
    if (!byRef[k] || score < byRef[k].score) byRef[k] = { e, score };
  }
  // Every hole way is kept (2026-12-14): where courses share land (a club's North and South
  // courses, say) each number has several, and a round's holes are
  // matched to the right ones by where its shots went (golfdata osmRef). The one nearest the
  // course point (or named for it) is the number's primary, for holes without shots. `way` keys
  // each hole (and its cached elevation and imagery) by the way itself.
  const primary = new Set(Object.values(byRef).map(({ e }) => e));
  // A hole way without a usable number (some courses' are unnumbered) is kept as number 0 (or the
  // number in its name): the shots still find it.
  const num = e => Number.isFinite(+e.tags.ref) && e.tags.ref !== '' ? +e.tags.ref : +(/(\d+)\s*$/.exec(e.tags.name || '')?.[1] || 0);
  const asHole = e => ({ tags: { golf: 'hole', ref: String(num(e)), par: e.tags.par || '4', way: e.way, ...(primary.has(e) ? { primary: '1' } : {}) }, geometry: e.geometry });
  const holes = out.filter(e => e.tags.golf === 'hole' && e.geometry.length > 1).map(asHole);
  const elements = [...out.filter(e => e.tags.golf !== 'hole').map(({ way, ...e }) => e), ...holes];
  fs.writeFileSync(path.join(courseWriteDir(slug), `${slug}-osm.json`), JSON.stringify({ source: `OpenStreetMap (ODbL), API 0.6 map, ${new Date().toISOString().slice(0, 10)}`, ways: 1, elements }));
  console.log(`${slug}: OSM ${holes.length} hole ways (${primary.size} numbers), ${elements.length - holes.length} golf features`);
  return holes.length;
}

export async function fetchTrees(slug, location) {
  const dir = courseWriteDir(slug), { holes } = courseGeo(slug);
  const all = Object.values(holes).flatMap(h => h.line), pad = .002;
  const lat = all.map(p => p[0]), lon = all.map(p => p[1]);
  const bbox = [Math.min(...lon) - pad, Math.min(...lat) - pad, Math.max(...lon) + pad, Math.max(...lat) + pad].map(v => +v.toFixed(4));
  // OSM: the API's map call (bbox under 0.25 square degrees). Parse nodes, ways and tags.
  const xml = await get(`https://api.openstreetmap.org/api/0.6/map?bbox=${bbox.join(',')}`, 'text');
  const nodes = new Map(), out = [];
  const attrs = s => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  const tagsOf = body => Object.fromEntries([...body.matchAll(/<tag k="([^"]*)" v="([^"]*)"\/>/g)].map(m => [m[1], m[2].replace(/&apos;/g, "'").replace(/&amp;/g, '&')]));
  for (const m of xml.matchAll(/<node ([^>]*?)(\/>|>([\s\S]*?)<\/node>)/g)) {
    const a = attrs(m[1]); nodes.set(a.id, [+a.lat, +a.lon]);
    const t = tagsOf(m[3] || '');
    if (t.natural === 'tree') out.push({ kind: 'tree', geometry: [[+a.lat, +a.lon]], species: t.species || t.taxon || t['species:en'] || null, common: t['species:en'] || null, genus: t.genus || null,
      leaf_type: t.leaf_type || null, leaf_cycle: t.leaf_cycle || null, height: t.height || null, crown: t.diameter_crown || null });
  }
  for (const m of xml.matchAll(/<way ([^>]*?)>([\s\S]*?)<\/way>/g)) {
    const t = tagsOf(m[2]), refs = [...m[2].matchAll(/<nd ref="(\d+)"\/>/g)].map(x => nodes.get(x[1])).filter(Boolean);
    const kind = t.natural === 'wood' || t.landuse === 'forest' ? 'wood' : ['path', 'footway', 'service'].includes(t.highway) ? t.highway : t.building ? 'building' : t.man_made === 'bridge' ? 'bridge' : null;
    if (!kind || refs.length < 2) continue;
    out.push({ kind, geometry: refs, ...(kind === 'wood' ? { leaf_type: t.leaf_type || null, genus: t.genus || null, species: t.species || null } : {}),
      ...(kind === 'building' || kind === 'bridge' ? { levels: t['building:levels'] || null, height: t.height || null, name: t.name || null } : {}) });
  }
  const pfx = courseGeo(slug).prefix;
  const stamp = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(path.join(dir, `${pfx}-trees.json`), JSON.stringify({ source: `OpenStreetMap (ODbL), API 0.6 map, ${stamp}`, bbox, elements: out.filter(e => e.kind !== 'building' && e.kind !== 'bridge') }));
  fs.writeFileSync(path.join(dir, `${pfx}-buildings.json`), JSON.stringify({ source: `OpenStreetMap (ODbL), API 0.6 map, ${stamp}`, elements: out.filter(e => e.kind === 'building' || e.kind === 'bridge') }));
  const tagged = out.filter(e => e.kind === 'tree' && (e.species || e.genus)).length;
  console.log(`${slug}: ${out.filter(e => e.kind === 'tree').length} OSM trees (${tagged} with species), ${out.filter(e => e.kind === 'building').length} buildings`);

  // GBIF: woody-plant occurrences within ~4 km, CC0 and CC BY records only.
  const [la, lo] = location, d = .036;
  const poly = `POLYGON((${lo - d * 1.3} ${la - d},${lo + d * 1.3} ${la - d},${lo + d * 1.3} ${la + d},${lo - d * 1.3} ${la + d},${lo - d * 1.3} ${la - d}))`;
  const fam = Object.values(TREE_FAMILIES).map(k => `familyKey=${k}`).join('&');
  const r = await get(`https://api.gbif.org/v1/occurrence/search?geometry=${encodeURIComponent(poly)}&${fam}&license=CC0_1_0&license=CC_BY_4_0&occurrenceStatus=PRESENT&limit=0&facet=speciesKey&speciesKey.facetLimit=40`);
  const prior = [];
  for (const f of r.facets[0]?.counts || []) {
    const s = await get(`https://api.gbif.org/v1/species/${f.name}`);
    prior.push({ species: s.canonicalName || s.scientificName, family: s.family, genus: s.genus, count: f.count, gbifKey: +f.name });
  }
  fs.writeFileSync(path.join(dir, 'species-prior.json'), JSON.stringify({ source: `GBIF.org occurrence search, CC0 1.0 and CC BY 4.0 records, ${stamp}`, records: r.count, prior }, null, 1));
  console.log(`${slug}: GBIF prior from ${r.count} records, ${prior.length} species`);
}

// ---------- mapped water (course-renderer/water.js) ----------
// Water polygons and the coastline from OpenStreetMap, and USGS NHD lakes, reservoirs, estuaries,
// sea, rivers and canals, for the box around all of a course's holes (plus a margin wider than any
// hole's crop), cached once per course in <prefix>-water.json. Each feature's rings are clipped to
// that box (even-odd: a multipolygon's inner rings cut out islands).
// OSM comes from Overpass rather than the API's map call: a lake, river or bay multipolygon's
// member ways reach far outside the box, and the map call returns only the ones that touch it,
// so its rings don't close.
export const isWaterTag = t => t.natural === 'water' || t.natural === 'bay' || !!t.water || t.waterway === 'riverbank' || t.landuse === 'reservoir' || /^(lateral_)?water_hazard$/.test(t.golf || '');
// NHD feature types kept, by layer: Area 445 SeaOcean, 460 StreamRiver, 336 CanalDitch; Waterbody
// 390 LakePond, 436 Reservoir, 493 Estuary. Not SwampMarsh (466), Foreshore (364) or Inundation
// (403): those are often dry or grass.
// The endpoints; a host may point them at a mirror (and the checks at a stub).
const OVERPASS = process.env.GOLF_OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const NHD = process.env.GOLF_NHD_URL || 'https://hydro.nationalmap.gov/arcgis/rest/services/nhd/MapServer';
export const NHD_KEEP = { 9: [445, 460, 336], 12: [390, 436, 493] };
const r6 = v => Math.round(v * 1e6) / 1e6;
// A multipolygon's member ways joined end to end into rings; rings that don't close are dropped.
function joinRings(segs) {
  const rings = [], open = segs.filter(s => s.length > 1).map(s => s.slice()), same = (p, q) => p[0] === q[0] && p[1] === q[1];
  while (open.length) {
    let r = open.shift();
    while (!same(r[0], r.at(-1))) {
      const k = open.findIndex(s => same(s[0], r.at(-1)) || same(s.at(-1), r.at(-1)));
      if (k < 0) break;
      const s = open.splice(k, 1)[0];
      r = r.concat(same(s[0], r.at(-1)) ? s.slice(1) : s.reverse().slice(1));
    }
    if (r.length > 3 && same(r[0], r.at(-1))) rings.push(r);
  }
  return rings;
}
export function courseWaterBox(slug, pad = 600) {
  const all = Object.values(courseGeo(slug).holes).flatMap(h => h.line), lat = all.map(p => p[0]), lon = all.map(p => p[1]);
  const mid = (Math.min(...lat) + Math.max(...lat)) / 2, dLat = pad / 110540, dLon = pad / (111320 * Math.cos(mid * Math.PI / 180));
  return [Math.min(...lon) - dLon, Math.min(...lat) - dLat, Math.max(...lon) + dLon, Math.max(...lat) + dLat].map(v => +v.toFixed(4));
}
// Answers that are errors in a 200 (never cached as "no water"): Overpass puts a timeout or
// out-of-memory in `remark` with partial or no elements; ArcGIS puts a query error in `error`.
export function overpassElements(j) {
  if (!j || typeof j !== 'object') throw new Error('Overpass: not JSON');
  if (/error/i.test(j.remark || '')) throw new Error(`Overpass: ${j.remark.slice(0, 200)}`);
  if (!Array.isArray(j.elements)) throw new Error('Overpass: no elements');
  return j.elements;
}
export function nhdPage(j) {
  if (!j || typeof j !== 'object') throw new Error('NHD: not JSON');
  if (j.error) throw new Error(`NHD: ${j.error.message || JSON.stringify(j.error).slice(0, 200)}`);
  if (!Array.isArray(j.features)) throw new Error('NHD: no features');
  return { features: j.features, more: !!(j.exceededTransferLimit || j.properties?.exceededTransferLimit) };
}
// fetchWater(slug, { deadline, tries }): deadline (Date.now() ms) bounds the whole fetch, so a render
// can fall back in time; tries bounds each request. The file is written only when every query
// answered in full (a temp file renamed into place), so a failure is fetched again next time.
export async function fetchWater(slug, { deadline = Infinity, tries = 6 } = {}) {
  const geo = courseGeo(slug), box = courseWaterBox(slug), [w, s, e, n] = box, bb = `${s},${w},${n},${e}`;
  const q = `[out:json][timeout:90];(
    way["natural"~"^(water|bay|coastline)$"](${bb}); way["water"](${bb}); way["waterway"="riverbank"](${bb}); way["landuse"="reservoir"](${bb}); way["golf"~"^(lateral_)?water_hazard$"](${bb});
    relation["natural"~"^(water|bay)$"](${bb}); relation["water"](${bb}); relation["waterway"="riverbank"](${bb}); relation["landuse"="reservoir"](${bb}); relation["golf"~"^(lateral_)?water_hazard$"](${bb});
  ); out geom;`;
  const osm = overpassElements(await get(OVERPASS, 'json', 'data=' + encodeURIComponent(q), { tries, deadline }));
  const ll = g => g.filter(Boolean).map(p => [r6(p.lon), r6(p.lat)]);
  const features = [], coast = [];
  const add = (src, kind, sea, outers, inners = []) => {
    const o = outers.map(r => clipRing(r, box)).filter(r => r.length), i = inners.map(r => clipRing(r, box)).filter(r => r.length);
    if (o.length) features.push({ src, kind, ...(sea ? { sea: true } : {}), outer: o.length, rings: [...o, ...i].map(r => r.map(([x, y]) => [r6(x), r6(y)])) });
  };
  const kindOf = t => t.golf || (t.natural === 'bay' ? 'bay' : t.water || t.natural || t.waterway || t.landuse);
  for (const el of osm) {
    const t = el.tags || {};
    if (el.type === 'way' && el.geometry) {
      const g = ll(el.geometry);
      if (t.natural === 'coastline') { coast.push(...clipLine(g, box)); continue; }
      if (isWaterTag(t) && g.length > 3 && g[0][0] === g.at(-1)[0] && g[0][1] === g.at(-1)[1]) add('osm', kindOf(t), false, [g]);
    } else if (el.type === 'relation' && isWaterTag(t)) {
      const ways = (el.members || []).filter(m => m.type === 'way' && m.geometry);
      add('osm', kindOf(t), false, joinRings(ways.filter(m => m.role !== 'inner').map(m => ll(m.geometry))), joinRings(ways.filter(m => m.role === 'inner').map(m => ll(m.geometry))));
    }
  }
  const counts = {};
  for (const L of [9, 12]) {
    // A box with more features than the server returns at once is paged (exceededTransferLimit).
    const all = [];
    for (let page = 0; ; page++) {
      if (page >= 20) throw new Error(`NHD layer ${L}: more than 20 pages`);
      await new Promise(ok => setTimeout(ok, 500));   // light use: one query at a time
      const u = `${NHD}/${L}/query?geometry=${box.join(',')}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=ftype&returnGeometry=true&outSR=4326&f=geojson${page ? `&resultOffset=${all.length}` : ''}`;
      const { features, more } = nhdPage(await get(u, 'json', null, { tries, deadline }));
      all.push(...features);
      if (!more) break;
      if (!features.length) throw new Error(`NHD layer ${L}: exceededTransferLimit with an empty page`);
    }
    for (const ft of all) {
      const ty = +(ft.properties?.ftype ?? ft.properties?.FTYPE);
      counts[ty] = (counts[ty] || 0) + 1;
      if (!NHD_KEEP[L].includes(ty)) continue;
      const polys = ft.geometry?.type === 'Polygon' ? [ft.geometry.coordinates] : ft.geometry?.type === 'MultiPolygon' ? ft.geometry.coordinates : [];
      for (const p of polys) add('nhd', `nhd-${ty}`, ty === 445, [p[0]], p.slice(1));
    }
  }
  const stamp = new Date().toISOString().slice(0, 10);
  const f = path.join(courseWriteDir(slug), `${geo.prefix}-water.json`), tmp = `${f}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify({
    source: `OpenStreetMap (ODbL) via the Overpass API, ${stamp}; USGS National Hydrography Dataset (public domain), ${stamp}`, bbox: box, nhdTypes: counts, features, coast }));
  fs.renameSync(tmp, f);
  console.log(`${slug}: water ${features.filter(f => f.src === 'osm').length} OSM and ${features.filter(f => f.src === 'nhd').length} NHD features, ${coast.length} coastline runs`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [slug, ...what] = process.argv.slice(2);
  if (!slug || !what.length) { console.error('usage: fetch-course.mjs <slug> osm | trees | water | <hole>...'); process.exit(2); }
  const gi = process.argv.indexOf('--in'), g = JSON.parse(fs.readFileSync(gi > 0 ? process.argv[gi + 1] : path.join(HERE, 'fixture/golf.json'), 'utf8'));
  for (const w of what.filter((x, i, a) => x !== '--in' && a[i - 1] !== '--in')) {
    if (w === 'osm') await fetchOsm(slug, g.courses[slug]);
    else if (w === 'trees') await fetchTrees(slug, g.courses[slug].location);
    else if (w === 'water') await fetchWater(slug);
    else await fetchHole(slug, +w);
  }
}
