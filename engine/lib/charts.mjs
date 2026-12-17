// Static SVG for the golf page, drawn at build time. Printed parts (grids, axes, course
// features) are plain SVG in scorecard-green; pencil parts go through rough.js here, with a
// fixed seed per chart, so the page ships finished paths and no drawing code.
import { pennantPath, aim, lineD } from '../src/wind.js';
import rough from 'roughjs/bundled/rough.esm.js';
import * as G from './golfdata.mjs';
import { washD, taperD } from './media.mjs';

const gen = rough.generator();
const G1 = 'var(--ink)', GL = 'var(--ink-l)', OR = 'var(--accent)';
// Marker colours (the infographic system): every module gets one, and colour
// carries meaning: red under par, blue over par, green course and good runs, orange the golfer's
// records and ball flight, yellow time of day, teal equipment.
const M = { red: 'var(--m-red)', blue: 'var(--m-blue)', navy: 'var(--m-navy)', green: 'var(--m-green)', yellow: 'var(--m-yellow)', teal: 'var(--m-teal)' };
const hero = (x, y, t, size = 22, anchor = 'start') => hand(x, y, t, size, anchor, 'ptext hero');
const r1 = v => Math.round(v * 10) / 10;
const trim = d => d.replace(/-?\d+\.\d+/g, n => String(r1(+n)));

// A pencil: every shape is rough.js output with stable seeds (per chart, so one chart's data
// never changes another's wobble), then drawn in its medium (media.mjs): a fill as a watercolour
// wash over the shape's outline, a stroke as a tapered pencil line. o.plain keeps rough.js's own
// strokes (the printed rules); { plain: true } for the whole pencil does the same for every stroke
// (the scorecard's marks: their draw-in animates the stroke itself, golf.js runCard).
export function pencil(seed, { plain = false } = {}) {
  let s = seed;
  const opts = (o = {}) => ({
    seed: s++, roughness: .9, bowing: .8, stroke: o.stroke || G1, strokeWidth: o.w ?? 1.1,
    fill: o.fill, fillStyle: o.fs || 'hachure', hachureGap: 2.6, fillWeight: .9, hachureAngle: -48, disableMultiStroke: !!o.single,
  });
  const rough = d => gen.toPaths(d).map(p => `<path d="${trim(p.d)}" stroke="${p.stroke}" stroke-width="${r1(p.strokeWidth)}" fill="${p.fill || 'none'}"/>`).join('');
  // mk(q): the rough.js drawable for options q; outline: the shape's own outline, for its wash
  const out = (mk, o = {}, outline = null) => {
    const q = opts(o);
    let r = o.fill && o.fill !== 'none' && outline ? washD(outline, o.fill, q.seed, o.fs === 'hachure' ? 'h' : '') : '';
    if (o.stroke === 'none') return r;
    const st = mk({ ...q, fill: undefined });
    return r + (plain || o.plain ? rough(st) : gen.toPaths(st).map(p => taperD(p.d, q.stroke, q.strokeWidth, q.seed)).join(''));
  };
  const ring = (cx, cy, rx, ry) => 'M' + Array.from({ length: 36 }, (_, i) => `${r1(cx + rx * Math.cos(i / 18 * Math.PI))},${r1(cy + ry * Math.sin(i / 18 * Math.PI))}`).join('L') + 'Z';
  return {
    line: (x1, y1, x2, y2, o) => out(q => gen.line(x1, y1, x2, y2, q), o),
    path: (d, o) => out(q => gen.path(d, q), o, d),
    circle: (cx, cy, r, o) => out(q => gen.circle(cx, cy, r * 2, q), o, ring(cx, cy, r, r)),
    ellipse: (cx, cy, rx, ry, o) => out(q => gen.ellipse(cx, cy, rx * 2, ry * 2, q), o, ring(cx, cy, rx, ry)),
    rect: (x, y, w, h, o) => out(q => gen.rectangle(x, y, w, h, q), o, `M${x},${y}L${x + w},${y}L${x + w},${y + h}L${x},${y + h}Z`),
    poly: (pts, o) => out(q => gen.linearPath(pts, q), o),
  };
}
const esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
export const hand = (x, y, t, size = 15, anchor = 'start', cls = 'ptext') =>
  `<text x="${r1(x)}" y="${r1(y)}" class="${cls}"${size ? ` font-size="${size}"` : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}>${esc(t)}</text>`;
const axis = (x, y, t, anchor = 'middle') => `<text x="${r1(x)}" y="${r1(y)}" class="axis"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}>${esc(t)}</text>`;
// Everything is hand-drawn: the "printed" rules and gridlines go through
// rough.js too, lighter than the pencil marks.
const RULE = { 'grid-faint': ['var(--grid-soft)', .8], 'grid-l': ['var(--grid)', 1], 'grid-l strong': ['var(--graphite)', 1.1] };
let ruleSeed = 7000;
function roughRules(printed, seed = ruleSeed += 37) {
  const pen = pencil(seed);
  return printed.replace(/<line class="([^"]+)" x1="([-\d.]+)" (?:y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"|x2="([-\d.]+)" y1="([-\d.]+)" y2="([-\d.]+)")\/>/g, (m, cls, x1, y1a, x2a, y2a, x2b, y1b, y2b) => {
    const [stroke, w] = RULE[cls] || ['var(--grid)', 1];
    return pen.line(+x1, +(y1a ?? y1b), +(x2a ?? x2b), +(y2a ?? y2b), { stroke, w, single: true, plain: true });
  }).replace(/<g class="grid-soft">([\s\S]*?)<\/g>/g, (m, inner) => inner.replace(/<line x1="([-\d.]+)" x2="([-\d.]+)" y1="([-\d.]+)" y2="([-\d.]+)"\/>/g, (mm, x1, x2, y1, y2) => pen.line(+x1, +y1, +x2, +y2, { stroke: 'var(--grid-soft)', w: .7, single: true, plain: true })));
}
// Text always sits above the marks ("not in the right Z ordering"): all <text> is lifted
// out of the drawing into a top layer, where CSS gives it a paper-coloured halo.
// o.seed: the printed rules' pencil (a tile's own, so the same rules draw the same in every year
// and stay still through a year switch); o.id: what the tile shows (years.js morphs a tile only
// between years with the same id, and cross-fades it otherwise: another hole, an empty slot).
const svg = (w, h, printed, pen, cls = '', label = '', hits = '', o = {}) => {
  const texts = [], lift = str => str.replace(/<text\b[\s\S]*?<\/text>/g, m => { texts.push(m); return ''; });
  const pr = lift(roughRules(printed, o.seed)), pn = lift(pen);
  // A chart with tap targets is a group (role="img" would hide its buttons from screen readers),
  // with one tab stop: the first point; arrow keys move between points (golf.js, roving tabindex).
  const role = !label ? ' aria-hidden="true"' : hits ? ` role="group" aria-label="${esc(label)}"` : ` role="img" aria-label="${esc(label)}"`;
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" class="${cls}"${o.id != null ? ` data-id="${esc(o.id).replace(/"/g, '&quot;')}"` : ''}${role}>${pr}<g class="pen"${hits ? ' aria-hidden="true"' : ''}>${pn}</g><g class="labels"${hits ? ' aria-hidden="true"' : ''}>${texts.join('')}</g>${hits ? `<g class="hits">${hits.replace('tabindex="-1"', 'tabindex="0"')}</g>` : ''}</svg>`;
};
// Text that must show in full (course names were cut off; no mid-word
// ellipses). fitLines tries the size, then a little smaller (down to minSize), then two lines
// (breaking at " · " first, else between words), then the same with middle words of a long name
// cut to initials ("Lakeside Hills T. Smith"). Widths are estimated (CH em per character, generous
// for the hand font); test/layout-check.mjs measures the real text and fails on any clipping.
const CH = .7, est = (t, size) => t.length * size * CH;
const abbrev = t => { const w = t.replace(/^The /, '').split(' '); return w.length > 2 ? [w[0], ...w.slice(1, -1).map(x => /^[A-Z]/.test(x) ? x[0] + '.' : x), w[w.length - 1]].join(' ') : w.join(' '); };
function split2(t) {
  const parts = t.includes(' · ') ? t.split(' · ') : t.split(' '), sep = t.includes(' · ') ? ' · ' : ' ';
  let best = null;
  for (let k = 1; k < parts.length; k++) { const a = parts.slice(0, k).join(sep), b = parts.slice(k).join(sep), m = Math.max(a.length, b.length); if (!best || m < best.m) best = { m, lines: [a, b] }; }
  return best ? best.lines : [t];
}
export function fitLines(t, size, w, { minSize = size - 2, lines = 2 } = {}) {
  for (const cand of [t, t.replace(/^The /, ''), abbrev(t)]) {
    for (let s = size; s >= minSize - 1e-9; s -= .5) if (est(cand, s) <= w) return { lines: [cand], size: s };
    if (lines > 1) { const two = split2(cand); if (two.length === 2) for (let s = size; s >= minSize - 1e-9; s -= .5) if (Math.max(...two.map(x => est(x, s))) <= w) return { lines: two, size: s }; }
  }
  const two = lines > 1 ? split2(abbrev(t)) : [abbrev(t)];
  return { lines: two, size: Math.max(6, Math.min(minSize, w / (Math.max(...two.map(x => x.length)) * CH))) };   // last resort: smaller still, never cut
}
// hand lettering that fits a width; a second line goes below the first (dy), or above with up
// One <text> with a <tspan> per line. The size is a style, so it outranks the stylesheet's size
// for a class like axis.
const handFit = (x, y, t, size, w, anchor = 'start', cls = 'ptext', { up = false, mid = false, minSize, lines } = {}) => {
  const f = fitLines(t, size, w, { minSize, lines }), dy = f.size * 1.12, y0 = y - (f.lines.length - 1) * dy * (up ? 1 : mid ? .55 : 0);
  return `<text x="${r1(x)}" y="${r1(y0)}" class="${cls}" style="font-size:${f.size}px"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}>${f.lines.map((l, i) => `<tspan x="${r1(x)}"${i ? ` dy="${r1(dy)}"` : ''}>${esc(l)}</tspan>`).join('')}</text>`;
};
// the caption line at the foot of a tile; two lines end on the same baseline
const caption = t => handFit(6, 98, t, 11, 148, 'start', 'ptext', { up: true, minSize: 10 });
// Tap targets for data points: invisible, a little larger than the mark;
// golf.js shows the detail in a hand-lettered note. One tab stop per chart; arrows move within it.
const hit = (x, y, r, text) => `<circle class="hit" cx="${r1(x)}" cy="${r1(y)}" r="${r}" tabindex="-1" role="button" aria-label="${esc(text)}" data-tip="${esc(text)}"/>`;
const hitRect = (x, y, w, h, text) => `<rect class="hit" x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" tabindex="-1" role="button" aria-label="${esc(text)}" data-tip="${esc(text)}"/>`;
const sign = v => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v);
const roundTip = (g, r) => { const t = G.total(r), par = G.parScored(g, r); return `${G.local(r.start).long} · ${g.courses[r.course]?.short || ''}${G.holesNote(r)} · ${t}${G.thru(r)} (${sign(t - par)})`; };
const MONTHS = 'JFMAMJJASOND';
const dayFrac = iso => { const t = G.local(iso), dim = new Date(Date.UTC(t.y, t.mo, 0)).getUTCDate(); return (t.mo - 1 + (t.d - .5) / dim) / 12; };

// ---------- the scorecard grid ----------
function mark(d) {
  const p = pencil(900 + d * 7, { plain: true });
  if (d <= -2) return `<svg class="mk" viewBox="0 0 30 30" aria-hidden="true"><g class="pen">${p.circle(15, 15, 11.5, { stroke: M.red, w: 1.6 })}${p.circle(15, 15, 14.5, { stroke: M.red, w: 1.3 })}</g></svg>`;
  if (d === -1) return `<svg class="mk" viewBox="0 0 30 30" aria-hidden="true"><g class="pen">${p.circle(15, 15, 11.5, { stroke: M.red, w: 1.7 })}</g></svg>`;
  if (d === 1) return `<svg class="mk" viewBox="0 0 30 30" aria-hidden="true"><g class="pen">${p.rect(4, 4, 22, 22, { stroke: M.blue, w: 1.5 })}</g></svg>`;
  if (d >= 2) return `<svg class="mk" viewBox="0 0 30 30" aria-hidden="true"><g class="pen">${p.rect(5, 5, 20, 20, { stroke: M.navy, w: 1.4 })}${p.rect(1.5, 1.5, 27, 27, { stroke: M.navy, w: 1.3 })}</g></svg>`;
  return '';
}
export function scorecard(g, r, name) {
  // Yards: from golf.json, else the OSM hole line (tee to green); the row is dropped if neither.
  const C = g.courses[r.course], P = G.pars(g, r), geoY = G.courseGeo(r.course), proj = G.projector(...C.location);
  const refOf = k => G.osmRef(g, r, k);   // the matched OSM hole, not the same number
  const Y = C.holes.map((h, i) => h.yards || (geoY?.holes[refOf(i + 1)] ? Math.round(G.polyLen(geoY.holes[refOf(i + 1)].line.map(proj.m)) * G.YD) : null));
  // A partial round's unscored holes (null) are left blank but for a pencil dash; the totals count
  // the scored holes only, against their own par.
  const hasY = Y.filter(Boolean).length >= Math.min(9, r.holes.length), S = r.holes.map(h => h?.strokes ?? null), U = r.holes.map(h => h?.putts), hasU = r.source !== 'reconstructed' || U.some(u => u != null);   // a reconstructed round with no putts on its card has no Putts row
  const n = r.holes.length, F = [...Array(Math.min(9, n)).keys()], B = n > 9 ? [...Array(n - 9).keys()].map(i => i + 9) : [];
  const sum = (a, idx) => idx.reduce((s, i) => s + (a[i] ?? 0), 0);
  const isBest = G.counted(r) && G.year(g).best === r;
  const dash = `<svg class="mk" viewBox="0 0 30 30" aria-hidden="true"><g class="pen">${pencil(5150, { plain: true }).line(9, 16, 21, 14.5, { w: 1.3 })}</g></svg>`;
  const groups = cols => {
    const rows = { hole: `<th class="lab" scope="row">Hole</th>`, yds: `<th class="lab" scope="row">Yards</th>`, par: `<th class="lab" scope="row">Par</th>`,
      me: `<th class="lab me" scope="row">${name}</th>`, pt: `<th class="lab" scope="row">Putts</th>` };
    for (const [idx, label] of cols) {
      for (const i of idx) {
        rows.hole += `<th scope="col">${i + 1}</th>`; rows.yds += `<td>${Y[i] ?? ''}</td>`; rows.par += `<td>${P[i]}</td>`;
        rows.me += S[i] == null ? `<td class="s blank" aria-label="not scored">${dash}</td>` : `<td class="s">${mark(S[i] - P[i])}<span class="pv-n">${S[i]}</span></td>`; rows.pt += `<td class="p"><span class="pv-n">${U[i] ?? ''}</span></td>`;
      }
      const all = label === 'Tot' ? [...F, ...B] : idx, cls = 'tot' + (label === 'Tot' ? ' grand' : '');
      const circle = label === 'Tot' && isBest ? `<svg class="mk best" viewBox="0 0 40 30" aria-hidden="true"><g class="pen">${pencil(77, { plain: true }).ellipse(20, 15, 17, 12.5, { stroke: OR, w: 1.8 })}</g></svg>` : '';
      rows.hole += `<th class="${cls}" scope="col">${label}</th>`; rows.yds += `<td class="${cls}">${sum(Y, all)}</td>`; rows.par += `<td class="${cls}">${sum(P, all)}</td>`;
      rows.me += `<td class="${cls} s">${circle}<span class="pv-n">${sum(S, all)}</span></td>`; rows.pt += `<td class="${cls} p"><span class="pv-n">${sum(U, all)}</span></td>`;
    }
    return `<table class="sc">${Object.entries(rows).filter(([k]) => (k !== 'yds' || hasY) && (k !== 'pt' || hasU)).map(([k, v]) => `<tr class="${k}">${v}</tr>`).join('')}</table>`;
  };
  // Front and back nine have the same columns so their cells line up; the round's
  // total sits at the top of the card instead of in a column of its own.
  const wide = groups(B.length ? [[F, 'Out'], [B, 'In']] : [[F, 'Out']]);
  const split = B.length ? groups([[F, 'Out']]) + groups([[B, 'In']]) : wide;
  const total = sum(S, [...F, ...B]), par = G.parScored(g, r), d = total - par;
  // The round's total and its best-of-the-year ring go in the card's header (build-page.mjs).
  const ring = isBest ? `<svg class="mk best" viewBox="0 0 40 30" aria-hidden="true"><g class="pen">${pencil(77, { plain: true }).ellipse(20, 15, 17, 12.5, { stroke: OR, w: 1.8 })}</g></svg>` : '';
  return { wide, split, total, over: d, isBest, ring, thru: G.isPartial(r) ? G.scored(r) : null };
}

// ---------- the year ----------
// Find a spot for a callout that keeps clear of the plotted line: try below, above, then further.
// x is the right end of the text, tw its width; its box is [x - tw, ty - 11, x, ty + 3]. avoid:
// boxes [x0, y0, x1, y1] the text must never touch (another callout, the handicap legend).
const boxHit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
function clearSpot(pts, x, y, tw, w, h, avoid = []) {
  const lineY = px => { for (let i = 1; i < pts.length; i++) if (px <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], t = (px - x0) / ((x1 - x0) || 1); return y0 + (y1 - y0) * t; } return pts[pts.length - 1][1]; };
  const free = ty => !avoid.some(b => boxHit([x - tw, ty - 11, x, ty + 3], b));
  for (const dy of [30, -24, 44, -38, 58, -52, -66, -80]) {
    const ty = y + dy; if (ty < 16 || ty > h - 30 || !free(ty)) continue;   // never down among the month labels
    let ok = true;
    for (let px = x - tw; px <= x + 4; px += 4) { const ly = lineY(px); if (Math.abs(ly - (ty - 5)) < 13) { ok = false; break; } }
    if (ok) return ty;
  }
  // nothing clear near the point: the top of the chart, with a long leader (under anything in the way)
  let ty = 18;
  while (!free(ty) && ty < h - 30) ty += 2;
  return ty;
}

