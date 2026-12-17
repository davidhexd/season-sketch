// Past rounds: flip through earlier rounds and see each one's scorecard and its best and worst
// holes. Two small arrow buttons after
// "Round" in the header step one round earlier or later. What follows the round changes: the
// Round cell's course, date and tee time (and the live clock, which counts from that round's
// end), the Score cell, the scorecard, and the best and worst holes. Index, the year charts and
// tiles, and the link preview stay on the latest round. Every other round is a fragment built by
// build-page.mjs (round-<id>.<hash>.html), fetched on intent; the neighbours are fetched ahead.
//
// The flip (design, 2026-12-14): only the values that change move. Each outgoing value is a copy
// laid over where it was, fading and lifting 6 px (150 ms); the new value fades in from 6 px below
// (220 ms, starting 140 ms in). The scorecard goes column by column, 12 ms apart; cells that are
// the same in both rounds never move. The old holes fade; the new ones show their pencil sketch at
// once and their 3D overview, painted by golf.js (hole3d.js still), cross-fades over it when ready.
// Only opacity and transform animate. A step mid-flight freezes everything where it is and flips
// on from there to the newest round; a paint that finishes for a round no longer shown is dropped.
// Reduced motion: an instant swap. ?round=<id> links to a round (the latest has none).
const OUT = 'cubic-bezier(.4, 0, 1, 1)', IN = 'cubic-bezier(.2, 0, 0, 1)';

