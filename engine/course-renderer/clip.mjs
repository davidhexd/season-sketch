// Clipping to an axis-aligned box: the mapped water (fetch-course.mjs, per course) and each hole's
// crop (prepare.mjs) use the same functions. Output code (deps.mjs).
// Sutherland-Hodgman: a closed ring clipped to an axis-aligned box (exact for even-odd fill
// inside the box).
export function clipRing(ring, [x0, y0, x1, y1]) {
  let out = ring[0][0] === ring.at(-1)[0] && ring[0][1] === ring.at(-1)[1] ? ring.slice(0, -1) : ring.slice();
  for (const [inside, cut] of [
    [p => p[0] >= x0, (a, b) => [x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0])]],
    [p => p[0] <= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
    [p => p[1] >= y0, (a, b) => [a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0]],
    [p => p[1] <= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]],
  ]) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[(i + inp.length - 1) % inp.length], b = inp[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) return [];
  }
  return out.length > 2 ? out : [];
}
// A polyline's runs whose segments touch the box (a segment may cross it with both ends outside).
export function clipLine(pts, [x0, y0, x1, y1]) {
  const runs = []; let cur = null;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k];
    const hit = Math.max(a[0], b[0]) >= x0 && Math.min(a[0], b[0]) <= x1 && Math.max(a[1], b[1]) >= y0 && Math.min(a[1], b[1]) <= y1;
    if (hit) { if (!cur) { cur = [a]; runs.push(cur); } cur.push(b); } else cur = null;
  }
  return runs;
}
