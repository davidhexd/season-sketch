// Render-side banding ("why's the banding back, it doesn't look like natural
// water color"): terraces and blocky steps that the render itself makes out of soft paint (the
// gouache pass's hard sector pick, 8-bit steps), which the encoder check in still-quality.mjs
// can't see. src/terrace-check.js renders a test wash (soft blotches and grain, no hard edges at
// all) twice at the stills' resolution: plain, and through the gouache pass. With the grain
// blurred away, the steepest edges in the output (99.5th percentile of the gradient) should be
// no steeper than the input's by much; a pass that terraces soft paint makes new hard edges.
// NOT YET A GUARD (2026-12-13): it doesn't separate the old hard-pick Kuwahara from the soft one
// well enough to gate the course-renderer. On the test wash, light 1.445 against 1.415 and dark 1.052
// against 0.979; on the real scene (No. 3, plain render as the reference), 0.79-1.13 against
// 0.75-1.09. Kept as a diagnostic (test/render-entry.js ?terrace=1) until a better measure is found.
export const TERRACE_LIMIT = null;
export function edgeP995(rgba, w, h) {
  const L = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = .299 * rgba[i * 4] + .587 * rgba[i * 4 + 1] + .114 * rgba[i * 4 + 2];
  const r = 3, B = new Float32Array(w * h), g = [];
  for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) { let a = 0; for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) a += L[(y + j) * w + x + i]; B[y * w + x] = a / ((2 * r + 1) ** 2); }
  for (let y = 10; y < h - 10; y += 2) for (let x = 10; x < w - 10; x += 2) { const i = y * w + x; g.push(Math.hypot(B[i + 1] - B[i - 1], B[i + w] - B[i - w])); }
  g.sort((a, b) => a - b);
  return g[Math.floor(g.length * .995)];
}
export const terraceScore = (outRGBA, inRGBA, w, h) => +(edgeP995(outRGBA, w, h) / Math.max(1e-3, edgeP995(inRGBA, w, h))).toFixed(3);
