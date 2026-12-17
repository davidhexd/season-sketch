// The link preview's image for a preview hole without shots: its score-on-map card, the page's own
// sketch (charts.holeSketch) at 1200x630, light, which render.mjs screenshots as a JPEG. Keyed by
// the card's HTML itself (key.mjs cardKey), so this code is not part of the code hash: a change
// that alters the HTML re-renders the card the next time its round renders, and one that doesn't
// re-renders nothing.
import { holeSketch } from '../lib/charts.mjs';
import { cardPage } from '../lib/linkpreview.mjs';
import * as G from '../lib/golfdata.mjs';

// P: the round's declared inputs (inputs.mjs); css: the page's golf.css with its font faces filled in.
export function cardHtml(P, n, { worst, css }) {
  const round = P.rounds[0], st = G.holeStory(P, round, n);
  if (!st) throw new Error(`no OSM geometry for No. ${n}`);
  const c = P.courses[round.course];
  return cardPage({ css, sketch: holeSketch(st, P, 600, 630, 36), role: worst ? 'worst' : 'one', n, strokes: st.strokes, par: st.par, course: c.short || c.name });
}
