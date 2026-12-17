// The course-renderer's declared inputs: exactly what of golf.json and the course cache a round's
// renders are made from. The output code (prepare.mjs, browser.js, outputs.mjs) is handed only
// renderInput()'s projection, so it can't read anything else; a round's key is the hash of that
// projection (key.mjs). course-renderer-check runs the output code with every undeclared golf.json
// field and course file made to throw, so a missing declaration fails the check, not a render.

// golf.json fields, per object. A field listed here and absent from the data reads as undefined.
export const DECLARED = {
  root: ['player', 'featured', 'courses', 'rounds'],
  player: ['hand'],                                   // which side a shot curves to (slice or hook)
  featured: ['best', 'worst'],                        // best/worst hole overrides (golfdata bestWorst)
  course: ['name', 'short', 'location', 'holes'],     // location: the map projection and the sun
  courseHole: ['par', 'handicap'],                    // par: scoring against par; handicap: tie-breaks
  round: ['id', 'course', 'start', 'end', 'holes', 'handicaps', 'shots'],   // start/end: the sun
  hole: ['strokes', 'putts', 'penalties'],            // putts: the putts drawn when none were recorded; not firstPuttFt (page-only)
  shot: ['hole', 'type', 'lie', 'club', 'from', 'to', 'note'],
};

// Course cache files (course/<slug>/ and the cache's courses/<slug>/) the renders read; <prefix> is
// the course map's file prefix, <ref> the matched OSM hole. Anything else in the cache is never
// read by the output code.
export const COURSE_FILES = [
  '<prefix>-osm.json', '<prefix>-trees.json', '<prefix>-buildings.json', '<prefix>-water.json',
  'species-prior.json', 'h<ref>-dem.json', 'naip-h<ref>-rgb.png', 'naip-h<ref>-cir.png',
];
export const courseFileRe = new RegExp(`^(?:${COURSE_FILES.map(p => p.replace(/[.]/g, '\\.').replace('<prefix>', '[a-z0-9-]+').replace('<ref>', '\\d+(?:w\\d+)?')).join('|')})$`);

const pick = (o, keys) => {
  if (o == null || typeof o !== 'object') return o;
  const out = {};
  for (const k of Object.keys(o)) if (keys.includes(k)) out[k] = o[k];   // the data's own key order
  return out;
};

// One round's declared inputs, as a golf.json of their own: { player, featured, courses: { <its
// course> }, rounds: [round] }. Everything the output code takes is in here, nothing else.
export function renderInput(g, round) {
  const c = g.courses[round.course];
  const r = pick(round, DECLARED.round);
  if (Array.isArray(r.holes)) r.holes = r.holes.map(h => (h ? pick(h, DECLARED.hole) : h));
  if (Array.isArray(r.shots)) r.shots = r.shots.map(s => pick(s, DECLARED.shot));
  const course = c && pick(c, DECLARED.course);
  if (course && Array.isArray(course.holes)) course.holes = course.holes.map(h => pick(h, DECLARED.courseHole));
  const P = { player: pick(g.player || {}, DECLARED.player), courses: { [round.course]: course }, rounds: [r] };
  if (g.featured) P.featured = pick(g.featured, DECLARED.featured);
  return P;
}

// The projection as canonical JSON (keys sorted at every level), for the round key: the same
// inputs give the same key whatever order the data writes its keys in.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

// For course-renderer-check: the projection with every object wrapped so that reading a field
// outside DECLARED is recorded in `seen.undeclared` (declared fields read, in `seen.read`). Array
// indices, length and methods, and symbols are not fields. The same object always gives the same
// wrapper (golfdata memoises per round object).
const CHILD = { 'root.player': 'player', 'root.featured': 'featured', 'root.courses': 'courses', 'root.rounds': '[round', 'courses.*': 'course', 'course.holes': '[courseHole', 'round.holes': '[hole', 'round.shots': '[shot' };
export function strict(P, seen = { read: new Set(), undeclared: new Set() }) {
  const cache = new WeakMap();
  const wrap = (o, kind) => {
    if (!kind || o == null || typeof o !== 'object') return o;
    if (cache.has(o)) return cache.get(o);
    let px;
    if (kind[0] === '[') px = new Proxy(o, { get: (t, k, rcv) => { const v = Reflect.get(t, k, rcv); return typeof k === 'string' && /^\d+$/.test(k) ? wrap(v, kind.slice(1)) : v; } });
    else if (kind === 'courses') px = new Proxy(o, { get: (t, k, rcv) => { const v = Reflect.get(t, k, rcv); return typeof k === 'string' ? wrap(v, CHILD['courses.*']) : v; } });
    else {
      const keys = DECLARED[kind], note = (k, how = '') => (keys.includes(k) ? seen.read : seen.undeclared).add(`${kind}.${k}${how}`);
      px = new Proxy(o, {
        get(t, k, rcv) {
          const v = Reflect.get(t, k, rcv);
          if (typeof k !== 'string' || (k in Object.prototype && !Object.hasOwn(t, k))) return v;
          note(k);
          return wrap(v, CHILD[`${kind}.${k}`]);
        },
        has(t, k) { if (typeof k === 'string') note(k, ' (in)'); return Reflect.has(t, k); },
        getOwnPropertyDescriptor(t, k) { if (typeof k === 'string') note(k, ' (own)'); return Reflect.getOwnPropertyDescriptor(t, k); },
        ownKeys(t) { for (const k of Reflect.ownKeys(t)) if (typeof k === 'string') note(k, ' (keys)'); return Reflect.ownKeys(t); },
      });
    }
    cache.set(o, px);
    return px;
  };
  return { P: wrap(P, 'root'), seen };
}