// Marks are grouped for the year switch's morph (src/years.js): each point a g.dot (and a round's
// stem a g.stem) carrying its user-unit position, the line g.ln, the wash g.wash, a callout g.co.
// Static markup only; nothing in a chart SVG ever animates.
// ---------- one scale for every year (2026-12-15: "The y axis min and max value should
// remain ... Apply to all relevant cells") ----------
// Each value axis covers every year the page shows, so a year switch leaves the axis still and
// values compare across years: the handicap axis spans every index any year's chart draws (its
// points and the value carried in), Every round's every 18-hole total, the longest drive's ruler
// the longest drive of any year; Every round keeps its 9-hole lane in every year if any year has
// one (its scale's height never changes). Computed once per golf.json.
const sharedOf = new WeakMap();
export function shared(g) {
  let s = sharedOf.get(g); if (s) return s;
  const Ys = G.years(g), yd = Ys.map(Y => G.year(g, Y)), all = (g.handicap?.history || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const hv = Ys.flatMap(Y => { const inYear = all.filter(p => +p.date.slice(0, 4) === Y), before = all.filter(p => +p.date.slice(0, 4) < Y).pop(); return inYear.length ? [...(before ? [before] : []), ...inYear].map(p => p.index) : []; });
  const sc = yd.flatMap(y => y.full.map(G.total)), drives = yd.map(y => y.drive?.longestDrive.yards).filter(Boolean);
  s = {
    hcp: hv.length ? [Math.floor(Math.min(...hv) - .4), Math.ceil(Math.max(...hv) + .4)] : null,
    score: sc.length ? [Math.floor((Math.min(...sc) - 1) / 5) * 5, Math.ceil((Math.max(...sc) + 1) / 5) * 5] : null,
    lane: yd.some(y => y.nine.length || (y.partial || []).length),
    drive: Math.max(300, ...drives.map(d => Math.ceil((d + 10) / 50) * 50)),
    // the bars: one length for a count in every year (the most swings of a club, the most rounds at a course, any year)
    club: Math.max(1, ...yd.map(y => y.topClubs[0]?.[1] || 0)),
    course: Math.max(1, ...yd.flatMap(y => Object.values(y.byCourse))),
  };
  sharedOf.set(g, s); return s;
}
export function handicapChart(g, w, h, yr = G.currentYear(g)) {
  // Only one year (Garmin's history runs back years); the last earlier value carries in, drawn as a
  // faint dotted lead-in to the year's first round (2026-12-14: as a full segment it drew a false
  // slope, 13.9 in January to 18.4 in September 2025, across months with no golf).
  const all = g.handicap.history.slice().sort((a, b) => a.date.localeCompare(b.date));
  const inYear = all.filter(p => +p.date.slice(0, 4) === yr), before = all.filter(p => +p.date.slice(0, 4) < yr).pop();
  const upTo = all.filter(p => +p.date.slice(0, 4) <= yr), off = upTo.length - inYear.length;   // all history to the year's end
  const priorLow = Math.min(...all.slice(0, off).map(p => p.index));   // Infinity in the first year
  const H = before && inYear.length ? [{ date: `${yr}-01-01`, index: before.index, carry: true }, ...inYear] : inYear;
  const endV = (inYear.length ? inYear[inYear.length - 1].index : before?.index ?? g.handicap.index);
  if (H.length < 2) return svg(w, h, '', hand(8, h / 2, `${endV.toFixed(1)}${yr === G.currentYear(g) ? ' now' : ` in ${yr}`}`, 16), 'chart', `Handicap index ${endV}`);
  const vals = H.map(p => p.index);
  const [lo, hi] = shared(g).hcp || [Math.floor(Math.min(...vals) - .4), Math.ceil(Math.max(...vals) + .4)];   // every year's range
  const L = 26, R = w - 12, T = 12, Bm = h - 22;   // left: the index axis (fits three digits)
  const X = iso => L + dayFrac(iso) * (R - L), Yv = v => T + (hi - v) / (hi - lo) * (Bm - T);
  const step = hi - lo > 6 ? 2 : 1;
  let pr = '';
  for (let v = lo; v <= hi; v += step) pr += `<line class="grid-faint" x1="${L}" x2="${R}" y1="${r1(Yv(v))}" y2="${r1(Yv(v))}"/>` + axis(L - 5, Yv(v) + 4, String(v), 'end');
  pr += `<line class="grid-l" x1="${L}" x2="${R}" y1="${Bm}" y2="${Bm}"/>`;
  [...MONTHS].forEach((m, k) => pr += axis(L + (k + .5) / 12 * (R - L), h - 6, m));
  const p = pencil(101), pts = H.map(q => [X(q.date), Yv(q.index)]);
  // A light hatched wash under the line, the line in ink: green where it fell (better), grey
  // where it rose; hollow points, new lows in orange (the blue blob was hard to read).
  const c0 = H[0].carry ? 1 : 0, wp = pts.slice(c0);   // the wash starts at the year's first round
  let pen = '<g class="wash">' + p.path(`M${r1(wp[0][0])},${Bm} L${wp.map(q => q.map(r1).join(',')).join(' L')} L${r1(wp[wp.length - 1][0])},${Bm} Z`, { fill: M.blue, stroke: 'none', fs: 'hachure', w: .5 }) + '</g><g class="ln">';
  for (let i = 1; i < pts.length; i++) pen += i === 1 && c0
    ? `<path d="M${r1(pts[0][0])},${r1(pts[0][1])} L${r1(pts[1][0])},${r1(pts[1][1])}" stroke="${GL}" stroke-width="1.2" stroke-dasharray="1.5 4" stroke-linecap="round" fill="none"/>`
    : p.line(...pts[i - 1], ...pts[i], { stroke: vals[i] < vals[i - 1] ? M.green : vals[i] > vals[i - 1] ? GL : G1, w: 2, single: true });
  pen += '</g>';
  let low = priorLow, hits = '';   // a new low beats every earlier value, earlier years included
  pts.forEach(([x, y], i) => {
    if (i === 0 && c0) {   // the carried-in value: a note, not a point of this year
      pen += hand(x + 4, y - 6, `from ${vals[0].toFixed(1)}`, 10, 'start', 'ptext faint');
      hits += hit(x, y, 9, `${vals[0].toFixed(1)} carried in from ${yr - 1}`); return;
    }
    const isLow = vals[i] < low && i > 0; low = Math.min(low, vals[i]);   // the first value ever is no "new" low
    pen += `<g class="dot" data-i="${i}" data-x="${r1(x)}" data-y="${r1(y)}">` + (isLow ? p.circle(x, y, 3.2, { fill: OR, stroke: OR, fs: 'solid', w: .8 }) : p.circle(x, y, 2.6, { stroke: G1, w: 1 })) + (i === pts.length - 1 ? p.circle(x, y, 4, { fill: OR, stroke: OR, fs: 'solid' }) : '') + '</g>';
    const r = g.rounds.find(q => q.start.slice(0, 10) === H[i].date), d = i ? +(vals[i] - vals[i - 1]).toFixed(1) : 0;
    hits += hit(x, y, 9, `${G.local(H[i].date).day} · ${vals[i].toFixed(1)}${i ? ` (${d < 0 ? 'down' : d > 0 ? 'up' : 'no change'}${d ? ' ' + Math.abs(d).toFixed(1) : ''})` : ''}${isLow ? ' · a new low' : ''}${r ? ' · after ' + G.total(r) + ' at ' + (g.courses[r.course]?.short || '') + G.holesNote(r) : ''}`);
  });
  // The callouts (the milestone, then any notes) and the legend never overlap, whatever the data
  // (2026-12-15: 2024's "first time under 14" found no clear spot by its point and went to the
  // top, under the legend). Plan the callouts, then put the legend in a top corner none of them
  // (nor the carried-in note) touches: the right, else the left. If both are taken, the legend
  // keeps the right and the callouts are planned again around it.
  const ms0 = G.handicapMilestone(upTo, off), ms = ms0 && { ...ms0, i: ms0.i - off + c0 };   // against all history, placed in this year's points
  const cos = [...(ms ? [{ i: ms.i, text: ms.text, ring: true }] : []),
    ...(g.notes || []).filter(n => n.chart === 'handicap' && +n.date.slice(0, 4) === yr).map(n => ({ i: H.findIndex(q => q.date >= n.date), text: n.text })).filter(c => c.i >= 0)];
  const plan = avoid => {
    const taken = [...avoid];
    return cos.map(c => {
      const [ax, ay] = pts[c.i], tw = c.text.length * 6.2, left = ax > (L + R) / 2, tx = left ? ax - 10 : ax + 10, x1 = left ? tx : tx + tw;
      const ty = clearSpot(pts, x1, ay, tw, w, h, taken), box = [x1 - tw - 2, ty - 11, x1 + 2, ty + 3];
      taken.push(box);
      return { ...c, ax, ay, tx, ty, left, box };
    });
  };
  const legend = 'green: falling (better)', lw = legend.length * 6;   // the axis face, at its widest (11.5 px)
  const spots = [[R, 'end', [R - lw, 0, R, 13]], [L + 4, 'start', [L + 4, 0, L + 4 + lw, 13]]];
  const carry = c0 ? [[pts[0][0] + 4, pts[0][1] - 15, pts[0][0] + 4 + 9 * 5.2, pts[0][1] - 3]] : [];   // "from 13.0"
  let placed = plan([]), spot = spots.find(([, , b]) => ![...placed.map(c => c.box), ...carry].some(a => boxHit(a, b)));
  if (!spot) { spot = spots[0]; placed = plan([spot[2]]); }
  for (const c of placed) {
    if (c.ring) pen += '<g class="co">' + p.circle(...pts[c.i], 4.2, { w: 1.2 });   // the milestone; a note has no group
    pen += p.path(`M${r1(c.ax)},${r1(c.ay + (c.ty > c.ay ? 4 : -4))} Q${r1((c.ax + c.tx) / 2 + (c.left ? 6 : -6))},${r1((c.ay + c.ty) / 2)} ${r1(c.tx)},${r1(c.ty - 4)}`, { stroke: GL, w: 1 });
    pen += hand(c.tx + (c.left ? -2 : 2), c.ty, c.text, 13, c.left ? 'end' : 'start', 'ptext') + (c.ring ? '</g>' : '');
  }
  pr += axis(spot[0], 10, legend, spot[1]);   // the value itself is in the header
  return svg(w, h, pr, pen, 'chart', `Handicap index through ${yr}, from ${vals[0]} to ${endV}`, hits, { seed: 7301 + w });   // (its rules the same in every year: still through a switch)
}

export function roundsChart(g, y, w, h) {
  if (!y.rounds.length) return svg(w, h, '', hand(8, h / 2, `no rounds in ${y.year}`, 14, 'start', 'ptext faint'), 'chart', `No rounds in ${y.year}`);
  // 9-hole rounds are shown but not scored against the 18s: a hollow mark at
  // the date in a lane of their own under the score scale (its own label, no score position, no
  // stem, never a ring). The 18s' scale and stems end above the lane.
  const S = y.full.map(G.total), [lo, hi] = shared(g).score || [80, 100];   // every year's range
  // Partial rounds share the lane: a total over some of the holes has no place
  // on the 18s' scale. After the 9s, so a year switch still pairs the points in order.
  const aside = [...y.nine, ...(y.partial || [])], np = aside.length - y.nine.length;
  const L = 26, R = w - 8, T = 22, Bm = h - 22, lane = shared(g).lane ? 18 : 0, Sb = Bm - lane, ly = Bm - 8;   // lower scores at the top: better is up (the lane kept in every year if any has it)
  const X = iso => L + dayFrac(iso) * (R - L), Yv = s => T + (s - lo) / (hi - lo) * (Sb - T);
  let pr = `<line class="grid-l" x1="${L}" x2="${R}" y1="${Bm}" y2="${Bm}"/>`;
  // the scale's labels every 5, or every 10 when a wide range (the Arccos years, 75 to 115) would
  // crowd them (they touched at 12 units apart where the tile shrinks the drawing, 1099 px); the faint grid stays every 5
  const step = (Sb - T) * 5 / (hi - lo) < 14 ? 10 : 5;
  if (S.length) for (let v = lo; v <= hi; v += 5) pr += `<line class="grid-faint" x1="${L}" x2="${R}" y1="${r1(Yv(v))}" y2="${r1(Yv(v))}"/>` + ((lane && v === hi) || v % step ? '' : axis(L - 5, Yv(v) + 4, String(v), 'end'));   // the lane's label takes the lowest score's place
  if (aside.length) pr += axis(L - 5, ly + 4, np ? (y.nine.length ? '9h/p' : 'part') : '9h', 'end');
  [...MONTHS].forEach((m, k) => pr += axis(L + (k + .5) / 12 * (R - L), h - 6, m));
  const up = '↑ lower is better', key = aside.length ? (np ? (y.nine.length ? '○ 9 holes or unfinished, not scored' : '○ unfinished, not scored') : '○ 9h: 9 holes, not scored') : '';
  if (S.length) pr += axis(4, 11, up, 'start');
  if (aside.length) pr += axis(R, 11, key, 'end');
  const p = pencil(202), pts = y.full.map(r => [X(r.start), Yv(G.total(r))]);
  let pen = S.length ? '' : hand(L + 4, T + 18, `no 18-hole rounds in ${y.year}`, 13, 'start', 'ptext faint');
  const pbs = new Set(G.newBests(y));   // beat every earlier 18, earlier years included
  y.full.forEach((r, i) => {
    const [x, yv] = pts[i];
    pen += `<g class="stem" data-i="${i}" data-x="${r1(x)}" data-y="${r1(yv)}" data-b="${Sb}">` + p.line(x, Sb - 1, x, yv + 3, { stroke: M.blue, w: 1.1 }) + `</g><g class="dot" data-i="${i}" data-x="${r1(x)}" data-y="${r1(yv)}">` + p.circle(x, yv, 3, { fill: M.blue, stroke: M.blue, fs: 'solid', w: 1 });
    if (pbs.has(r)) pen += p.circle(x, yv, 6.5, { stroke: r === y.best ? OR : G1, w: 1.2 });
    pen += '</g>';
  });
  const p9 = pencil(209), n9 = aside.map(r => [X(r.start), ly]);
  aside.forEach((r, k) => {   // after the 18s' points (a year switch pairs points in order)
    const [x, yv] = n9[k];
    pen += `<g class="dot nine" data-i="${y.full.length + k}" data-x="${r1(x)}" data-y="${yv}">` + p9.circle(x, yv, 3.2, { stroke: M.blue, w: 1.3 }) + '</g>';
  });
  // a small legend instead of a title: the ring marks a new best

  // Milestone notes: a scatter of stems, not a line, so each note goes where its box crosses the
  // fewest stems and points, never over the legends at the top or another note (the Arccos years'
  // dense summers put "76, into the 70s" across the stems and "broke 85" on the 9h legend).
  const boxes = [[0, 0, 4 + up.length * 5, 15], ...(aside.length ? [[R - key.length * 5, 0, w, 15]] : [])];
  const over = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const cost = bx => {
    if (bx[0] < 2 || bx[2] > w - 2 || bx[1] < 13 || bx[3] > Sb - 1 || boxes.some(b => over(b, bx))) return Infinity;
    let c = 0;
    pts.forEach(([px, py]) => { if (px > bx[0] - 4 && px < bx[2] + 4 && py - 7 < bx[3] && Sb > bx[1]) c += py + 7 > bx[1] && py - 7 < bx[3] ? 4 : 1; });   // a point (and its ring) 4, a stem 1
    return c;
  };
  for (const m of G.scoreMilestones(y)) {
    const i = y.full.indexOf(m.r), [x, yv] = pts[i], strong = m.r === y.best, tw = m.text.length * (strong ? 7.2 : 6.2), pref = x > (L + R) / 2;
    let best = null;
    for (const left of [pref, !pref]) for (const dy of [-22, 24, -34, 36, -46, 48, -58, -70]) {
      const tx = left ? x - 12 : x + 12, ty = yv + dy, bx = [left ? tx - 2 - tw : tx, ty - 12, left ? tx : tx + 2 + tw, ty + 3], c = cost(bx);
      if (!best || c < best.c) best = { c, tx, ty, left, bx };
    }
    if (!best || best.c === Infinity) { const left = pref, tx = left ? x - 12 : x + 12; best = { tx, ty: clearSpot(pts, left ? tx : tx + tw, yv, tw, w, h), left, bx: null }; }
    const { tx, ty, left } = best;
    if (best.bx) boxes.push(best.bx);
    pen += '<g class="co">' + p.path(`M${r1(x)},${r1(yv + (ty > yv ? 7 : -7))} Q${r1((x + tx) / 2)},${r1((yv + ty) / 2 + 3)} ${r1(tx)},${r1(ty - 4)}`, { stroke: GL, w: 1 });
    pen += hand(tx + (left ? -2 : 2), ty, m.text, strong ? 15 : 13, left ? 'end' : 'start', strong ? 'ptext strong' : 'ptext') + '</g>';
  }
  const hits = y.full.map((r, i) => hit(pts[i][0], pts[i][1], 8, roundTip(g, r) + (pbs.has(r) ? ' · a new best' : ''))).join('')
    + aside.map((r, k) => hit(n9[k][0], n9[k][1], 7, roundTip(g, r) + ' · not counted toward bests')).join('');
  const n = y.nine.length, parts = [n ? `${n} nine-hole round${n === 1 ? '' : 's'}` : '', np ? `${np} unfinished round${np === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ');
  const nines = parts ? `${S.length ? ', and ' : ''}${parts}, in their own lane, not counted toward bests` : '';
  return svg(w, h, pr, pen, 'chart', `Every round of ${y.year}: ${S.length ? `${S.length} eighteen-hole round${S.length === 1 ? '' : 's'}, best ${G.total(y.best)}` : ''}${nines}`, hits, { seed: 7302 + w });
}

// ---------- 2026, in numbers: ten drawn tiles (160 x 104) ----------
// Garmin club names -> the standard short codes golfers write on a card.
export function clubCode(name) {
  const n = String(name).toLowerCase().trim(), num = (n.match(/\d+/) || [''])[0];
  if (/driver/.test(n)) return 'D';
  if (/putt/.test(n)) return 'P';
  if (/wood/.test(n)) return `${num || 3}W`;
  if (/hybrid|rescue/.test(n)) return `${num}H`;
  if (/pitch|^pw$/.test(n)) return 'PW';
  if (/gap|approach|^gw$|^aw$/.test(n)) return 'GW';
  if (/sand|^sw$/.test(n)) return 'SW';
  if (/lob|^lw$/.test(n)) return 'LW';
  if (/wedge/.test(n)) return num ? `${num}°` : 'W';
  if (/iron|^\d+i$/.test(n)) return `${num}i`;
  return name.length > 4 ? name.slice(0, 3) : name;
}
const TW = 160, TH = 104;
const tile = (printed, pen, label, hits = '', o = {}) => svg(TW, TH, printed, pen, 'tile-svg', label, hits, { id: 'v', ...o });
// A year switch tweens a tile's values instead of redrawing it (src/years.js). A mark that moves
// is a <g class="tw"> with a key (the same mark in another year has the same key) and its
// geometry, data-g: a box "x y w h" (moved and stretched onto the other year's box; a zero side
// isn't stretched), or with data-m="line" a segment "x1 y1 x2 y2" (turned and stretched along
// itself, so the pencil keeps its width). data-grow="x" or "y": it grows from nothing at its start
// (a bar), where another mark fades in. A number that counts is a <text data-k>; data-f and data-v
// when it isn't written as a plain number (a clock time, the sun's angle).
const qa = t => esc(t).replace(/"/g, '&quot;');
const tw = (k, gm, inner, o = {}) => `<g class="tw" data-k="${qa(k)}" data-g="${gm.map(r1).join(' ')}"${o.line ? ' data-m="line"' : ''}${o.grow ? ` data-grow="${o.grow}"` : ''}>${inner}</g>`;
const tk = (k, t, o = {}) => t.replace(/<text /g, `<text data-k="${qa(k)}"${o.f ? ` data-f="${o.f}" data-v="${o.v}"` : ''} `);
// opts.sky: the sunrise sprites' URLs, { light, dark } (build-page.mjs); without them the tile has no sky.
// opts.groupKeys: the Misses by club groups every year shows (the union over the years), so a year
// missing one keeps its place as an empty target and the four never re-space between years.
// Each entry is [label, svg, colour, { key, wide?, empty? }]. A tile without enough data this year
// is still returned, as an empty slot (a pencil dash and why): the page keeps every slot any year
// fills, so the grid is the same for every year and a year switch never moves a tile.
// The Earliest tee sun at its real height: the elevation at the tee time
// (golfdata teeSun) on a scale of the tile's sky, the horizon line 0 degrees and SUN_TOP degrees
// SUN_H units above it (the rays then just reach the sky's top). The sprite's sun (make-sky.mjs) has
// its centre 18 of the sky's 52 units above the horizon; it is moved there by a transform (golf.css
// --sun), with the skies' final opacities: twilight below the horizon, warm low, paler high.
const SUN_TOP = 35, SUN_H = 30, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function sunPlace(e) {
  const up = clamp(e, -20, SUN_TOP) / SUN_TOP * SUN_H;   // the centre, units above the horizon
  return {
    y: +((18 - up) / 52 * 100).toFixed(1),   // % of the sky's height, as translateY
    o0: +clamp(-e / 12, 0, .7).toFixed(2),   // night
    o1: +(e < 0 ? 1 : clamp(.5 - e / 20, 0, .5)).toFixed(2),   // first light
    o2: +(e < 0 ? clamp(1 + e / 8, .15, 1) : e < 10 ? 1 : clamp(1 - (e - 10) / 40, .55, 1)).toFixed(2),   // sunrise, paler as it climbs
    o4: e < 0 ? 0 : 1,   // rays only once it is up
  };
}
const skyAt = e => { if (e == null) return ''; const q = sunPlace(e); return `;--sun:translateY(${q.y}%);--o0:${q.o0};--o1:${q.o1};--o2:${q.o2};--o4:${q.o4}`; };
const sunSaid = e => {
  if (e == null) return null;
  const v = Math.abs(e), d = v < 10 ? v.toFixed(1) : String(Math.round(v)), where = e < 0 ? 'below' : 'above';
  return { short: `sun ${d}° ${e < 0 ? 'down' : 'up'}`, long: `the sun ${d}° ${where} the horizon` };
};
// a putt's place in its row: from its key, so it sits in the same spot in every build
const jitter = k => { let h = 2166136261; for (const c of k) h = Math.imul(h ^ c.charCodeAt(0), 16777619); const a = (h >>> 0) / 4294967296; h = Math.imul(h ^ 0x9e37, 16777619); return [a, (h >>> 0) / 4294967296]; };
const median = v => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const SRC = { arccos: 'Arccos', garmin: 'Garmin', golfpad: 'Golf Pad', manual: 'logged by hand' };
const srcName = k => SRC[k] || k.replace(/_/g, ' ');
const anyPuttsOf = new WeakMap();
export const anyPutts = g => { let v = anyPuttsOf.get(g); if (v == null) anyPuttsOf.set(g, v = g.rounds.some(r => r.holes.some(h => h && typeof h.firstPuttFt === 'number'))); return v; };
// Where the putting tile's ball rests in the still (and with reduced motion): just past the cup, as
// if it had lipped out. Inches from the cup centre on the green (x right, z toward the camera): out
// of the rim at angle E on its tangent, thrown a little outward, and a trickle of L (18 in/s slowing
// at 28 in/s²). golf.js moves the ball relative to it (data-putt).
const lipRest = (R = 3.65, E = Math.PI / 3, L = 18 * 18 / 56) => { const t = [Math.sin(E) + .3 * Math.cos(E), -Math.cos(E) + .3 * Math.sin(E)], n = Math.hypot(...t); return [R * Math.cos(E) + t[0] / n * L, R * Math.sin(E) + t[1] / n * L]; };
// The flag in its hole at the end of the Putts per hole bars (2026-12-16): painted in
// watercolour, not pencil, so it sits in the tile's printed layer, outside g.pen (whose pencil and
// washes are plain geometry, media.mjs). It keeps its own SVG watercolour filters (approved
// them as painted): it is the same in every year, so a switch never moves or copies it. Seen as the 3D holes are (scene.js: fov 30, phi .97, so about 34 degrees above the green,
// looking down the line from a little to the side) and to scale: the stick 7 ft (84 in), the flag
// 20 x 14 in; the cup (4.25 in) and the ball (1.68 in) 1.75x, or they'd be a dot and a speck on a
// phone (picked 1.75x over true scale). Each wash: a slow edge bleed (low-frequency
// displacement), the interior lighter and the edge darker (pigment pooled where it dried), and soft
// patches where the paper shows. The colours are golf.css's (.wcp, light and dark). The same in every
// year (fixed seeds), so a switch leaves it still; filter ids carry the year (a switch has two years'
// tiles in the page at once). Decoration only: aria-hidden.
function flagInHole(year) {
  const EL = Math.PI / 2 - .97, sq = Math.sin(EL), up = Math.cos(EL);
  const gy = 88, cupX = 330, U = (gy - 8) / (84 * up), BIG = 1.75;
  const cupR = 4.25 / 2 * U * BIG, ballR = 1.68 / 2 * U * BIG, id = k => `wc${year}${k}`;
  const wc = (k, seed, bleed) => `<filter id="${id(k)}" x="-25%" y="-40%" width="150%" height="180%" color-interpolation-filters="sRGB">`
    + `<feTurbulence type="fractalNoise" baseFrequency=".03" numOctaves="2" seed="${seed}" result="n"/>`
    + `<feDisplacementMap in="SourceGraphic" in2="n" scale="${bleed}" xChannelSelector="R" yChannelSelector="G" result="d"/>`
    + `<feGaussianBlur in="d" stdDeviation=".5" result="soft"/><feGaussianBlur in="d" stdDeviation="1.8" result="b"/>`
    + `<feComposite in="soft" in2="b" operator="arithmetic" k2="1.7" k3="-1" result="edge"/>`
    + `<feTurbulence type="fractalNoise" baseFrequency=".045" numOctaves="1" seed="${seed + 7}" result="m"/>`
    + `<feColorMatrix in="m" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.1 1.35" result="paper"/>`
    + `<feComposite in="edge" in2="paper" operator="in"/></filter>`;
  const f = k => `filter="url(#${id(k)})"`, r = r1;
  let w = `<defs>${wc('c', 31, 7)}${wc('g', 33, 5)}${wc('s', 37, 1.6)}${wc('f', 41, 1.8)}${wc('h', 43, .8)}</defs>`;
  const pr0 = 26 * U, gcx = cupX - 4, a = gy - pr0 * sq * .9, b = gy + pr0 * sq * 1.15;
  // the green: a pale collar wash, then the green over it, a little off-centre (two layers, as painted)
  w += `<g ${f('c')} class="wc-op"><ellipse cx="${r(gcx - 3)}" cy="${r(gy + 1.5)}" rx="${r(pr0 + 8)}" ry="${r((pr0 + 8) * sq)}" fill="var(--wc-collar)"/></g>`;
  w += `<g ${f('g')} class="wc-op"><path d="M ${r(gcx - pr0)} ${gy + 1} C ${r(gcx - pr0)} ${r(a)}, ${r(gcx + pr0)} ${r(a)}, ${r(gcx + pr0)} ${gy + 1} C ${r(gcx + pr0 * 1.05)} ${r(b)}, ${r(gcx - pr0 * 1.05)} ${r(b)}, ${r(gcx - pr0)} ${gy + 1} Z" fill="var(--wc-green)"/></g>`;
  // the stick's shadow: a thin cool wash down and to the left
  const sx = cupX - 27 * U, sy = gy + 30 * U * sq * .45;
  w += `<g ${f('s')} opacity=".35"><path d="M ${cupX} ${gy - .6} L ${r(sx)} ${r(sy - 1.2)} L ${r(sx)} ${r(sy + 1.2)} L ${cupX} ${gy + .6} Z" fill="var(--wc-shadow)"/></g>`;
  // the cup: a dark wash, its liner on the far wall left paper-white
  w += `<g ${f('h')}><ellipse cx="${cupX}" cy="${gy}" rx="${r(cupR)}" ry="${r(cupR * sq)}" fill="var(--wc-cup)" opacity=".9"/></g>`;
  w += `<path d="M ${r(cupX - cupR)} ${gy} A ${r(cupR)} ${r(cupR * sq)} 0 0 1 ${r(cupX + cupR)} ${gy} L ${r(cupX + cupR * .8)} ${r(gy + cupR * sq * .35)} A ${r(cupR * .8)} ${r(cupR * sq * .7)} 0 0 0 ${r(cupX - cupR * .8)} ${r(gy + cupR * sq * .35)} Z" fill="var(--wc-liner)" opacity=".95"/>`;
  // the ball, at rest just past the cup (lipRest): the still frame, for reduced motion and before the
  // script runs. golf.js plays its misses when the tile comes into view, moving this group from here
  // (data-putt: the scale, the camera's sine and cosine, and this rest point in inches). Drawn under
  // the stick and flag: a ball behind the cup passes behind the stick, and one in front stays clear
  // of it, below its foot.
  // Its shadow falls as the stick's does (the same light, wash and filter). An orange alignment line
  // on top of it points at the hole (wind.js aim; golf.js rolls it).
  const [rx, rz] = lipRest(), bx = cupX + rx * U, by = gy + rz * U * sq - ballR * .3, gr = by + ballR * .3;
  const la = Math.atan2(sy - gy, sx - cupX), mk = lineD(aim(-rx, -rz), ballR, sq, up);
  w += `<g class="wcb" data-putt="${U.toFixed(4)} ${sq.toFixed(4)} ${up.toFixed(4)} ${rx.toFixed(3)} ${rz.toFixed(3)} ${r(ballR)}">`;
  w += `<g ${f('s')} opacity=".35"><ellipse cx="${r(bx + Math.cos(la) * ballR)}" cy="${r(gr + Math.sin(la) * ballR)}" rx="${r(ballR * 1.6)}" ry="${r(ballR * .7)}" transform="rotate(${r(la * 180 / Math.PI)} ${r(bx + Math.cos(la) * ballR)} ${r(gr + Math.sin(la) * ballR)})" fill="var(--wc-shadow)"/></g>`;
  w += `<circle cx="${r(bx)}" cy="${r(by)}" r="${r(ballR)}" fill="var(--wc-ball)"/><path d="M ${r(bx - ballR)} ${r(by)} A ${r(ballR)} ${r(ballR)} 0 0 0 ${r(bx + ballR)} ${r(by)} A ${r(ballR)} ${r(ballR * .5)} 0 0 1 ${r(bx - ballR)} ${r(by)} Z" fill="var(--wc-ballsh)" opacity=".45"/>`;
  w += `<path class="wcm" transform="translate(${r(bx)} ${r(by)})" d="${mk}" stroke="var(--accent)" stroke-width="${r(ballR * .24)}" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>`;
  // the flagstick: one tapered pencil line, as the tile's pencil draws them
  const top = gy - 84 * up * U, fw = 20 * U * .82, fh = 14 * up * U;
  w += `<g opacity=".9">${pencil(9320).line(cupX, gy, cupX, top, { stroke: 'var(--wc-stick)', w: 1, single: true })}</g>`;
  // the flag: a red pennant flying from the stick's top, in a light breeze here; golf.js waves it in
  // gusts (wind.js) while the tile is on screen. A watercolour wash (the paper showing through, its
  // edge pooled darker) under a coloured-pencil outline: the same outline twice, so both wave.
  const fd = `class="wcf" data-flag="${cupX} ${r(top)} ${r(fw)} ${r(fh)}" d="${pennantPath(cupX, top, fw, fh, .3, 0)}"`;
  w += `<g ${f('f')} opacity=".6"><path ${fd} fill="var(--wc-flag)"/></g>`;
  w += `<path ${fd} fill="none" stroke="var(--wc-flag)" stroke-width=".6" stroke-linejoin="round" opacity=".85"/>`;
  return `<g class="wcp" aria-hidden="true">${w}</g>`;
}
// any putt logged at all (a count or a distance): the page has a putting tile
const anyPuttDataOf = new WeakMap();
const anyPuttData = g => { let v = anyPuttDataOf.get(g); if (v == null) anyPuttDataOf.set(g, v = g.rounds.some(r => r.holes.some(h => h && (typeof h.putts === 'number' || typeof h.firstPuttFt === 'number')))); return v; };
export function tiles(g, y, opts = {}) {
  const out = [], p = k => pencil(300 + k * 50), disp = G.yearDispersion(g, y.year);
  const empty = (key, label, why, wide) => {
    const pen = pencil(4400 + label.length), W = wide ? 360 : TW, H = wide ? 112 : TH;
    const s = pen.line(8, 30, 40, 28, { stroke: GL, w: 1.4 }) + why.map((t, k) => hand(6, H - 6 - (why.length - 1 - k) * 18, t, 10, 'start', 'ptext faint')).join('');
    out.push([label, svg(W, H, '', s, 'tile-svg', `${label}: ${why.join(' ')}`, '', { id: 'empty' }), 'blue', { key, empty: true, ...(wide ? { wide: true } : {}) }]);
  };
  const inY = `in ${y.year}`;
  // (1. Rounds by month: folded into the Every round chart's caption, build-page.mjs; option A)
  // 2. Score mix: the bar, then a 2 x 2 key (swatch, name, count); no hero (the bar is the total)
  {
    const pen = p(2), parts = [['birdie+', y.mix.birdie, M.red], ['par', y.mix.par, M.green], ['bogey', y.mix.bogey, M.blue], ['double+', y.mix.double, M.navy]];
    const tot = parts.reduce((a, q) => a + q[1], 0);
    let x = 6, s = '', pr = '', hits = '';
    parts.forEach(([name, n, col], i) => {
      const w = 148 * n / tot;
      if (n) { s += tw(`bar:${name}`, [x, 12, w, 0], pen.rect(x, 12, w, 22, { fill: col, stroke: G1, fs: 'solid', w: .9 }), { grow: 'x' }); hits += hitRect(x, 10, w, 26, `${name}: ${n} of ${tot} holes, ${Math.round(n / tot * 100)}%`); }
      x += w;
      const kx = i % 2 ? 82 : 6, ky = i < 2 ? 58 : 84;
      s += pen.rect(kx, ky - 9, 9, 9, { fill: col, stroke: col, fs: 'solid', w: .6 });
      pr += axis(kx + 14, ky, name, 'start'); s += tk(`n:${name}`, hand(kx + 72, ky, String(n), 13, 'end'));
    });
    out.push(['Score mix', tile(pr, s, `${tot} holes in ${y.year}: ${y.mix.birdie} birdie or better, ${y.mix.par} pars, ${y.mix.bogey} bogeys, ${y.mix.double} double or worse`, hits, { seed: 7102 }), 'green', { key: 'mix' }]);
  }
  // 3. Fairways (replacing birdies/eagles/aces when the data exists): the hit
  // rate on a drawn fairway, hand-drawn arrows off each side with the share and the average
  // miss (yards off the hole's fairway centre, from the Garmin mapper's dispersion block).
  // Each arrow's length is its average miss, on one scale for every year (the
  // largest average miss of any year is 48 units), so a year switch changes it truthfully; at
  // least 18 units so the head stays legible. Its labels sit over and under it. The fairway ends
  // at y 84, clear of the caption.
  if (disp?.fairways) {
    const f = disp.fairways, n = f.hit + f.left + f.right, pct = k => Math.round(f[k] / n * 100), pen = p(3);
    let s = pen.path('M66 84 C70 62 74 37 72 14 L 90 14 C 90 37 93 62 98 84 Z', { stroke: M.green, fill: 'var(--fw)', fs: 'solid', w: 1 });
    s += pen.line(82, 82, 81, 20, { stroke: G1, w: .6, single: true });
    // the shaft stretches and the head slides with its tip (a year switch)
    const arrow = (k, x0, x1, y) => { const d = Math.sign(x1 - x0); return tw(`shaft:${k}`, [x0, y, x1, y], pen.line(x0, y, x1, y, { stroke: M.blue, w: 1.3 }), { line: true }) + tw(`head:${k}`, [x1, y, 0, 0], pen.line(x1, y, x1 - d * 7, y - 5, { stroke: M.blue, w: 1.2 }) + pen.line(x1, y, x1 - d * 7, y + 5, { stroke: M.blue, w: 1.2 })); };
    const all = g.dispersion.years ? Object.values(g.dispersion.years).map(v => v.fairways).filter(Boolean) : [f];
    const top = Math.max(...all.flatMap(v => [v.leftYd || 0, v.rightYd || 0])), len = yd => (yd && top ? Math.max(18, 48 * yd / top) : 18);
    // a label centred on its arrow, kept between the tile's edge and the fairway
    const side = (k, x0, d) => {
      const L = len(f[`${k}Yd`]), mid = x0 + d * L / 2, at = (t, sz) => { const h = est(t, sz) / 2; return d < 0 ? Math.min(Math.max(mid, 4 + h), x0 - h) : Math.max(Math.min(mid, TW - 4 - h), x0 + h); };
      const pt = `${pct(k)}%`, yt = `${Math.round(f[`${k}Yd`] || 0)} yd`;
      return arrow(k, x0, x0 + d * L, 50) + tk(`pct:${k}`, hand(at(pt, 12), 36, pt, 12, 'middle')) + (f[`${k}Yd`] ? tk(`yd:${k}`, hand(at(yt, 10), 72, yt, 10, 'middle')) : '');
    };
    s += side('left', 62, -1) + side('right', 102, 1);
    s += tk('hit', hero(81, 60, `${pct('hit')}%`, 20, 'middle'));
    s += tk('n', caption(`of ${n} drives`));
    const hits = hitRect(4, 24, 56, 54, `Missed left ${pct('left')}% (${f.left}), on average ${Math.round(f.leftYd || 0)} yd off the fairway centre`)
      + hitRect(64, 14, 36, 80, `Fairway hit ${pct('hit')}% (${f.hit} of ${n})`)
      + hitRect(104, 24, 52, 54, `Missed right ${pct('right')}% (${f.right}), on average ${Math.round(f.rightYd || 0)} yd off the fairway centre`);
    out.push(['Fairways', tile('', s, `Fairways hit ${pct('hit')}% of ${n} drives in ${y.year}; missed left ${pct('left')}%, ${Math.round(f.leftYd || 0)} yards off centre on average; right ${pct('right')}%, ${Math.round(f.rightYd || 0)} yards`, hits, { id: 'fairways' }), 'green', { key: 'fw' }]);
  } else {
  // Birdies, eagles, aces (without dispersion data): the birdie count, a flag per birdie, eagles and aces on the caption line
    const pen = p(3), n = y.counts.birdies, cols = 12, shown = Math.min(n, 36), rows = Math.max(1, Math.ceil(shown / cols)), fh = Math.min(20, 44 / rows);
    let s = tk('n', hero(6, 24, String(n), 24)), hits = '';
    const list = y.rounds.flatMap(r => { const P = G.pars(g, r); return r.holes.map((h, i) => h && ({ r, n: i + 1, d: h.strokes - P[i] })).filter(b => b && b.d === -1 && b.r.holes[b.n - 1].strokes > 1); });
    for (let i = 0; i < shown; i++) {
      const rr = Math.floor(i / cols), c = i % cols, x = 8 + c * 12, yy = 38 + rr * fh;
      const b = list[i]; if (b) hits += hitRect(x - 3, yy - 3, 12, fh, `Birdie on No. ${b.n} · ${g.courses[b.r.course]?.short || ''} · ${G.local(b.r.start).day}`);
      s += pen.line(x, yy + fh - 4, x, yy, { w: .9 }) + pen.path(`M${r1(x)},${r1(yy)} L${r1(x + 7)},${r1(yy + 2.4)} L${r1(x)},${r1(yy + 4.8)} Z`, { fill: M.red, stroke: M.red, fs: 'solid', w: .6 });
    }
    const e = y.counts.eagles, a = y.counts.aces;
    s += caption(`${n > shown ? `+${n - shown} more · ` : ''}${e} eagle${e === 1 ? '' : 's'} · ${a ? `${a} ace${a === 1 ? '' : 's'}!` : '0 aces … yet'}`);
    out.push(['Birdies · eagles · aces', tile('', s, `${n} birdies, ${e} eagles, ${a} aces in ${y.year}`, hits, { id: 'birdies' }), 'red', { key: 'fw' }]);
  }
  // 4. Longest drive: yards, the flight over a ruler, where and when on the caption line
  if (y.drive) {
    const yd = y.drive.longestDrive.yards, top = shared(g).drive, X = v => 10 + v / top * 140, pen = p(4);   // one ruler for every year
    let pr = `<line class="grid-l strong" x1="${X(0)}" y1="54" x2="${X(top)}" y2="54"/>`;
    for (let v = 0; v <= top; v += 25) { pr += `<line class="grid-l strong" x1="${r1(X(v))}" y1="54" x2="${r1(X(v))}" y2="${v % 100 ? 57.5 : 60}"/>`; if (v % 100 === 0) pr += axis(X(v), 70, String(v)); }
    let s = tk('yd', hero(6, 24, String(yd), 24)) + tk('yds', hand(String(yd).length * 15 + 10, 24, 'yds', 13));
    // the flight squishes or stretches to the new carry, its landing dot slides along the ruler
    s += tw('flight', [X(0), 52, X(yd) - X(0), 0], pen.path(`M${X(0)},52 Q${r1(X(yd / 2))},16 ${r1(X(yd))},50`, { stroke: OR, w: 1.6 })) + tw('land', [X(yd), 50, 0, 0], pen.circle(X(yd), 50, 3.4, { fill: OR, stroke: OR, fs: 'solid' }));
    s += caption(`No. ${y.drive.longestDrive.hole} · ${G.local(y.drive.start).day} · ${g.courses[y.drive.course]?.short || ''}`);
    out.push(['Longest drive', tile(pr, s, `Longest drive of ${y.year}: ${yd} yards, hole ${y.drive.longestDrive.hole}, ${G.local(y.drive.start).day}, ${g.courses[y.drive.course]?.name || ''}`, '', { seed: 7104 }), 'orange', { key: 'drive' }]);
  } else empty('drive', 'Longest drive', ['no drives logged', inY]);
  // 5. Par streak: holes in a row at par or better, ticked boxes, the round on the caption line
  if (y.streak.n) {
    const n = y.streak.n, boxes = Math.min(n, 9), pen = p(5), gap = Math.min(18, 144 / (boxes + 1));
    let s = tk('n', hero(6, 24, String(n), 24)) + tk('unit', handFit(String(n).length * 15 + 10, 24, 'holes at par or better', 12, 150 - (String(n).length * 15 + 10), 'start', 'ptext', { mid: true, minSize: 10.5 }));
    for (let i = 0; i <= boxes; i++) {   // (a box slides to its place in another year; the open one is the next)
      const x = 8 + i * gap;
      s += tw(i < boxes ? `box:${i}` : 'next', [x, 44, 0, 0], pen.rect(x, 44, 13, 13, { stroke: i < boxes ? G1 : M.blue, w: 1.1 }) + (i < boxes ? pen.poly([[x + 2.5, 51], [x + 5.5, 55], [x + 11, 46]], { stroke: M.green, w: 1.9 }) : ''));
    }
    s += caption(`${G.local(y.streak.round.start).day} · ${g.courses[y.streak.round.course]?.short || ''}`);
    out.push(['Par streak', tile('', s, `Longest par streak of ${y.year}: ${n} holes in a row at par or better, ${G.local(y.streak.round.start).day}`), 'green', { key: 'streak' }]);
  } else empty('streak', 'Par streak', ['no par yet', inY]);
  // 6. Nemesis: the hole's flat layout on the left; number, course and the average on the right
  if (y.nemesis) {
    const nm = y.nemesis, slug = nm.course, pen = p(6);
    const lay = holeMini(slug, nm.hole, g.courses[slug]?.location, 4, 4, 60, 96), x0 = lay.ok ? 72 : 6;
    let s = tk('hole', hero(x0, 22, `No. ${nm.hole}`, 20)), pr = handFit(x0, 38, g.courses[slug]?.short || '', 9.5, 152 - x0, 'start', 'axis', { minSize: 8 }) + lay.printed;   // clear of the number's descenders when the name wraps (it overlapped at 736 and 896 px)
    s += lay.pen;
    const K = Math.min(12, (150 - x0) / Math.max(nm.par + 2, nm.avg));
    pr += `<line class="grid-l strong" x1="${x0}" y1="56" x2="${r1(x0 + nm.par * K)}" y2="56"/>`;   // par, as a ruler
    s += tw('avg', [x0, 61, nm.avg * K, 0], pen.rect(x0, 61, nm.avg * K, 8, { fill: M.blue, stroke: M.blue, fs: 'solid', w: 1 }), { grow: 'x' }) + tk('avg', handFit(x0, 82, `avg ${nm.avg.toFixed(1)} · par ${nm.par}`, 10, 158 - x0, 'start', 'ptext', { minSize: 8, lines: 1 })) + tk('over', handFit(x0, 98, `+${nm.over.toFixed(1)} a round`, 10, 158 - x0, 'start', 'ptext', { minSize: 8, lines: 1 }));
    // the same hole in another year morphs its numbers; another hole cross-fades (its id)
    out.push(['Nemesis', tile(pr, s, `Nemesis in ${y.year}: hole ${nm.hole} at ${g.courses[slug]?.name || slug}, averaging ${nm.avg.toFixed(1)} on a par ${nm.par}`, '', { id: `${slug}#${nm.hole}`, seed: 7106 }), 'blue', { key: 'nemesis' }]);
  } else { const slug = y.nemCourse; empty('nemesis', 'Nemesis', slug ? ['needs a hole', 'played 3 times', `at ${g.courses[slug]?.short || slug}`] : ['no holes', inY]); }   // (a year's most-played course; golfdata.year)
  // 7. Walked
  if (y.walked) {
    const pen = p(7), km = Math.round(y.walked), pts = Array.from({ length: 41 }, (_, i) => { const t = i / 40; return [8 + t * 144, 64 + Math.sin(t * 9) * 12 - t * 10]; });
    let s = tk('km', hero(6, 24, String(km), 24)) + tk('unit', hand(km > 99 ? 50 : 36, 24, 'km', 13)), pr = '';
    s += pen.poly(pts, { stroke: M.green, w: 2 });
    const step = km > 150 ? 50 : km > 60 ? 25 : 10, marks = [];
    for (let v = 0; v < km - step * .6; v += step) marks.push(v);   // a step mark keeps clear of the total (125 beside 136)
    marks.push(km);
    for (const v of marks) {
      const [x, yy] = pts[Math.round(v / km * 40)], end = v === km;
      s += tw(end ? 'end' : `m:${v}`, [x, yy, 0, 0], pen.circle(x, yy, 2.6, { fill: end ? OR : M.green, stroke: end ? OR : M.green, fs: 'solid' })); pr += tk(end ? 'end' : `m:${v}`, axis(x, yy + 14, String(v)));
    }
    if (y.hours) s += tk('hrs', hand(150, 24, `${Math.round(y.hours)} hrs`, 12, 'end'));
    out.push(['Walked', tile(pr, s, `Walked ${km} km over ${Math.round(y.hours)} hours on course in ${y.year}`, '', { seed: 7107 }), 'green', { key: 'walked' }]);
  } else empty('walked', 'Walked', ['no distance', 'logged', inY]);
  // 8. Misses by club: driver and woods off the tee against the hole's fairway
  // centre; long irons, mid irons and wedges into the green against the pin. Each: a target, the
  // spread (one-sigma ellipse), the bias arrow, and the average miss in yards. A wide tile.
  const have = disp?.groups || [], keys = (opts.groupKeys || have.map(gr => gr.key)).slice(0, 4);
  if (have.length >= 2 && keys.length) {
    const G4 = keys.map(k => have.find(gr => gr.key === k) || { key: k, n: 0 }), WW = 360, HH = 112, step = WW / G4.length;
    const SHORT = { driver: 'Driver', long: 'Long irons', mid: 'Mid irons', wedge: 'Wedges' };
    let s = '', hits = '';
    G4.forEach((gr, gi) => {
      // a pencil a group (its target draws the same in every year: still through a switch)
      const cx = step * (gi + .5), cy = 28, R = 20, k = R / 45, pen = pencil(700 + gi * 40);   // 45 yd to the ring
      if (!gr.n) {   // a group this year has too few shots for: its empty target keeps the place
        s += pen.circle(cx, cy, R, { stroke: GL, w: .5, single: true }) + hand(cx, 66, SHORT[gr.key] || gr.key, 11, 'middle', 'ptext faint') + hand(cx, 86, 'too few', 11, 'middle', 'ptext faint') + hand(cx, 105, 'shots', 10, 'middle', 'ptext faint');
        return;
      }
      const v = gr.along || gr.carry, lat = gr.lateral.mean, al = gr.along ? gr.along.mean : 0;
      s += pen.circle(cx, cy, R, { stroke: GL, w: .5, single: true }) + pen.line(cx, cy - R - 3, cx, cy + R + 3, { stroke: GL, w: .4, single: true }) + pen.line(cx - R - 3, cy, cx + R + 3, cy, { stroke: GL, w: .4, single: true });
      // the spread resizes and recentres, the bias arrow turns and stretches from the centre
      const ex = cx + lat * k, ey = cy - al * k, rx = Math.max(2, gr.lateral.sd * k), ry = Math.max(2, v.sd * k);
      s += tw(`spread:${gr.key}`, [ex - rx, ey - ry, 2 * rx, 2 * ry], pen.ellipse(ex, ey, rx, ry, { stroke: M.teal, w: 1.2 }));
      if (Math.hypot(lat, al) > 1.5) s += tw(`bias:${gr.key}`, [cx, cy, cx + lat * k * 1.8, cy - al * k * 1.8], pen.line(cx, cy, cx + lat * k * 1.8, cy - al * k * 1.8, { stroke: OR, w: 1.5 }), { line: true });
      const side = Math.abs(lat) > 2 ? (lat > 0 ? 'right' : 'left') : '', depth = gr.along && Math.abs(al) > 2 ? `${Math.round(Math.abs(al))} ${al < 0 ? 'short' : 'long'}` : '';
      const dir = gr.measure === 'fairway' ? (side ? `mostly ${side}` : 'centred') : depth || (side ? `${side}` : 'on line');
      s += hand(cx, 66, SHORT[gr.key] || gr.label, 11, 'middle') + tk(`yd:${gr.key}`, hand(cx, 86, `${Math.round(gr.missYd)} yd`, 12, 'middle', 'ptext hero')) + tk(`dir:${gr.key}`, hand(cx, 105, dir, 10, 'middle'));
      hits += hitRect(cx - step / 2 + 2, 10, step - 4, HH - 14, `${gr.label}: ${gr.n} shots ${gr.measure === 'fairway' ? "off the tee, against the hole's fairway centre" : 'into the green, against the pin'}; average miss ${Math.round(gr.missYd)} yd${side ? `, ${Math.abs(Math.round(lat))} yd ${side} on average` : ''}${depth ? `, ${depth}` : ''}`);
    });
    out.push(['Misses by club', svg(WW, HH, '', s, 'tile-svg', `Misses by club in ${y.year}: ${G4.filter(gr => gr.n).map(gr => `${gr.label} ${Math.round(gr.missYd)} yards`).join('; ')}`, hits, { id: 'v' }), 'teal', { key: 'misses', wide: true }]);
  } else empty('misses', 'Misses by club', ['too few shots logged', inY], true);
  // Earliest tee (back beside misses by club, with a watercolour sunrise). The
  // sky and sun are baked pictures (make-sky.mjs) in an HTML layer behind the tile's SVG, so the
  // rise moves only their transform and opacity and nothing inside the SVG animates (golf.css,
  // .sky). The SVG keeps the time, the pencil horizon (the sky's lower edge) and the caption.
  if (y.early) {
    const { h, mi } = y.early.t, pen = p(8), sun = y.early.sun, said = sunSaid(sun);
    let s = tk('t', hero(6, 24, G.clock(h, mi), 22), { f: 'clock', v: h * 60 + mi }) + pen.line(6, 80, 154, 80, { w: 1.1 });
    s += handFit(150, 99, `${g.courses[y.early.r.course]?.short || ''} · ${G.local(y.early.r.start).day}`, 10, 144, 'end', 'ptext', { up: true, minSize: 9 });
    if (said) s += tk('sun', hand(154, 24, said.short, 10, 'end', 'ptext faint'), { f: 'sun', v: +sun.toFixed(2) });   // the time's line, clear of the sky
    const sky = opts.sky ? `<div class="sky" aria-hidden="true" style="--sky-l:url(${opts.sky.light});--sky-d:url(${opts.sky.dark})${skyAt(sun)}">${[0, 1, 2, 3, 4].map(k => `<i class="c${k}"></i>`).join('')}</div>` : '';
    out.push(['Earliest tee', `<div class="sr">${tile('', s, `Earliest tee time of ${y.year}: ${G.clock(h, mi)}, ${G.local(y.early.r.start).day}${said ? `; ${said.long}` : ''}`)}${sky}</div>`, 'yellow', { key: 'early' }]);
  }

  // Distance x putts (q09, 2026-12-15; a Statcast-style scatter): each first putt a dot, its
  // distance across (log feet, 1 to 80, one scale for every year) and the putts it took up (1, 2,
  // 3+), spread up and down within its row so the dots don't sit on each other (said in its
  // aria-label: the height inside a row means nothing). The PGA Tour's average putts from each distance runs
  // through it (TOUR_PUTTS). Only holes with a first-putt distance (golf.json firstPuttFt: Arccos
  // today); chip-ins have no first putt and aren't plotted (counted in its aria-label). A year without
  // distances keeps the same axes and curve, without a note (its aria-label says so), so a year switch never moves them: the
  // dots cross-fade (one group: a putt has no counterpart in another year). Nothing else changes.
  // Putts per hole (2026-12-16): a year without enough measured distances (golfdata
  // puttsByDistance, form) shows the shares of its putted holes that took 1, 2 and 3+ putts: a level bar
  // a row, in the scatter's colours, running along toward a flag in its hole at the bar end (100% is
  // the cup), one scale for every year, so a switch between two such years grows and shrinks the bars
  // and counts the numbers. The two forms are different tiles (data-id), so a switch between them
  // cross-fades the tile whole. Chip-ins and holes with no putts logged are left out (said in its
  // aria-label only, as the scatter's). The shares are whole numbers that add up to 100.
  const ptF = y.putting.form;
  if (anyPuttData(g) && ptF === 'shares') {
    const c = y.putting.counts, PW = 360, PH = 112, x0 = 26, x1 = 286, Y = p => 82 - (p - 1) * 22;
    const pen = pencil(9310), col = [OR, GL, M.blue], name = ['1 putt', '2 putts', '3 or more putts'];
    let pr = flagInHole(y.year), s = '', hits = '';
    for (const p of [1, 2, 3]) pr += axis(x0 - 5, Y(p) + 3, p === 3 ? '3+' : String(p), 'end');
    pr += axis(4, 16, 'putts', 'start');
    c.pct.forEach((v, i) => {
      const yy = Y(i + 1), w = Math.max(2, (x1 - x0) * v / 100);
      // keyed by row: the same row in another shares year grows or shrinks to its new length
      // (the 2-putt row half-strength grey, as its dots in the scatter)
      const bar = pen.rect(x0, yy - 5, w, 10, { fill: col[i], stroke: col[i], fs: 'solid', w: .9 });
      s += tw(`pr:${i + 1}`, [x0, yy - 5, w, 0], i === 1 ? `<g opacity=".55">${bar}</g>` : bar, { grow: 'x' });
      s += tk(`pp:${i + 1}`, hand(x0 + w + 5, yy + 4, `${v}%`, 12, 'start', 'ptext'));
      hits += hitRect(x0, yy - 11, x1 - x0 + 30, 22, `${name[i]}: ${c.n[i]} of ${c.holes} holes (${v}%)`);
    });
    const left = [c.chipIns ? `${c.chipIns} chip-in${c.chipIns === 1 ? '' : 's'}` : '', c.none ? `${c.none} hole${c.none === 1 ? '' : 's'} with no putts logged` : ''].filter(Boolean);
    const said = `of ${c.holes} holes with putts logged in ${c.rounds} round${c.rounds === 1 ? '' : 's'}, ${c.n.map((n, i) => `${n} took ${name[i]} (${c.pct[i]}%)`).join(', ')}.${left.length ? ` ${left.join(' and ')} not counted.` : ''}${y.putting.first.length ? ` First-putt distances for only ${y.putting.first.length} holes, too few to plot.` : ` No putt distances in ${y.year}.`}`;
    out.push(['Putts per hole', svg(PW, PH, pr, s, 'tile-svg', `Putts per hole in ${y.year}: ${said}`, hits, { id: 'shares', seed: 7112 }), 'orange', { key: 'putts', wide: true }]);
  } else if (anyPuttData(g) && !anyPutts(g)) empty('putts', 'Putts per hole', ['no putts logged', inY], true);
  else if (anyPutts(g)) {
    const pt = y.putting, F = pt.first, pen = pencil(9300), PW = 360, PH = 112;
    const x0 = 26, x1 = 340, LMAX = Math.log(80), X = ft => x0 + (x1 - x0) * Math.log(clamp(ft, 1, 80)) / LMAX, Y = p => 84 - (Math.min(p, 3) - 1) * 26;
    let pr = '', s = '', hits = '';
    for (const p of [1, 2, 3]) { pr += `<line class="grid-faint" x1="${x0}" y1="${Y(p)}" x2="${x1}" y2="${Y(p)}"/>` + axis(x0 - 5, Y(p) + 3, p === 3 ? '3+' : String(p), 'end'); }
    for (const ft of [1, 2, 5, 10, 20, 40, 80]) pr += `<line class="grid-l" x1="${r1(X(ft))}" y1="93" x2="${r1(X(ft))}" y2="96"/>` + axis(X(ft), 106, ft === 80 ? '80 ft' : String(ft));
    pr += `<line class="grid-l" x1="${x0}" y1="93" x2="${x1}" y2="93"/>` + axis(4, 16, 'putts', 'start');
    if (F.length) {
      const col = p => (p === 1 ? OR : p >= 3 ? M.blue : GL);
      let dots = '';
      for (const [ft, p, k] of F) { const j = jitter(k); dots += `<circle cx="${r1(X(ft))}" cy="${r1(Y(p) + (j[1] - .5) * 16)}" r="1.15" fill="${col(p)}"${p === 2 ? ' opacity=".5"' : ''}/>`; }
      s += `<g class="dots">${dots}</g>`;
      const rows = [1, 2, 3].map(p => F.filter(f => Math.min(f[1], 3) === p));
      rows.forEach((R, i) => { if (R.length) hits += hitRect(x0, Y(i + 1) - 12, x1 - x0, 24, `${i === 2 ? '3 or more putts' : i ? '2 putts' : '1 putt'}: ${R.length} of ${F.length} holes; median first putt ${Math.round(median(R.map(f => f[0])))} ft`); });
    }   // (a year without any putts logged: the axes only, no note (2026-12-15: "no labels"); its aria-label says why)
    // Only the axes are written on the tile (2026-12-15: "don't need the non-axis labels"); the
    // rest is said to screen readers: n, which rounds, chip-ins and the jitter. (No tour line since
    // 2026-12-16: "Don't need tour trend line".)
    const chips = pt.chipIns ? ` ${pt.chipIns} chip-in${pt.chipIns === 1 ? '' : 's'} (no first putt) not plotted.` : '';
    const far = F.filter(f => f[0] > 80).length, near = F.filter(f => f[0] < 1).length;
    const edges = (far ? ` ${far} first putt${far === 1 ? '' : 's'} longer than 80 ft ${far === 1 ? 'is' : 'are'} drawn at the right edge.` : '') + (near ? ` ${near} shorter than 1 ft ${near === 1 ? 'is' : 'are'} drawn at the left edge.` : '');
    const said = F.length ? `${F.length} first putts${pt.rounds < pt.of ? ` from ${pt.rounds} of ${pt.of} rounds (measured by ${pt.sources.map(srcName).join(' and ')}; the others have no putt distances)` : ''}: ${[1, 2, 3].map(p => `${F.filter(f => Math.min(f[1], 3) === p).length} took ${p === 3 ? '3 or more putts' : p === 1 ? '1 putt' : '2 putts'}`).join(', ')}; median distance ${Math.round(median(F.map(f => f[0])))} ft.${chips}${edges} Dots are spread up and down within their row so they don't overlap; the height inside a row means nothing.` : `no putts logged in ${y.year}.`;
    out.push(['Distance × putts', svg(PW, PH, pr, s, 'tile-svg', `First-putt distance against putts taken in ${y.year}: ${said}`, hits, { id: 'v', seed: 7111 }), 'orange', { key: 'putts', wide: true, ...(F.length ? {} : { empty: true }) }]);
  }

  // 9. Most-used club: short codes (SW, not "Sand Wedge"), a fixed label column, bars inside
  // the tile, four clubs at most (the tile never gets narrower than its 160-unit drawing).
  if (y.topClubs.length) {
    const pen = p(9), top = y.topClubs.slice(0, 4), mx = shared(g).club;   // one scale for every year
    let s = '', pr = '';
    let hits = '';
    top.forEach(([name, n], i) => {
      const yy = 16 + i * 18; pr += tk(`club:${name}`, axis(8, yy + 4, clubCode(name), 'start'));
      hits += hitRect(4, yy - 8, 150, 15, `${name}: ${n} swings`);
      // keyed by club: a club in both years grows or shrinks (and moves to its row), a new one grows from nothing
      s += tw(`club:${name}`, [36, yy - 5, Math.max(3, n / mx * 112), 0], pen.rect(36, yy - 5, Math.max(3, n / mx * 112), 9, { fill: i ? M.teal : OR, stroke: i ? M.teal : OR, fs: 'solid', w: .9 }), { grow: 'x' });
      pr += axis(152, yy + 4, '', 'end');
    });
    s += tk('top', hand(152, 98, `${clubCode(top[0][0])} · ${top[0][1]} swings`, 12, 'end'));
    out.push(['Most-used club', tile(pr, s, `Most-used clubs in ${y.year}: ${top.map(([c, n]) => `${clubCode(c)} ${n}`).join(', ')}`, hits, { seed: 7109 }), 'teal', { key: 'clubs' }]);
  } else empty('clubs', 'Most-used club', ['no clubs logged', inY]);
  // 10. Courses: a bar per course, names written at 45 degrees under it so long names fit
  // ("tilt or rotate … as needed in order to make them fit").
  {
    const pen = p(10), all = Object.keys(y.byCourse).sort((a, b) => y.byCourse[b] - y.byCourse[a]), keys = all.slice(0, 5), mx = shared(g).course;   // one scale for every year   // five bars: room for every name in full
    // Bars start right of the big count, so its digits never meet a bar's label (checked on a foldable).
    // Names in full (they were cut off): up to two rotated lines each, between
    // the axis and the tile's foot; the bars sit a little higher to make the room.
    const x0 = all.length > keys.length ? 58 : 34, bw = Math.min(13, 104 / keys.length), gap = (154 - x0) / keys.length;
    let s = tk('n', hero(6, 22, String(all.length), 22)) + (all.length > keys.length ? tk('more', hand(6, 42, `+${all.length - keys.length} more`, 9)) : ''), pr = '', hits = '';
    keys.forEach((key, i) => {
      const n = y.byCourse[key], x = x0 + i * gap + (gap - bw) / 2, h0 = 28 * n / mx, base = 44;
      // keyed by course: a course in both years grows or shrinks and moves to its place
      s += tw(`course:${key}`, [x, base - h0, 0, h0], pen.rect(x, base - h0, bw, h0, { fill: key === g.player.homeCourse ? OR : M.red, stroke: key === g.player.homeCourse ? OR : M.red, fs: 'solid', w: .7 }), { grow: 'y' });
      s += tk(`n:${key}`, hand(x + bw / 2, base - h0 - 3, String(n), 10, 'middle'));
      const f = fitLines(g.courses[key].short, 8.5, 54, { minSize: 7.5, lines: gap >= 17 ? 2 : 1 }), ly = base + 5, lh = f.size;   // two lines a name, close: neighbours' names never meet (two long names side by side)
      // read upward, ending at the axis; a second line to its right (one <text>, a <tspan> a line)
      const lx = x + bw / 2 + 3 - (f.lines.length - 1) / 2 * lh;
      pr += `<text data-k="name:${qa(key)}" x="${r1(lx)}" y="${ly}" class="axis small" style="font-size:${f.size}px" text-anchor="end" transform="rotate(-90 ${r1(lx)} ${ly})">${f.lines.map((l, k) => `<tspan x="${r1(lx)}"${k ? ` dy="${r1(lh)}"` : ''}>${esc(l)}</tspan>`).join('')}</text>`;
      const rs = y.rounds.filter(r => r.course === key), best = Math.min(...rs.filter(G.counted).map(G.total));
      hits += hitRect(x - 2, 14, bw + 4, 90, `${g.courses[key].name}: ${n} round${n === 1 ? '' : 's'}${Number.isFinite(best) ? `, best ${best}` : ''}${key === g.player.homeCourse ? ' (home)' : ''}`);
    });
    pr += `<line class="grid-l" x1="6" x2="154" y1="44" y2="44"/>`;
    out.push(['Courses', tile(pr, s, `${all.length} course${all.length === 1 ? '' : 's'} in ${y.year}: ${keys.map(k => `${g.courses[k].short} ${y.byCourse[k]}`).join(', ')}${all.length > keys.length ? `, and ${all.length - keys.length} more` : ''}`, hits, { seed: 7110 }), 'red', { key: 'courses' }]);
  }
  return out;
}

// A hole's flat layout for a tile: printed fairway, green, tees, bunkers and water around the
// hole line, turned so the tee is at the bottom, with the line in pencil and a flag.
function holeMini(slug, n, loc, X, Y, W, H) {
  const geo = loc && G.courseGeo(slug), Hl = G.holeByNumber(geo, n);
  if (!Hl) return { ok: false, printed: '', pen: '' };
  const proj = G.projector(...loc), L = Hl.line.map(proj.m), a = L[0], b = L[L.length - 1];
  const rot = Math.PI / 2 - Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(rot), sn = Math.sin(rot);
  const R = p => [(p[0] - a[0]) * c - (p[1] - a[1]) * sn, (p[0] - a[0]) * sn + (p[1] - a[1]) * c];
  const rl = L.map(R), xs = rl.map(p => p[0]), ys = rl.map(p => p[1]);
  const x0 = Math.min(...xs) - 35, x1 = Math.max(...xs) + 35, y0 = Math.min(...ys) - 15, y1 = Math.max(...ys) + 15;
  const k = Math.min(W / (x1 - x0), H / (y1 - y0)), ox = X + (W - (x1 - x0) * k) / 2, oy = Y + (H - (y1 - y0) * k) / 2;
  const f = p => { const q = R(p); return [ox + (q[0] - x0) * k, Y + H - (oy - Y) - (q[1] - y0) * k]; };
  const inside = P => P.some(p => { const q = R(p); return q[0] > x0 && q[0] < x1 && q[1] > y0 && q[1] < y1; });
  let printed = `<clipPath id="nm${n}"><rect x="${X}" y="${Y}" width="${W}" height="${H}"/></clipPath><g clip-path="url(#nm${n})">`;
  for (const kind of ['water', 'fairway', 'tee', 'green', 'bunker']) {
    const ds = geo.features.filter(F => F.kind === kind).map(F => F.pts.map(proj.m)).filter(inside).map(P => 'M' + simplify(P.map(f), .4).map(p => p.map(r1).join(',')).join('L') + 'Z');
    if (ds.length) printed += paint(kind, ds.join(''), 900 + n * 13 + kind.length);
  }
  printed += '</g>';
  const pen = pencil(650 + n), pts = L.map(f), [px, py] = pts[pts.length - 1];
  return { ok: true, printed: `<g class="course">${printed}</g>`, pen: pen.poly(pts, { stroke: GL, w: 1, single: true }) + pen.line(px, py, px, py - 10, { w: 1 }) + pen.path(`M${r1(px)},${r1(py - 10)} l6,2.2 l-6,2.2 z`, { fill: OR, stroke: OR, fs: 'solid', w: .5 }) };
}

// ---------- the round, traced: printed course, pencil trace ----------
// Ramer-Douglas-Peucker, in SVG units: drops points the eye can't see.
function simplify(P, tol) {
  if (P.length < 4) return P;
  const [f0, f1] = P[0], [l0, l1] = P[P.length - 1];
  if (Math.hypot(f0 - l0, f1 - l1) < 1e-6) {   // a closed ring: simplify the two halves
    const mid = P.length >> 1;
    return [...simplify(P.slice(0, mid + 1), tol).slice(0, -1), ...simplify(P.slice(mid), tol)];
  }
  const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
  const st = [[0, P.length - 1]];
  while (st.length) {
    const [i, j] = st.pop(); let md = 0, mi = -1;
    const [ax, ay] = P[i], [bx, by] = P[j], L = Math.hypot(bx - ax, by - ay) || 1;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((bx - ax) * (ay - P[k][1]) - (ax - P[k][0]) * (by - ay)) / L; if (d > md) { md = d; mi = k; } }
    if (md > tol) { keep[mi] = 1; st.push([i, mi], [mi, j]); }
  }
  return P.filter((_, i) => keep[i]);
}
const FILL = { water: 'water', fairway: 'fw', tee: 'tee', green: 'gr', bunker: 'sand' };
// Course paint: each kind's shapes as one watercolour wash in its paint (golf.css --fw, --gr, …),
// seeded per hole and kind.
const paint = (kind, d, seed) => washD(d, `var(--${{ water: 'water', fairway: 'fw', tee: 'tee', green: 'gr', bunker: 'sand' }[kind]})`, seed, `c ${FILL[kind]}`);

// Small icons: the signature.
export const signature = () => `<svg class="sig" viewBox="0 0 120 26" aria-hidden="true"><g class="pen">${pencil(808).path('M4,18 C14,4 20,24 28,12 C33,5 36,20 44,14 C52,8 56,18 64,13 C72,8 86,16 114,10', { w: 1.3 })}</g></svg>`;

// The 2D fallback for a best or worst hole (no rendered 3D): the hole turned so the tee is at the
// bottom, printed features, and the shots in pencil.
export function holeSketch(st, g, w = 390, h = 300, pad = 22) {
  const L = st.line, a = L[0], b = L[L.length - 1], rot = Math.PI / 2 - Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(rot), s = Math.sin(rot);
  const R = p => [(p[0] - a[0]) * c - (p[1] - a[1]) * s, (p[0] - a[0]) * s + (p[1] - a[1]) * c];
  const pts = [...L, ...st.shots.flatMap(x => [x.a, x.b])].map(R), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs) - 40, x1 = Math.max(...xs) + 40, y0 = Math.min(...ys) - 25, y1 = Math.max(...ys) + 25;
  // A hole without shots rings its score on the green, near the top: room for it above (tp).
  const tp = st.noShots ? 36 * Math.max(1, Math.min(w, h) / 300) : 0;
  const k = Math.min((w - 2 * pad) / (x1 - x0), (h - 2 * pad - tp) / (y1 - y0)), ox = (w - (x1 - x0) * k) / 2, oy = (h - (y1 - y0) * k - tp) / 2;
  const f = p => { const q = R(p); return [ox + (q[0] - x0) * k, h - oy - (q[1] - y0) * k]; };
  const inside = q => q.some(p => { const r = R(p); return r[0] > x0 && r[0] < x1 && r[1] > y0 && r[1] < y1; });
  let pr = '';
  for (const kind of ['cartpath', 'water', 'fairway', 'tee', 'green', 'bunker']) {
    const ds = st.geo.features.filter(F => F.kind === kind).map(F => F.pts.map(st.proj.m)).filter(inside).map(P => 'M' + P.map(p => f(p).map(r1).join(',')).join('L') + (kind === 'cartpath' ? '' : 'Z'));
    if (ds.length) pr += kind === 'cartpath' ? `<path class="cart" d="${ds.join('')}"/>` : paint(kind, ds.join(''), 800 + st.n * 13 + kind.length);
  }
  const pen = pencil(600 + st.n);
  let sp = '';
  // Where the last miss label ("slice!") was written, so a drop's "+1 drop" next to it goes below
  // it instead of over it (a drop is usually just past where the ball went out).
  let missLab = null;
  st.shots.forEach((x, i) => {
    if (x.unplaced) return;
    const [ax, ay] = f(x.a), [bx, by] = f(x.b);
    if (x.type === 'penalty' || x.type === 'drop') {
      // a lateral drop: a dotted pencil line from where the ball went out to the cross
      const went = st.shots[i - 1]?.cross;
      if (went) { const [cx, cy] = f(st.proj.m(went)); sp += `<line class="relief" x1="${r1(cx)}" y1="${r1(cy)}" x2="${r1(bx)}" y2="${r1(by)}"/>`; }
      let ly = by + 4;
      if (missLab && Math.abs(bx + 8 - missLab.x) < 70 && ly > missLab.y - 18 && ly < missLab.y + 20) ly = missLab.y + 20;   // a line of the hand font below
      sp += pen.line(bx - 4, by - 4, bx + 4, by + 4, { w: 1.2 }) + pen.line(bx + 4, by - 4, bx - 4, by + 4, { w: 1.2 }) + hand(bx + 8, ly, '+1 drop', 12); return;
    }
    if (x.type === 'putt') { sp += pen.line(ax, ay, bx, by, { stroke: OR, w: 1, single: true }); return; }
    const L2 = Math.hypot(bx - ax, by - ay) || 1, bend = (x.offset || 0) * k * .5, mx = (ax + bx) / 2 + (by - ay) / L2 * bend * -1, my = (ay + by) / 2 + (ax - bx) / L2 * bend * -1;
    // a shot that went out: the 3D hole's curve (G.trackPoint), which leaves play where it crossed
    const P = x.cross ? Array.from({ length: 9 }, (_, j) => f(G.trackPoint(x.a, x.b, (x.offset || 0) * (x.bow ?? 1), j / 8))) : null;   // smooth through them (Catmull-Rom as cubics)
    const d = P ? `M${P[0].map(r1).join(',')}` + P.slice(1).map((q, j) => { const p0 = P[Math.max(0, j - 1)], p1 = P[j], p3 = P[Math.min(P.length - 1, j + 2)]; return ` C${r1(p1[0] + (q[0] - p0[0]) / 6)},${r1(p1[1] + (q[1] - p0[1]) / 6)} ${r1(q[0] - (p3[0] - p1[0]) / 6)},${r1(q[1] - (p3[1] - p1[1]) / 6)} ${r1(q[0])},${r1(q[1])}`; }).join('') : `M${r1(ax)},${r1(ay)} Q${r1(mx)},${r1(my)} ${r1(bx)},${r1(by)}`;
    sp += pen.path(d, { stroke: OR, w: 1.6, single: true }) + pen.circle(bx, by, 2.4, { fill: OR, stroke: OR, fs: 'solid' });
    if (x.missed && x.shape && x.shape !== 'straight') { sp += hand(bx + 8, by - 6, `${x.shape}!`, 13, 'start', 'ptext strong'); missLab = { x: bx + 8, y: by - 6 }; }
  });
  const [px, py] = f(st.pin);
  if (st.noShots) {
    // The score on the map: no shots were logged on this hole, so its score is
    // written in orange pencil and ringed on the green, with "no shots logged" beside it.
    const sz = Math.max(1, Math.min(w, h) / 300), rx = 34 * sz, ry = 27 * sz;
    sp += `<g class="noshot">${pen.ellipse(px, py + 2 * sz, rx, ry, { stroke: OR, w: 1.8 * sz })}</g>`;
    // "no shots logged" beside the ring where it crosses the fewest drawn lines (review: on the og
    // card it ran across a neighbouring hole): right or left of the ring, or under it, in the frame.
    const tw = 104 * sz, th = 16 * sz, drawn = [];
    for (const F of st.geo.features) { const P = F.pts.map(q => f(st.proj.m(q))); P.forEach((q, i) => { drawn.push(q); if (i) for (let t = .25; t < 1; t += .25) drawn.push([P[i - 1][0] + (q[0] - P[i - 1][0]) * t, P[i - 1][1] + (q[1] - P[i - 1][1]) * t]); }); }
    const spots = [[px + rx + 8 * sz, py + ry + 14 * sz, 'start'], [px - rx - 8 * sz, py + ry + 14 * sz, 'end'], [px, py + ry + 26 * sz, 'middle'], [px + rx + 8 * sz, py + 6 * sz, 'start'], [px - rx - 8 * sz, py + 6 * sz, 'end']];
    const box = ([x, y, a]) => { const x0 = a === 'start' ? x : a === 'end' ? x - tw : x - tw / 2; return [x0, y - th, x0 + tw, y + 3 * sz]; };
    const score = sp0 => { const [x0, y0, x1, y1] = box(sp0); if (x0 < 4 || x1 > w - 4 || y0 < 4 || y1 > h - 4) return Infinity; return drawn.filter(([x, y]) => x > x0 - 2 && x < x1 + 2 && y > y0 - 2 && y < y1 + 2).length; };
    const [nx, ny, na] = spots.reduce((b, c) => (score(c) < score(b) ? c : b));
    const note = `<text x="${r1(nx)}" y="${r1(ny)}" text-anchor="${na}" class="ptext faint" style="font-size:${r1(15 * sz)}px">no shots logged</text>`;
    return `<svg class="sketch course noshot" viewBox="0 0 ${w} ${h}" role="img" aria-label="No. ${st.n}, sketched, with the score ${st.strokes} on a par ${st.par} ringed on the green; no shots logged">${pr}<g class="pen">${sp}</g>`
      + `<text x="${r1(px)}" y="${r1(py + 16 * sz)}" text-anchor="middle" class="ptext strong" style="font-size:${r1(44 * sz)}px">${st.strokes}</text>${note}</svg>`;
  }
  sp += pen.line(px, py, px, py - 16, { w: 1.2 }) + pen.path(`M${r1(px)},${r1(py - 16)} l8,3 l-8,3 z`, { fill: OR, stroke: OR, fs: 'solid' });
  return `<svg class="sketch course" viewBox="0 0 ${w} ${h}" role="img" aria-label="No. ${st.n}, sketched with the shots in pencil">${pr}<g class="pen">${sp}</g></svg>`;
}
