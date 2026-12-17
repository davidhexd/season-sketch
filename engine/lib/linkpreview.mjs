// The golf page's link preview: what iMessage, Slack, WhatsApp and the rest
// show when the page's URL is shared. Title from the site config (site.mjs); the description is one line
// of top-line stats from golf.json; the image is the worst hole of the latest round (course-renderer/render.mjs
// writes it as og-light-1200x630.jpg), and its flyover as an mp4 (og:video, flyover-light-600.mp4,
// which iMessage and Discord play inline). The page itself never loads either: they are only
// named in <meta> tags.
import * as G from './golfdata.mjs';
import * as S from './site.mjs';
import { boxes } from './mp4.mjs';

// The rendered files that exist only for the preview: kept out of the page's data-files list.
export const OG_IMAGE = 'og-light-1200x630.jpg', OG_VIDEO = 'flyover-light-600.mp4';
export const previewOnly = name => name === OG_IMAGE || name === OG_VIDEO;

// The name the heading uses (build-page.mjs first): player.short, else the first word of the name.
export const title = g => S.title(g?.player?.short || (g?.player?.name || 'My').split(' ')[0]);

const MAX = 120;
const toPar = d => d === 0 ? 'E' : d > 0 ? `+${d}` : `${d}`;
// "Handicap 18.6 · 13 rounds in 2026 · Best 89 · Oct 25: 93 (+21) at Harding Park".
// Each part only when its data is there; past MAX characters the course name goes first. The round
// is the pictured one (the featured round, the page's own), named by its date (review, 2026-12-14:
// the page can open on an older round with shots, so not "Latest round").
// opts.year: a past year's line (a shared ?year= link): that year's rounds and best, the handicap
// at its end (the history's last value that year), and opts.round, the year's pictured round.
export function statsLine(g, { year: Y = null, round: R = null } = {}) {
  const past = Y != null && Y !== G.currentYear(g);
  const round = R || G.featuredRound(g), y = G.year(g, Y ?? undefined), parts = [];
  const hc = past ? handicapAt(g, Y) : g.handicap?.index;
  if (Number.isFinite(hc)) parts.push(`Handicap ${hc.toFixed(1)}`);
  if (y.rounds.length) parts.push(`${y.rounds.length} ${y.rounds.length === 1 ? 'round' : 'rounds'} in ${y.year}`);
  if (y.best) parts.push(`Best ${G.total(y.best)}`);
  let latest = null, course = '';
  if (round?.holes?.length && g.courses[round.course]) {
    const strokes = G.total(round), par = G.parScored(g, round);
    latest = `${G.local(round.start).day}: ${strokes}${G.thru(round)} (${toPar(strokes - par)})`;
    const c = g.courses[round.course];
    course = c.short || c.name || '';
  }
  const join = extra => [...parts, ...(latest ? [latest + extra] : [])].join(' · ');
  const full = join(course ? ` at ${course}` : '');
  return full.length <= MAX ? full : join('');
}

// The handicap index at the end of year Y: the last history value dated in or before it.
export function handicapAt(g, Y) {
  const h = (g.handicap?.history || []).filter(p => +String(p.date).slice(0, 4) <= Y).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  return h.length ? h[h.length - 1].index : null;
}

// A shared ?round= link's description (2026-12-14): that round's date, score, to-par and course,
// then its pictured hole. Past MAX characters the hole goes first, then the course.
// "Sep 5, 2026 · 95 (+23) at Sample Links · Worst hole No. 18: 9 on a par 5"
export function roundLine(g, r) {
  const L = G.local(r.start), c = g.courses[r.course] || {}, course = c.short || c.name || '';
  const strokes = G.total(r), date = `${L.day}, ${L.y}`;
  let score = '';
  try { score = `${strokes}${G.thru(r)} (${toPar(strokes - G.parScored(g, r))})`; } catch { score = `${strokes}${G.thru(r)}`; }
  let hole = '';
  try {
    const bw = G.bestWorst(g, r), n = bw && (bw.worst ?? bw.best), h = n && r.holes[n - 1], par = n && G.pars(g, r)[n - 1];
    if (h && par) hole = `${bw.worst != null && !bw.same ? 'Worst hole' : 'The hole'} No. ${n}: ${h.strokes} on a par ${par}`;
  } catch {}
  for (const parts of [[date, `${score} at ${course}`, hole], [date, `${score} at ${course}`], [date, score]]) {
    const line = parts.filter(Boolean).join(' · ').replace(/ at $/, '');
    if (line.length <= MAX) return line;
  }
  return `${date} · ${score}`;
}

// The round a shared ?year= link pictures: the featured round when it's in that year, else the
// year's latest round that has(r) (a rendered preview), else the year's latest round.
export function yearRound(g, Y, has = () => true) {
  const f = G.featuredRound(g);
  if (f && G.local(f.start).y === Y) return f;
  const inY = g.rounds.filter(r => G.local(r.start).y === Y).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  return inY.find(has) || inY[0] || null;
}

const esc = t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
// The page's origin (site.mjs): GOLF_SITE or the site config's url; '' when it has none.
export const site = S.url;