export async function initRounds(api) {
  const nav = document.querySelector('.rp'), root = document.documentElement;
  if (!nav) return null;
  const res = await fetch(nav.dataset.index);
  if (!res.ok) throw new Error(`rounds index ${res.status}`);
  const index = await res.json(), list = index.rounds, home = index.at;
  const said = document.getElementById('rp-said'), card = document.querySelector('.card');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const btns = [...nav.querySelectorAll('button[data-step]')];
  const el = {
    score: document.querySelector('.hd-s dd'), where: document.querySelector('.hd-w dd'),
    sc: document.querySelector('.block.scorecard'), holes: document.querySelector('.block.holes'),
  };
  const clockLine = el.where.querySelector('.hd-line');
  // A round's nodes, by part. The shown round's are the page's own (kept when it leaves, so coming
  // back reuses them, drawn, bound and painted); others are parsed from their fragment once.
  const nodes = new Map();
  const take = () => ({
    score: [...el.score.childNodes], where: [...el.where.childNodes].filter(n => n !== clockLine),
    sc: [...el.sc.childNodes], holes: [...el.holes.childNodes],
  });
  nodes.set(list[home].id, Promise.resolve({ ...take(), last: null }));
  const parse = (r, html) => {
    const t = document.createElement('template'); t.innerHTML = html;
    const part = k => [...(t.content.querySelector(`[data-part="${k}"]`)?.childNodes || [])];
    const out = { score: part('score'), where: part('where'), sc: part('card'), holes: part('holes'), last: r.last };
    // the scorecard's marks draw in on the page's first load only: a flipped-in card is drawn
    for (const n of out.sc) n.querySelectorAll?.('.sc').forEach(x => x.classList.add('drawn'));
    return out;
  };
  const fetchRound = i => {
    const r = list[i];
    if (!nodes.has(r.id)) {
      const p = fetch(r.src, { priority: 'low' }).then(x => x.ok ? x.text() : Promise.reject(new Error(`${r.src} ${x.status}`))).then(h => parse(r, h));
      p.catch(() => nodes.delete(r.id));
      nodes.set(r.id, p);
    }
    return nodes.get(r.id);
  };
  // The neighbours of the shown round, ahead of a step (and their holes' data, cheaply).
  const ahead = i => {
    const idle = f => ('requestIdleCallback' in window ? requestIdleCallback(f, { timeout: 1500 }) : setTimeout(f, 300));
    idle(() => { for (const k of [i - 1, i + 1]) if (list[k]) fetchRound(k).then(warm, () => {}); });
  };
  const warmed = new WeakSet();
  const warm = n => { if (api.frugal) return; for (const f of n.holes.flatMap(x => [...(x.querySelectorAll?.('.holecard.past') || [])])) {
    if (warmed.has(f)) continue; warmed.add(f);
    const dir = new URL(f.dataset.hole, location.href);
    for (const name of Object.values(JSON.parse(f.dataset.files))) fetch(new URL(name, dir), { priority: 'low' }).catch(() => {});
  } };

  let at = home, flight = null, token = 0;
  const label = (dir, i) => { const t = list[i + dir]; return t ? `${dir < 0 ? 'Earlier' : 'Later'} round: ${t.label}` : dir < 0 ? 'Earlier round: none, this is the first' : 'Later round: none, this is the latest'; };
  const syncButtons = () => { for (const b of btns) { const d = +b.dataset.step; b.setAttribute('aria-label', label(d, at)); if (list[at + d]) b.removeAttribute('aria-disabled'); else b.setAttribute('aria-disabled', 'true'); } };
  const syncUrl = () => {
    const q = new URLSearchParams(location.search);
    if (at === home) q.delete('round'); else q.set('round', list[at].id);
    const qs = q.toString(); history.replaceState(history.state, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
    if (at === home) delete root.dataset.round; else root.dataset.round = list[at].id;
  };
  // Put a round's nodes in the page (the leaving round's nodes stay in its entry).
  const put = n => {
    for (const x of [...n.score, ...n.where, ...n.sc, ...n.holes]) if (x.style) { x.style.opacity = ''; x.style.transform = ''; }
    el.score.replaceChildren(...n.score);
    el.where.replaceChildren(...n.where, clockLine);
    el.sc.replaceChildren(...n.sc);
    el.holes.replaceChildren(...n.holes);
    el.holes.hidden = !n.holes.some(x => x.nodeType === 1);
    api.clock.setLast(n.last ? Date.parse(n.last) : null);
    api.fitWhere();
    for (const f of el.holes.querySelectorAll('.holecard[data-hole]')) if (!f.dataset.bound) { f.dataset.bound = '1'; if (f.classList.contains('past')) api.holes.bind(f); }
    api.refit();
  };

  // ---------- the flip ----------
  // An absolutely placed copy of a block over where it is now (in the card's box).
  const ghost = (block, cr) => {
    const r = block.getBoundingClientRect(), g = block.cloneNode(true);
    g.removeAttribute('id'); g.setAttribute('aria-hidden', 'true'); g.hidden = false;
    for (const x of g.querySelectorAll('[id]')) x.removeAttribute('id');
    Object.assign(g.style, { position: 'absolute', left: `${r.left - cr.left}px`, top: `${r.top - cr.top}px`, width: `${r.width}px`, margin: '0', pointerEvents: 'none', zIndex: '4' });
    g.classList.add('rp-ghost');
    return g;
  };
  const same = (a, b) => a && b && a.textContent.trim() === b.textContent.trim() && (a.querySelector('svg.mk')?.getAttribute('class') || '') === (b.querySelector('svg.mk')?.getAttribute('class') || '');
  // Freeze a flight where it is: every animation's current state written inline, then stopped.
  const freeze = f => { if (!f) return; for (const a of f.anims) { try { a.commitStyles(); } catch {} a.cancel(); } for (const g of f.ghosts) g.style.pointerEvents = 'none'; };

  const step = async dir => {
    const to = at + dir;
    if (!list[to]) return;
    return show(to);
  };
  const show = async (to, { instant = false } = {}) => {
    const my = ++token;
    let n;
    try { n = await fetchRound(to); } catch (e) { console.warn('golf: round unavailable', e); api.recheck?.(); return; }   // gone: likely an old page (its release pruned), so check it
    if (my !== token) return;   // a newer step won
    api.hideTip(); api.holes.leave();
    const from = at; at = to;
    const prev = flight; flight = null;
    const quiet = instant || reduce.matches;
    if (quiet) {
      freeze(prev); prev?.ghosts.forEach(g => g.remove());
      put(n);
    } else {
      // all layout reads first: the outgoing blocks as they look now (mid-flight included)
      const cr = card.getBoundingClientRect();
      freeze(prev);
      const blocks = [el.score, el.where, el.sc, el.holes].filter(b => !b.hidden);
      const ghosts = blocks.map(b => ghost(b, cr));
      // The copies keep the frozen look; the page's own elements go back to plain (they leave now,
      // and must come back clean if this round is shown again).
      for (const a of prev?.anims || []) { const t = a.effect?.target; if (t?.style && !t.closest('.rp-ghost')) { t.style.opacity = ''; t.style.transform = ''; } }
      // the earlier flight's copies fade out from where they froze
      const anims = [];
      for (const g of prev?.ghosts || []) anims.push(g.animate([{ opacity: 0 }], { duration: 120, easing: OUT, fill: 'forwards' }));
      put(n);
      for (const g of ghosts) card.append(g);
      const out = (x, d) => anims.push(x.animate([{ opacity: 0, transform: 'translateY(-6px)' }], { duration: 150, delay: d, easing: OUT, fill: 'forwards' }));
      const inn = (x, d, dur = 220) => anims.push(x.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: dur, delay: d, easing: IN, fill: 'backwards' }));
      const hide = x => { x.style.opacity = '0'; };
      const gh = b => ghosts[blocks.indexOf(b)];
      // the header: the Score cell and the Round cell's course and date, as wholes
      if (gh(el.score)) { for (const x of gh(el.score).children) out(x, 0); for (const x of el.score.children) inn(x, 140); }
      if (gh(el.where)) {
        for (const x of gh(el.where).children) { if (x.classList.contains('hd-line')) { hide(x); continue; } out(x, 0); }
        for (const x of el.where.children) if (!x.classList.contains('hd-line')) inn(x, 140);
      }
      // the scorecard: cell by cell, column by column; the same cell in both rounds stays still
      if (gh(el.sc)) {
        const ta = [...gh(el.sc).querySelectorAll('table.sc')], tb = [...el.sc.querySelectorAll('table.sc')];
        ta.forEach((t, k) => [...t.rows].forEach((row, ri) => {
          const rb = tb[k]?.rows[ri];
          [...row.cells].forEach((c, ci) => {
            const cb = rb?.cells[ci];
            if (same(c, cb)) { hide(c); return; }
            out(c, ci * 12); if (cb) inn(cb, 140 + ci * 12);
          });
          if (rb) for (let ci = row.cells.length; ci < rb.cells.length; ci++) inn(rb.cells[ci], 140 + ci * 12);
        }));
        for (const t of tb.slice(ta.length)) inn(t, 140);
      }
      // the holes: the old fade and settle; the new captions come in; the sketch shows at once
      if (gh(el.holes)) for (const [i, f] of [...gh(el.holes).querySelectorAll('.holecard')].entries()) {
        out(f.querySelector('figcaption'), i * 40);
        anims.push(f.querySelector('.shot3d').animate([{ opacity: 0, transform: 'scale(.985)' }], { duration: 160, delay: i * 40, easing: OUT, fill: 'forwards' }));
      }
      for (const [i, f] of [...el.holes.querySelectorAll('.holecard')].entries()) {
        inn(f.querySelector('figcaption'), 140 + i * 40);
        anims.push(f.querySelector('.shot3d').animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, delay: 150 + i * 40, fill: 'backwards' }));
      }
      const f = { anims, ghosts: [...ghosts, ...(prev?.ghosts || [])] };
      flight = f;
      Promise.all(anims.map(a => a.finished)).then(() => { if (flight !== f) return; for (const g of f.ghosts) g.remove(); for (const a of anims) a.cancel(); flight = null; }, () => {});
    }
    syncButtons(); syncUrl();
    if (said) said.textContent = `Round: ${list[at].said}`;
    paint(my);
    ahead(at);
    if (from === home) { /* the latest round's live 3D was closed (holes.leave) */ }
  };

  // ---------- the 3D overviews of a past round's holes ----------
  // Painted by golf.js's one painter (api.holes.paint: one at a time, one renderer, none while a
  // hole is open live), best first; a paint for a round no longer shown is dropped.
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const paint = my => api.holes.paint([...el.holes.querySelectorAll('.holecard.past')], () => my === token);
  // A theme switch repaints in the other palette; a much wider stage repaints sharper.
  dark.addEventListener('change', () => paint(token));
  document.addEventListener('golf3d:closed', () => paint(token));   // the holes a live one held back
  { let w0 = innerWidth; addEventListener('resize', () => { if (innerWidth > w0 * 1.3) { w0 = innerWidth; paint(token); } }); }

  // Arrow keys step while a button has focus (as the year links do); a dimmed end does nothing.
  nav.addEventListener('keydown', e => {
    const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!k) return;
    e.preventDefault(); step(k);
  });
  nav.addEventListener('click', e => {
    const b = e.target.closest('button[data-step]');
    if (!b || b.getAttribute('aria-disabled') === 'true') return;
    e.preventDefault(); step(+b.dataset.step);
  });

  nav.dataset.ready = '1';   // golf.js's own click handler (for a click before this loaded) stands down
  // A ?round= link (or a reload) opens on that round; an unknown round is dropped from the URL.
  const want = new URLSearchParams(location.search).get('round');
  const wi = want ? list.findIndex(r => r.id === want) : -1;
  if (want && wi >= 0 && wi !== home) await show(wi, { instant: true });
  else if (want) { at = home; syncUrl(); }
  root.classList.remove('rd-wait');
  ahead(at);
  return { step, show: id => { const i = list.findIndex(r => r.id === id); return i >= 0 ? show(i) : null; } };
}
