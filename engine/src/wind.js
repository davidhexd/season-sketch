// The putting tile's moving parts. The flag's wind: a triangular pennant that waves, more or less
// as gusts come and go (charts.mjs draws the still, golf.js waves it). And the ball's alignment line.
//
// wind(): a stepper, step(dt) -> { g, ph }. g (0..1) is the wind: a light breeze, and every 1.5 to
// 5 s a gust (0.55 to 1, 0.8 to 2.6 s long) that comes up in about 0.3 s and dies away in about 0.9 s.
// ph is the wave's phase, running faster in a gust.
export function wind(rand = Math.random) {
  let g = .3, ph = 0,   // the still's breeze (charts.mjs), so the first frame doesn't jump
    base = .15 + rand() * .15, target = base, left = 1 + rand() * 2, gust = false;
  return dt => {
    if ((left -= dt) <= 0) {
      gust = !gust;
      target = gust ? .55 + rand() * .45 : (base = .15 + rand() * .15);
      left = gust ? .8 + rand() * 1.8 : 1.5 + rand() * 3.5;
    }
    g += (target - g) * (1 - Math.exp(-dt / (target > g ? .3 : .9)));
    ph += dt * (3 + 11 * g);
    return { g, ph };
  };
}
// The pennant's outline at wind g and phase ph: n + 1 points along its top edge from the stick to the
// tip and back along its bottom edge, as [along, down, out]: along the flag's length (fraction of
// its full length, the flag flying straighter in a gust), down from the top of the stick (fraction
// of its height: it sags when the wind drops), and out of its plane (the flutter, a fraction of
// its height, larger toward the tip and in a gust).
export function pennant(g, ph, n = 6) {
  const top = [], bot = [], ext = .74 + .26 * g, sag = (1 - g) * .45, amp = .1 + .3 * g;
  for (let i = 0; i <= n; i++) {
    const x = i / n, w = amp * x * Math.sin(7 * x - ph), d = sag * x * x;
    top.push([ext * x, x / 2 + d + w * .35, w]);
    bot.push([ext * x, 1 - x / 2 + d + w * .35, w]);
  }
  return [...top, ...bot.slice(0, -1).reverse()];
}
// as an SVG path: the stick's top at (x0, y0), the flag fw long and fh high, flying to the left
export const pennantPath = (x0, y0, fw, fh, g, ph) => {
  const r = v => Math.round(v * 10) / 10;
  return 'M ' + pennant(g, ph).map(([a, d]) => `${r(x0 - fw * a)} ${r(y0 + fh * d)}`).join(' L ') + ' Z';
};
// The ball's alignment line: a third of a great circle, drawn on the ball as golfers do to aim a
// putt. m is the middle of the line on the ball and t its direction there, as unit vectors (x right,
// y up, z toward the camera); aim() sets it on top of the ball along the line to the hole. roll()
// turns both about the axis across the direction of travel by the distance rolled over the ball's
// radius (rolling without slipping). lineD() draws it as the camera sees it (sq, up: the sine and
// cosine of its elevation), for a ball of radius r centred at 0, 0: only the part on the near side.
export const aim = (dx, dz) => { const L = Math.hypot(dx, dz) || 1; return { m: [0, 1, 0], t: [dx / L, 0, dz / L] }; };
const rot = (v, a, c, s) => { const d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2]; return [0, 1, 2].map(i => v[i] * c + (a[(i + 1) % 3] * v[(i + 2) % 3] - a[(i + 2) % 3] * v[(i + 1) % 3]) * s + a[i] * d * (1 - c)); };
export const roll = (k, dx, dz, r) => {
  const L = Math.hypot(dx, dz); if (!L) return;
  const a = [dz / L, 0, -dx / L], c = Math.cos(L / r), s = Math.sin(L / r);
  k.m = rot(k.m, a, c, s); k.t = rot(k.t, a, c, s);
};
export const lineD = ({ m, t }, r, sq, up) => {
  const f = v => Math.round(v * 100) / 100, pts = [];
  for (let i = -4; i <= 4; i++) {   // 120 degrees of arc, every 15
    const u = i * Math.PI / 12, c = Math.cos(u), s = Math.sin(u), p = m.map((v, j) => v * c + t[j] * s);
    if (p[2] * up + p[1] * sq > 0) pts.push(`${f(p[0] * r)} ${f((p[2] * sq - p[1] * up) * r)}`);
  }
  return pts.length > 1 ? 'M ' + pts.join(' L ') : '';
};
