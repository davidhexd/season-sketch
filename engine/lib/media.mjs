// The page's media, drawn at build time: watercolour for fills, pencil for strokes.
//
// The marks used to share one SVG grain filter (#graphite, feTurbulence) that punched the same
// speckle into every stroke, bar, wash and course shape, and it was applied at paint time: a year
// switch's moving copies went without it (a turbulence per moving copy cost a frame), so the grain
// popped in after the colour when the switch settled. Here the texture is geometry instead: plain
// paths, seeded per chart, so the page paints finished with its HTML, every copy of a mark is the
// same pixels as the mark, and the build stays byte for byte the same for the same input.
//
//   washD(d, colour, seed, cls)  a fill: three translucent layers of the pigment, each the outline
//                                pushed in or out by smooth seeded noise and shifted a little (the
//                                pigment pools where they overlap and spreads unevenly at the rim),
//                                and a wet edge (the first layer's outline, thin) where watercolour
//                                dries darker. The card's paper grain shows through the layers.
//                                One <g class="w"> per shape; a dot is one solid (class wd).
//   taperD(d, colour, w, seed)   a stroke: a filled outline with pencil pressure, tapered over about
//                                3 units at each end, swelling in the middle with a slight waver.
//                                One path (class pc) per stroke, as rough.js gives it; each pass's
//                                outline runs out along the stroke and back (lift.js ends()).
//
// Opacities are CSS (golf.css .w, .wl, .we, .wd, .pc), per colour scheme; colours stay the CSS
// variables the charts pass. Paths are compact: an absolute start, then relative steps on the
// 0.1-unit grid (deltas of rounded points, so nothing drifts).

const r1 = v => Math.round(v * 10) / 10;
// Path data to polylines, one per subpath: the commands the charts and rough.js write (M L H V C Q Z,
// absolute and relative); curves flattened into `seg` pieces each. No dependency, so nothing new to install.
export function subpaths(d, seg = 8) {
  const tok = d.match(/[MLHVCQZmlhvcqz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) || [];
  const out = []; let cur = null, x = 0, y = 0, x0 = 0, y0 = 0, cmd = '', i = 0;
  const n = () => +tok[i++];
  const bez = (pts, f) => { for (let k = 1; k <= seg; k++) cur.push(f(k / seg)); return pts; };
  while (i < tok.length) {
    if (/[a-z]/i.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase(), ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { if (cur) { cur.push([x0, y0]); x = x0; y = y0; } cur = null; continue; }
    if (C === 'M') { x = ox + n(); y = oy + n(); x0 = x; y0 = y; out.push(cur = [[x, y]]); cmd = rel ? 'l' : 'L'; continue; }
    if (!cur) out.push(cur = [[x, y]]);
    if (C === 'L') { x = ox + n(); y = oy + n(); cur.push([x, y]); }
    else if (C === 'H') { x = ox + n(); cur.push([x, y]); }
    else if (C === 'V') { y = oy + n(); cur.push([x, y]); }
    else if (C === 'C') {
      const ax = x, ay = y, b1 = [ox + n(), oy + n()], b2 = [ox + n(), oy + n()], e = [ox + n(), oy + n()];
      bez(0, t => { const u = 1 - t; return [u * u * u * ax + 3 * u * u * t * b1[0] + 3 * u * t * t * b2[0] + t * t * t * e[0], u * u * u * ay + 3 * u * u * t * b1[1] + 3 * u * t * t * b2[1] + t * t * t * e[1]]; });
      [x, y] = e;
    } else if (C === 'Q') {
      const ax = x, ay = y, q = [ox + n(), oy + n()], e = [ox + n(), oy + n()];
      bez(0, t => { const u = 1 - t; return [u * u * ax + 2 * u * t * q[0] + t * t * e[0], u * u * ay + 2 * u * t * q[1] + t * t * e[1]]; });
      [x, y] = e;
    } else i++;   // anything else: skip a number rather than loop forever
  }
  // closed rings repeat their start at the end: drop the repeat (the wash closes its own ring)
  return out.map(P => P.length > 2 && P[0][0] === P[P.length - 1][0] && P[0][1] === P[P.length - 1][1] ? P.slice(0, -1) : P);
}
// Park-Miller: small, fast, and the same on every platform
const rng = seed => { let s = (Math.abs(Math.floor(seed)) % 2147483646) + 1; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
// smooth periodic noise in [-1, 1] over t in [0, 1): a few sines with seeded phases and weights
const loopNoise = (R, k = 4) => {
  const ph = Array.from({ length: k }, () => R() * 2 * Math.PI), am = Array.from({ length: k }, (_, i) => (.5 + R()) / (i + 1));
  const tot = am.reduce((a, b) => a + b, 0);
  return t => ph.reduce((s, p, i) => s + am[i] * Math.sin((i + 2) * t * 2 * Math.PI + p), 0) / tot;
};
// points evenly spaced along an open polyline (its last point kept)
const spaced = (pts, step) => {
  const out = [pts[0]]; let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], L = Math.hypot(bx - ax, by - ay);
    let d = step - carry;
    while (d <= L) { out.push([ax + (bx - ax) * d / L, ay + (by - ay) * d / L]); d += step; }
    carry = L - (d - step);
  }
  const a = out[out.length - 1], last = pts[pts.length - 1];
  if (Math.hypot(last[0] - a[0], last[1] - a[1]) > step * .3) out.push(last);
  return out;
};
const lengthOf = P => P.reduce((s, p, i) => i ? s + Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]) : 0, 0);
const normals = (P, loop) => P.map((p, i) => {
  const a = P[loop ? (i - 1 + P.length) % P.length : Math.max(0, i - 1)], b = P[loop ? (i + 1) % P.length : Math.min(P.length - 1, i + 1)];
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return [-dy / L, dx / L];
});
const num = v => String(r1(v)).replace(/^(-?)0\./, '$1.');
export const polyD = (P, close = true) => {
  const Q = P.map(p => [r1(p[0]), r1(p[1])]);
  let d = `M${num(Q[0][0])} ${num(Q[0][1])}l`;
  for (let i = 1; i < Q.length; i++) {
    const a = num(Q[i][0] - Q[i - 1][0]), b = num(Q[i][1] - Q[i - 1][1]);
    d += (i > 1 && !a.startsWith('-') ? ' ' : '') + a + (b.startsWith('-') ? '' : ' ') + b;
  }
  return d + (close ? 'z' : '');
};
const cl = (base, cls) => `${base}${cls ? ' ' + cls : ''}`;