// The <head> tags. image: { path (relative to the page), width, height, alt } or null.
// query: '?round=<id>' or '?year=<y>' for a shared link's own tags (og:url and canonical keep it).
// The block sits between OG_START and OG_END in the page, so a host can swap in a
// round's or a year's block (og.json) for a shared link.
export const OG_START = '<!--og-->', OG_END = '<!--/og-->';
export function headTags({ title: t, description, image = null, video = null, query = '' }) {
  const base = site(), abs = p => base ? new URL(p, base).href : p;
  const tags = [
    `<meta name="description" content="${esc(description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(t)}">`,
    `<meta property="og:title" content="${esc(t)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    ...(base ? [`<meta property="og:url" content="${esc(base + query)}">`] : []),
  ];
  if (image) tags.push(
    `<meta property="og:image" content="${esc(abs(image.path))}">`,
    `<meta property="og:image:type" content="image/jpeg">`,
    `<meta property="og:image:width" content="${image.width}">`,
    `<meta property="og:image:height" content="${image.height}">`,
    `<meta property="og:image:alt" content="${esc(image.alt)}">`);
  if (video) tags.push(
    `<meta property="og:video" content="${esc(abs(video.path))}">`,
    `<meta property="og:video:secure_url" content="${esc(abs(video.path))}">`,
    `<meta property="og:video:type" content="video/mp4">`,
    `<meta property="og:video:width" content="${video.width}">`,
    `<meta property="og:video:height" content="${video.height}">`);
  tags.push(
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${esc(t)}">`,
    `<meta name="twitter:description" content="${esc(description)}">`);
  if (image) tags.push(`<meta name="twitter:image" content="${esc(abs(image.path))}">`, `<meta name="twitter:image:alt" content="${esc(image.alt)}">`);
  tags.push(`<title>${esc(t)}</title>`);
  if (S.canonical()) tags.push(`<link rel="canonical" href="${esc(S.canonical() + query)}">`);
  return tags.join('\n');
}

// The preview hole: the worst hole of the latest round (the best when they tie, or when the worst
// has no render). Returns the manifest entry, or null.
export function previewHole(manifest) {
  const h = manifest?.holes;
  return [h?.worst, h?.best].find(x => x?.files?.[OG_IMAGE]) || null;
}

export function imageAlt(g, round, n, role = 'worst', card = false) {
  const c = g.courses[round.course], h = round.holes[n - 1], par = G.pars(g, round)[n - 1];
  const of = `the ${role} hole of the round on ${G.local(round.start).day}`;
  if (card) return `Hole ${n} at ${c?.short || c?.name || round.course}, ${of}, sketched in pencil with the score ${h?.strokes} on a par ${par} ringed on the green; no shots logged`;
  return `Hole ${n} at ${c?.short || c?.name || round.course}, ${of}, in watercolour with the shots drawn in orange`;
}

// The link preview's image for a hole without shots: its score-on-map card
// (charts.holeSketch), light theme, 1200x630: the label and score on the left as on the page,
// the hole on the right. course-renderer/render.mjs renders this page in its headless Chrome and saves a JPEG.
// css: the page's golf.css with its font URL filled in; sketch: holeSketch(story, g, 600, 630, 36).
export function cardPage({ css, sketch, role, n, strokes, par, course }) {
  const label = role === 'best' ? 'Best hole' : role === 'worst' ? 'Worst hole' : 'The hole';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="color-scheme" content="light"><style>${css}
html,body{margin:0;width:1200px;height:630px;overflow:hidden;background:var(--card)}
.og{display:grid;grid-template-columns:600px 600px;width:1200px;height:630px;background:var(--card)}
.og .txt{display:flex;flex-direction:column;justify-content:center;padding:0 0 0 84px}
.og .printed-label{font-size:40px;line-height:1.2;color:var(--ink,#23221f)}
.og .res{font:700 58px/1.25 var(--hand);color:var(--accent)}
.og .where{font:400 30px/1.4 var(--hand);color:var(--ink-l,#8a8780);margin-top:18px}
.og svg.sketch{width:600px;height:630px;display:block}
</style></head><body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><filter id="graphite" x="-3%" y="-15%" width="106%" height="130%">
<feTurbulence type="fractalNoise" baseFrequency="1.25" numOctaves="2" seed="3" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 -.05" result="a"/><feComposite in="SourceGraphic" in2="a" operator="in"/></filter></defs></svg>
<div class="og"><div class="txt"><span class="printed-label">${esc(label)} · No. ${n}</span><span class="res">${strokes} on a par ${par}</span><span class="where">${esc(course)}</span></div>${sketch}</div>
</body></html>`;
}

// An mp4's frame size, from its track header (lib/mp4.mjs writes one video track).
export function mp4Size(buf) {
  const t = boxes(buf).find(b => b.type === 'tkhd');
  if (!t) throw new Error('mp4 without a tkhd');
  const at = t.start + (buf[t.start + 8] === 1 ? 96 : 84);   // width, then height (16.16), after the matrix
  return { width: buf.readUInt32BE(at) >>> 16, height: buf.readUInt32BE(at + 4) >>> 16 };
}
