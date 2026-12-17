#!/usr/bin/env node
// fetchWater (fetch-course.mjs) against stubbed servers, offline: an error answered with HTTP 200
// is never cached as "no water", NHD pages are followed, nothing partial is written, and the
// whole fetch stops at its deadline (the render then falls back in time).
//
//   node engine/test/water-fetch-check.mjs
//
// Cases: a good answer is written; Overpass `remark: runtime error` (timeout, out of memory);
// Overpass without elements; NHD `{"error": …}`; NHD `exceededTransferLimit` (paged and joined);
// an exceeded limit with an empty page; a server that never answers, under a 3 s deadline. Exit 1
// on any failure.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'water-fetch-'));
process.env.GOLF_CACHE = tmp;
process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
const slug = 'test-course', dir = path.join(tmp, 'courses', slug), file = path.join(dir, `${slug}-water.json`);
fs.mkdirSync(dir, { recursive: true });
// one hole near the origin of a made-up course (lat, lon)
fs.writeFileSync(path.join(dir, `${slug}-osm.json`), JSON.stringify({ elements: [{ tags: { golf: 'hole', ref: '1', par: '4' }, geometry: [[37.7, -122.2], [37.701, -122.199]] }] }));
const { fetchWater, overpassElements, nhdPage } = await import('../fetch-course.mjs');
console.error = () => {};   // the fetch's retry warnings

const lake = { type: 'way', tags: { natural: 'water' }, geometry: [[-122.2, 37.7], [-122.199, 37.7], [-122.199, 37.701], [-122.2, 37.7]].map(([lon, lat]) => ({ lon, lat })) };
const nhdFt = ty => ({ type: 'Feature', properties: { ftype: ty }, geometry: { type: 'Polygon', coordinates: [[[-122.2, 37.7], [-122.1995, 37.7], [-122.1995, 37.7005], [-122.2, 37.7]]] } });
const json = b => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
// A stub server: overpass(), nhd(layer, offset) give the 200 bodies.
function serve({ overpass = () => ({ elements: [lake] }), nhd = () => ({ type: 'FeatureCollection', features: [] }), hang = false } = {}) {
  const calls = [];
  globalThis.fetch = (url, opts = {}) => {
    calls.push(url);
    if (hang) return new Promise((_, no) => opts.signal?.addEventListener('abort', () => no(Object.assign(new Error('timed out'), { name: 'TimeoutError' }))));
    if (url.includes('overpass')) return Promise.resolve(json(overpass()));
    const u = new URL(url), layer = +/MapServer\/(\d+)/.exec(u.pathname)[1];
    return Promise.resolve(json(nhd(layer, +(u.searchParams.get('resultOffset') || 0))));
  };
  return calls;
}
let fails = 0;
const check = (name, ok, extra = '') => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${extra ? `: ${extra}` : ''}`); };
const run = async (opts) => { fs.rmSync(file, { force: true }); try { await fetchWater(slug, opts); return null; } catch (e) { return e; } };
const noTemp = () => !fs.readdirSync(dir).some(f => f.includes('.tmp-'));

// 1. A good answer is written.
{
  serve({ nhd: L => ({ type: 'FeatureCollection', features: L === 12 ? [nhdFt(390)] : [] }) });
  const e = await run();
  const w = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  check('good answer: written', !e && w?.features.some(f => f.src === 'osm') && w.features.some(f => f.kind === 'nhd-390'), e?.message);
}
// 2. Overpass errors answered with HTTP 200.
for (const [name, body] of [
  ['Overpass timeout remark', { remark: 'runtime error: Query timed out in "query" at line 2 after 91 seconds.', elements: [lake] }],
  ['Overpass out-of-memory remark', { remark: 'runtime error: Query run out of memory using about 2048 MB of RAM.', elements: [] }],
  ['Overpass without elements', { version: 0.6 }],
]) {
  serve({ overpass: () => body });
  const e = await run();
  check(`${name}: throws, nothing written`, e && !fs.existsSync(file) && noTemp(), e?.message);
}
// 3. NHD errors answered with HTTP 200.
{
  serve({ nhd: () => ({ error: { code: 500, message: 'Error performing query operation', details: [] } }) });
  const e = await run();
  check('NHD error body: throws, nothing written', e && /NHD/.test(e.message) && !fs.existsSync(file) && noTemp(), e?.message);
}
// 4. NHD exceededTransferLimit: the next pages are fetched and joined.
{
  const calls = serve({ nhd: (L, off) => L !== 12 ? { features: [] } : off === 0 ? { features: [nhdFt(390), nhdFt(390)], exceededTransferLimit: true } : off === 2 ? { features: [nhdFt(436)], properties: { exceededTransferLimit: true } } : { features: [nhdFt(493)] } });
  const e = await run();
  const w = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  const n = w ? w.features.filter(f => f.src === 'nhd').length : 0;
  check('NHD exceededTransferLimit: paged and joined', !e && n === 4 && calls.filter(u => u.includes('/12/') && u.includes('resultOffset')).length === 2, e?.message || `${n} NHD features`);
}
{
  serve({ nhd: (L) => L === 9 ? { features: [], exceededTransferLimit: true } : { features: [] } });
  const e = await run();
  check('NHD exceeded limit with an empty page: throws, nothing written', e && !fs.existsSync(file), e?.message);
}
// 5. A server that never answers: the fetch gives up at its deadline, not after minutes of retries.
{
  serve({ hang: true });
  const keep = setInterval(() => {}, 500);   // a real request's socket keeps node running; the stub has none
  const t = Date.now(), e = await run({ deadline: Date.now() + 3000, tries: 3 }), s = (Date.now() - t) / 1000;
  clearInterval(keep);
  check('hanging server: stops at the deadline', e && s < 4.5 && !fs.existsSync(file), `${s.toFixed(1)} s, ${e?.message}`);
}
// 6. The answer checks on their own.
{
  let threw = 0;
  for (const b of [{ remark: 'runtime error: x' }, null, { elements: 3 }]) try { overpassElements(b); } catch { threw++; }
  check('overpassElements: rejects errors', threw === 3 && overpassElements({ remark: 'note', elements: [] }).length === 0);
  check('nhdPage: reads the limit', nhdPage({ features: [], exceededTransferLimit: true }).more && !nhdPage({ features: [] }).more);
}
if (fails) { process.stderr.write(`water-fetch-check: ${fails} failure(s)\n`); process.exit(1); }
console.log('water-fetch-check: all passed');