// One closed outline as a wash (no group). cls: 'c' course paint (paler pigments, denser layers),
// 'h' a light area wash under a line.
function washPoly(P0, colour, seed, cls) {
  const xs = P0.map(p => p[0]), ys = P0.map(p => p[1]), s = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const R = rng(seed * 7919 + 13);
  if (s < 7) return `<path class="${cl('wd', cls)}" d="${polyD(P0)}" fill="${colour}"/>`;   // a dot: one soft solid
  const amp = Math.max(.7, Math.min(3.2, s * .1)), step = Math.max(2.2, Math.min(6, s / 6));
  const P = spaced([...P0, P0[0]], step).slice(0, -1), N = normals(P, true);
  const layer = grow => {
    const n = loopNoise(R), dx = (R() - .5) * amp * 1.1, dy = (R() - .5) * amp * 1.1;
    return P.map((p, i) => { const v = n(i / P.length) * amp + grow; return [p[0] + N[i][0] * v + dx, p[1] + N[i][1] * v + dy]; });
  };
  const L = [layer(-amp * .15), layer(amp * .25), layer(-amp * .55)];
  return L.map(q => `<path class="${cl('wl', cls)}" d="${polyD(q)}" fill="${colour}"/>`).join('')
    + `<path class="${cl('we', cls)}" d="${polyD(L[0])}" stroke="${colour}"/>`;
}
// A fill: every closed subpath of d as a wash, in one group (one mark for the draw-in and the morph).
export function washD(d, colour, seed, cls = '') {
  const parts = subpaths(d).filter(P => P.length > 2).map((P, i) => washPoly(P, colour, seed + i * 31, cls));
  if (!parts.length) return '';
  return parts.length === 1 && parts[0].startsWith('<path class="wd') ? parts[0] : `<g class="${cl('w', cls)}">${parts.join('')}</g>`;
}

// A stroke: each subpath of d (rough.js output: every pass of every side) as a pencil line with
// pressure, all in one path, as rough.js gives them (one mark for the draw-in, as before; within
// one path the passes' overlaps don't darken).
export function taperD(d, colour, w, seed) {
  const R = rng(seed * 104729 + 7);
  const out = subpaths(d).filter(P => P.length > 1).map(P0 => {
    const len = lengthOf(P0);
    if (len < .3) return '';
    const step = Math.max(.25, Math.min(2.4, len / 4)), P = spaced(P0, step);
    if (P.length < 2) return '';
    const N = normals(P, false), n = loopNoise(R, 3), Lp = P.length - 1, tip = Math.min(.5, 3.2 / Math.max(1, len));
    const wid = P.map((_, i) => {
      const t = i / Lp, e = Math.min(1, t / tip, (1 - t) / tip);
      return w * .78 * (.38 + .62 * Math.sqrt(Math.max(0, e))) * (.86 + .22 * n(t * .5));
    });
    const A = P.map((p, i) => [p[0] + N[i][0] * wid[i] / 2, p[1] + N[i][1] * wid[i] / 2]);
    const B = P.map((p, i) => [p[0] - N[i][0] * wid[i] / 2, p[1] - N[i][1] * wid[i] / 2]).reverse();
    return polyD([...A, ...B]);
  }).join('');
  return out ? `<path class="pc" d="${out}" fill="${colour}"/>` : '';
}
