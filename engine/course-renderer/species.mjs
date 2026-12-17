// Trees by species, from data. The only authored part is ARCHETYPES (how to paint a kind of
// tree) and the trait rules that map a species onto one. Which species grow on a course, and
// which species each tree is, come from data at build time:
//   1. OSM natural=tree tags (species, genus, leaf_type, leaf_cycle), ODbL.
//   2. GBIF occurrences near the course (CC0 and CC BY 4.0 records only), as a regional prior.
//   3. For an untagged tree: the tagged trees around it, its NAIP colour, and the prior.
// The result is stylized and inferred, like the shot shapes.

// Painting archetypes. Shape and layering parameters live in src/trees-paint.js under the
// same keys; here is what each is for and its proportions (height / crown radius).
export const ARCHETYPES = {
  windswept: { label: 'windswept cypress', hr: 2.0, eg: 'Monterey cypress' },
  'pine-clump': { label: 'rounded pine clumps', hr: 2.8, eg: 'Monterey pine' },
  eucalypt: { label: 'tall airy eucalypt', hr: 4.2, eg: 'blue gum' },
  'oak-dome': { label: 'broad dome', hr: 1.9, eg: 'coast live oak' },
  columnar: { label: 'columnar conifer', hr: 4.6, eg: 'Leyland cypress, redwood' },
  palm: { label: 'palm', hr: 5, eg: 'Canary Island date palm' },
};

// Common genera and species. Anything else falls through to the trait rules below.
// Latin or common names (OSM uses both: species=* and imported city inventories' species:en).
const BY_NAME = [
  [/^(Cupressus|Hesperocyparis) macrocarpa|monterey cypress/i, 'windswept'],
  [/^Cupressus (leylandii|sempervirens)|Cuprocyparis|^Sequoia|^Sequoiadendron|^Calocedrus|^Thuja|^Chamaecyparis|^Populus nigra|leyland|redwood|sequoia|incense cedar|italian cypress|arborvitae/i, 'columnar'],
  [/^Cupressus|^Hesperocyparis|^Juniperus|^Pinus (pinea|halepensis)|juniper|cypress|stone pine/i, 'windswept'],
  [/^Pinus|^Picea|^Abies|^Pseudotsuga|^Cedrus|^Araucaria|pine|spruce|\bfir\b|cedar/i, 'pine-clump'],
  [/^Eucalyptus|^Corymbia|^Melaleuca|^Acacia melanoxylon|^Casuarina|^Leptospermum|^Agonis|eucalypt|\bgum\b|iron ?bark|tea ?tree|blackwood|she-?oak|paperbark|peppermint/i, 'eucalypt'],
  [/^Phoenix|^Washingtonia|^Syagrus|^Trachycarpus|^Cordyline|^Dicksonia|^Cyathea|palm|tree fern|cabbage tree/i, 'palm'],
  [/^Quercus|^Umbellularia|^Arbutus|^Platanus|^Acer|^Prunus|^Pittosporum|^Ficus|^Metrosideros|^Salix|^Alnus|^Acacia|^Ligustrum|^Fraxinus|^Betula|^Liquidambar|^Pyrus|^Malus|^Magnolia|^Ulmus|^Ginkgo|^Olea|^Aesculus|oak|maple|cherry|plum|\bash\b|birch|willow|alder|laurel|sweet ?gum|pear|elm|magnolia|ginkgo|olive|sycamore|plane|banyan|\bfig\b|privet|hawthorn|buckeye|redbud|dogwood|karo/i, 'oak-dome'],
];
const BY_FAMILY = { Pinaceae: 'pine-clump', Cupressaceae: 'columnar', Taxaceae: 'columnar', Arecaceae: 'palm', Myrtaceae: 'eucalypt', Casuarinaceae: 'eucalypt' };

