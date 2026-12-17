// The hand font (2026-12-15, font round 3, option B): Kalam, 400 for labels and small
// text, 700 for the title, big numbers, scores and stat values. SIL OFL 1.1, Indian Type Foundry.
// fonts/Kalam-*.ttf are Latin subsets of github.com/google/fonts ofl/kalam (see fonts/README.md);
// build-page.mjs subsets them again to the page's own letters.
//
// One place for the @font-face rules, so the page, the course-renderer (the 3D notes are measured
// with this font, and the shot-less card is drawn with it) and the fallback page agree. The parts
// the course-renderer uses, and the font files, are in its code hash (course-renderer/deps.json):
// a change to them re-renders every round.
//
// The layout was tuned for Architects Daughter. Kalam's x-height is larger (0.511 em regular,
// 0.529 bold, against 0.469) and its line box taller, so each face is scaled to Architects
// Daughter's x-height with size-adjust (as the fonts3 comparison was, "matched by x-height"),
// and its ascent and descent are set to Architects Daughter's (0.986 / 0.403 em). The overrides
// are scaled by size-adjust too (measured in Chrome), hence the division.
export const FAMILY = 'Kalam';
const AD = { xh: 480 / 1024, asc: 1010 / 1024, desc: 413 / 1024 };
const pct = x => `${(x * 100).toFixed(2)}%`;
export const FACES = [
  { weight: 400, file: 'fonts/Kalam-Regular.ttf', name: 'kalam-400', xh: 0.511 },
  { weight: 700, file: 'fonts/Kalam-Bold.ttf', name: 'kalam-700', xh: 0.529 },
].map(f => ({ ...f, scale: AD.xh / f.xh }));

// The @font-face rules. url: face => the font's URL; format: 'woff2' (the page) or 'truetype';
// faces: which of FACES.
export const faceCss = (url, { format = 'woff2', display = 'swap', faces = FACES } = {}) => faces.map(f =>
  `@font-face { font-family: '${FAMILY}'; src: url(${url(f)}) format('${format}'); font-weight: ${f.weight}; font-display: ${display}; `
  + `size-adjust: ${pct(f.scale)}; ascent-override: ${pct(AD.asc / f.scale)}; descent-override: ${pct(AD.desc / f.scale)}; line-gap-override: 0%; }`).join('\n');