// Species -> archetype: a name match, then family, then OSM traits, then broadleaf dome.
export function archetypeOf({ species, genus, family, leaf_type, leaf_cycle } = {}) {
  const name = species || genus;
  if (name) for (const [re, a] of BY_NAME) if (re.test(name)) return { a, how: 'name' };
  if (family && BY_FAMILY[family]) return { a: BY_FAMILY[family], how: 'family' };
  if (leaf_type === 'needleleaved') return { a: 'pine-clump', how: 'trait' };
  if (leaf_type === 'broadleaved' || leaf_cycle) return { a: 'oak-dome', how: 'trait' };
  // A named tree we don't know: most unknowns are broadleaved, so a broad dome.
  if (name) return { a: 'oak-dome', how: 'default' };
  return null;
}

// Families whose GBIF records count toward the regional prior (woody plants).
export const TREE_FAMILIES = { Pinaceae: 3925, Cupressaceae: 8144, Myrtaceae: 5014, Fagaceae: 4689, Arecaceae: 7681, Salicaceae: 6664,
  Sapindaceae: 6657, Betulaceae: 4688, Platanaceae: 6693, Oleaceae: 6652, Lauraceae: 6688, Casuarinaceae: 5352, Ulmaceae: 2382, Magnoliaceae: 4690 };

// NAIP colour of a crown -> a weak hint: blue-grey reads eucalypt, very dark reads conifer.
function colourHint([r, g, b]) {
  const lum = .3 * r + .59 * g + .11 * b, blue = b - (r + g) / 2;
  const h = { 'windswept': 1, 'pine-clump': 1, eucalypt: 1, 'oak-dome': 1, columnar: 1, palm: .2 };
  if (blue > -6) h.eucalypt += .8;
  if (lum < 70) { h['windswept'] += .5; h['pine-clump'] += .5; }
  if (g > r + 18 && lum > 85) h['oak-dome'] += .5;
  return h;
}

// Assign every tree an archetype and a species label with a confidence.
//   trees: [{x, y (metres), r, tagged: {species, genus, leaf_type, leaf_cycle} | null, naip: [r,g,b]}]
//   prior: [{species, family, count}] from GBIF
export function assign(trees, prior) {
  const priorA = {};
  for (const p of prior) { const m = archetypeOf(p); if (m) priorA[m.a] = (priorA[m.a] || 0) + p.count; }
  const priorTot = Object.values(priorA).reduce((a, b) => a + b, 0) || 1;
  const tagged = trees.filter(t => t.tagged && archetypeOf(t.tagged));
  for (const t of tagged) { const m = archetypeOf(t.tagged); t.arch = m.a; t.species = t.tagged.species || t.tagged.genus || null; t.conf = 1; t.source = 'osm'; }
  for (const t of trees) {
    if (t.arch) continue;
    // The 15 nearest tagged trees vote, closer ones louder; the regional prior adds a little.
    const near = tagged.map(n => [Math.hypot(n.x - t.x, n.y - t.y), n]).sort((a, b) => a[0] - b[0]).slice(0, 15);
    const votes = {}, names = {};
    for (const [d, n] of near) {
      const w = 1 / (1 + d / 50);
      votes[n.arch] = (votes[n.arch] || 0) + w;
      if (n.species) names[n.arch + '|' + n.species] = (names[n.arch + '|' + n.species] || 0) + w;
    }
    const vt = Object.values(votes).reduce((a, b) => a + b, 0) || 1, hint = colourHint(t.naip || [80, 95, 70]), score = {};
    for (const a of Object.keys(ARCHETYPES)) score[a] = ((votes[a] || 0) / vt + .3 * ((priorA[a] || 0) / priorTot) + .01) * hint[a];
    const best = Object.entries(score).sort((x, y) => y[1] - x[1])[0][0];
    const tot = Object.values(score).reduce((a, b) => a + b, 0);
    // Confidence: the winner's share, discounted when the nearest tagged tree is far away.
    t.arch = best; t.conf = +((score[best] / tot) / (1 + (near[0]?.[0] ?? 500) / 150)).toFixed(2); t.source = near.length ? 'neighbours' : 'prior';
    const nm = Object.entries(names).filter(([k]) => k.startsWith(best + '|')).sort((x, y) => y[1] - x[1])[0];
    t.species = nm ? nm[0].split('|')[1] : null;
  }
  return trees;
}
