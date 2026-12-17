// The live "… ago" field under Round, written in pencil on the card, to the minute.
// EMS Tech is a single-stroke font (SIL OFL), so each digit is drawn stroke by stroke.
//
// The value is a fill-in field: pencil digits with printed units, e.g.
//   6 DAYS  4 HRS  12 MIN AGO
// Formats: under 1 min "just now"; under 1 h "12 MIN AGO"; under 1 day "4 HRS 12 MIN AGO";
// from 1 day "6 DAYS 4 HRS 12 MIN AGO", always days, hours and minutes, however long ago.
// Ticks on the wall-clock minute, so golf.js truncates the round's end to the minute.
//
// Only the fields that change are erased (with the golf pencil's eraser end) and rewritten.
//
//   const card = Pencil.card(svgEl);
//   card.set(value)              // draw instantly
//   card.play(from, to)          // animate one tick; resolves when done
//   card.prepare(from, to); card.render(t)   // deterministic, for recording
//   Pencil.since(lastMs, nowMs)  // -> value
//   Pencil.live(card, lastMs, { speed })     // minute-aligned ticker with visibility catch-up
import GLYPHS from './ems-glyphs.js';

  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = p => p < .5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
  const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let uid = 0;
  // Seeded randomness (mulberry32 on a string hash), so prepare()/render() stay deterministic.
  const rng = str => {
    let a = 2166136261;
    for (const ch of str) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  };

  // ---------- value ----------
  const MIN = 6e4, HOUR = 36e5, DAY = 864e5;
  function since(last, now = Date.now()) {
    const ms = Math.max(0, now - last);
    const f = (k, n, one, many) => ({ k, n, label: n === 1 ? one : many });
    if (ms < MIN) return { fmt: 'now', fields: [{ k: 'now', n: 'just now', label: '' }] };
    const m = Math.floor(ms / MIN) % 60, h = Math.floor(ms / HOUR) % 24, d = Math.floor(ms / DAY);
    let fmt, fields;
    if (ms < HOUR) { fmt = 'm'; fields = [f('m', m, 'min ago', 'min ago')]; }
    else if (ms < DAY) { fmt = 'hm'; fields = [f('h', h, 'hr', 'hrs'), f('m', m, 'min ago', 'min ago')]; }
    else { fmt = 'dhm'; fields = [f('d', d, 'day', 'days'), f('h', h, 'hr', 'hrs'), f('m', m, 'min ago', 'min ago')]; }   // always days, hours, minutes
    return { fmt, fields };
  }
  const text = v => v.fields.map(x => x.k === 'now' ? x.n : `${x.n} ${x.label}`).join(' ');

  // ---------- single-stroke lettering ----------
  function strokes(str, size, x0, base) {
    const G = GLYPHS, s = size / 1000, out = [];
    let x = x0;
    for (const ch of String(str)) {
      const g = G[ch];
      if (!g) { x += 378 * s; continue; }
      for (const sub of g[1].split('M').map(t => t.trim()).filter(Boolean)) {
        const nums = sub.replace(/L/g, ' ').trim().split(/\s+/).map(Number);
        let p = '';
        for (let i = 0; i < nums.length; i += 2) p += `${i ? 'L' : 'M'}${(x + nums[i] * s).toFixed(2)},${(base - nums[i + 1] * s).toFixed(2)}`;
        out.push(p);
      }
      x += g[0] * s;
    }
    return { paths: out, width: x - x0 };
  }
  const widthOf = (str, size) => strokes(str, size, 0, 0).width;
  // where the first character's ink starts, from its pen position
  const inkLeft = (str, size) => { const g = GLYPHS[String(str)[0]]; if (!g) return 0; const xs = g[1].replace(/[ML]/g, ' ').trim().split(/\s+/).map(Number).filter((_, i) => i % 2 === 0); return Math.min(...xs) * size / 1000; };

  // ---------- the card field ----------
  function card(svg, { size = 30, base = null, speed = 420, gap = 9 } = {}) {
    const id = ++uid, W = svg.viewBox.baseVal.width, H = svg.viewBox.baseVal.height;
    base = base ?? H * .74;
    const top = base - size * .8, bot = base + size * .12;
    const defs = el('defs', {}, svg);
    const gr = el('filter', { id: `gr${id}`, x: '-5%', y: '-30%', width: '110%', height: '160%' }, defs);
    el('feTurbulence', { type: 'fractalNoise', baseFrequency: '1.3', numOctaves: '2', seed: '7', result: 'n' }, gr);
    el('feColorMatrix', { in: 'n', type: 'matrix', values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2 0 0 0 -.05', result: 'a' }, gr);
    el('feComposite', { in: 'SourceGraphic', in2: 'a', operator: 'in', result: 'g' }, gr);
    el('feDisplacementMap', { in: 'g', in2: 'n', scale: '1.1', xChannelSelector: 'R', yChannelSelector: 'G' }, gr);
    // Smudge: patchy graphite, not a box. Low-frequency noise as alpha, softened.
    const sm = el('filter', { id: `sm${id}`, x: '-30%', y: '-60%', width: '160%', height: '220%' }, defs);
    el('feTurbulence', { type: 'fractalNoise', baseFrequency: '.11 .2', numOctaves: '2', seed: '11', result: 'n' }, sm);
    el('feColorMatrix', { in: 'n', type: 'matrix', values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 2.4 0 0 0 -1.05', result: 'a' }, sm);
    el('feComposite', { in: 'SourceGraphic', in2: 'a', operator: 'in', result: 'p' }, sm);
    el('feGaussianBlur', { in: 'p', stdDeviation: '2.2' }, sm);
    const mask = el('mask', { id: `er${id}`, maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: W, height: H }, defs);
    el('rect', { x: 0, y: 0, width: W, height: H, fill: '#fff' }, mask);
    const rubs = el('g', {}, mask);

    const smudges = el('g', { class: 'smudges' }, svg);
    const labels = el('g', { class: 'plabels' }, svg);
    const oldL = el('g', { class: 'graphite', mask: `url(#er${id})`, filter: `url(#gr${id})` }, svg);
    const curL = el('g', { class: 'graphite', filter: `url(#gr${id})` }, svg);
    const crumbs = el('g', { class: 'crumbs' }, svg);

    // The golf pencil, tip at the origin, eraser end at x = L.
    const L = 50, tool = el('g', { class: 'tool' }, svg), pencil = el('g', {}, tool);
    el('path', { d: 'M0,0 L8,-3.2 L8,3.2 Z', class: 'wood' }, pencil);
    el('path', { d: 'M0,0 L3,-1.2 L3,1.2 Z', class: 'tip' }, pencil);
    el('rect', { x: 8, y: -3.2, width: 32, height: 6.4, class: 'body' }, pencil);
    el('rect', { x: 40, y: -3.4, width: 3.5, height: 6.8, class: 'ferrule' }, pencil);
    el('path', { d: 'M43.5,-3.2 L48.5,-3.2 Q50,-3.2 50,-1.6 L50,1.6 Q50,3.2 48.5,3.2 L43.5,3.2 Z', class: 'eraser' }, pencil);
    const pose = (x, y, f, a = 1) => {
      tool.style.display = a > 0 ? '' : 'none';
      tool.setAttribute('opacity', a.toFixed(2));
      tool.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(-36)`);
      pencil.setAttribute('transform', `translate(${L / 2},0) rotate(${(180 * f).toFixed(1)}) scale(${(1 + .12 * Math.sin(Math.PI * f)).toFixed(3)}) translate(${-L / 2},0)`);
    };

    // Layout: right-aligned digits in two-digit slots, printed units of fixed width, so a
    // changing field never shifts its neighbours.
    const slotW = widthOf('88', size), slotW3 = widthOf('888', size);   // days can run to three digits
    let labelW = null;
    function measure(str) { const t = el('text', { class: 'plabel', x: -999, y: -999 }, labels); t.textContent = str.toUpperCase(); const w = t.getComputedTextLength(); t.remove(); return w; }
    // Label widths are reserved per format, so "1 HR" -> "2 HRS" never moves the minutes.
    const LABELS = { 'dhm:d': ['day', 'days'], 'wd:d': ['day ago', 'days ago'], h: ['hr', 'hrs'], m: ['min ago'], w: ['wk', 'wks'] };
    const lw = (fmt, k) => labelW[`${fmt}:${k}`] ?? labelW[k];
    // The first field is flush left (the counter lines up with the text above
    // it): its slot is as wide as its digits and its first stroke starts at x = 0, so a third
    // digit grows the line to the right. The later fields keep fixed, right-aligned slots.
    function layout(v) {
      labelW = labelW || Object.fromEntries(Object.entries(LABELS).map(([k, a]) => [k, Math.max(...a.map(measure))]));
      let x = v.fields.length ? -inkLeft(String(v.fields[0].n), size) : 0;
      return v.fields.map((fd, i) => {
        if (fd.k === 'now') return { ...fd, x, w: widthOf(fd.n, size), lx: null };
        const dw = widthOf(String(fd.n), size), sw = i === 0 ? dw : fd.k === 'd' ? slotW3 : slotW, slot = { ...fd, x: x + sw - dw, w: dw, lx: x + sw + 5 };
        x += sw + 5 + lw(v.fmt, fd.k) + gap;
        return slot;
      });
    }

    const state = { value: null, slots: [], groups: {}, labelEls: {} };
    function drawDigits(slot, layer) {
      const g = el('g', {}, layer), items = [];
      for (const d of strokes(slot.n, size, slot.x, base).paths) {
        const a = el('path', { d, class: 'stroke' }, g), b = el('path', { d, class: 'stroke2', transform: 'translate(.35,.25)' }, g);
        items.push({ a, b, len: a.getTotalLength() });
      }
      return { g, items, slot };
    }
    function drawLabels(slots) {
      labels.replaceChildren(); state.labelEls = {};
      for (const s of slots) if (s.lx != null) {
        const t = el('text', { class: 'plabel', x: s.lx.toFixed(1), y: base.toFixed(1) }, labels);
        t.textContent = s.label.toUpperCase(); state.labelEls[s.k] = t;
      }
    }

    function set(v) {
      curL.replaceChildren(); oldL.replaceChildren(); rubs.replaceChildren(); smudges.replaceChildren(); crumbs.replaceChildren();
      oldL.removeAttribute('opacity');
      state.value = v; state.slots = layout(v); state.groups = {};
      drawLabels(state.slots);
      for (const s of state.slots) state.groups[s.k] = drawDigits(s, curL);
      pose(0, 0, 0, 0); plan = null;
    }

    let plan = null;
    function prepare(from, to) {
      if (!from) { set({ fmt: to.fmt, fields: [] }); state.value = null; }
      else set(from);
      oldL.replaceChildren(); rubs.replaceChildren(); smudges.replaceChildren(); crumbs.replaceChildren();
      const newSlots = layout(to);
      // A new format, or a field changing width so that the ones after it move (only the first
      // field's slot fits its digits), rewrites them all. A field's own digits move inside its
      // right-aligned slot whenever their width changes, so compare where its label sits instead:
      // that moves only when an earlier field changes width (review, 2026-12-14: comparing the
      // digits' x erased the whole line every minute).
      const fmtChanged = !from || from.fmt !== to.fmt || newSlots.some(s => state.groups[s.k] && s.lx != null && Math.abs(state.groups[s.k].slot.lx - s.lx) > .01);
      const changed = new Set(newSlots.filter(s => fmtChanged || state.groups[s.k]?.slot.n !== s.n).map(s => s.k));
      if (fmtChanged) Object.keys(state.groups).forEach(k => changed.add(k));
      let t = .12;
      const erases = [], writes = [], labelSwaps = [];
      // Erase the changed old fields, left to right, with the eraser end.
      for (const s of state.slots) if (changed.has(s.k) && state.groups[s.k]) {
        const grp = state.groups[s.k]; oldL.appendChild(grp.g);
        const bx = s.x - 3, bw = s.w + 6, n = Math.max(3, Math.round(bw / 7));
        let d = `M${bx},${top + 5}`;
        for (let k = 1; k <= n; k++) d += ` L${(bx + bw * k / n).toFixed(1)},${(k % 2 ? bot : top + 3).toFixed(1)}`;
        const rub = el('path', { d, fill: 'none', stroke: '#000', 'stroke-width': size * .55, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, rubs);
        const len = rub.getTotalLength(); rub.setAttribute('stroke-dasharray', `${len} ${len}`); rub.setAttribute('stroke-dashoffset', len);
        const dur = .16 + bw / 260;
        const smd = el('rect', { x: bx - 2, y: top + 2, width: bw + 4, height: bot - top, class: 'smudge', filter: `url(#sm${id})`, opacity: 0 }, smudges);
        // Eraser crumbs: 2-5 per field, at most today's size (3.2 wide), anywhere across the
        // field in the band under the line; each appears as the eraser passes it.
        const r = rng(`${s.k}:${s.n}>${newSlots.find(x => x.k === s.k)?.n ?? ''}`);
        const cr = Array.from({ length: 2 + Math.floor(r() * 4) }, () => {
          const fx = .1 + .8 * r(), z = .5 + .5 * r(), x = bx + bw * fx - 1.6 * z, y = bot + 5 + 2 * r(), q = v => (v * z).toFixed(2);
          const c = el('path', { d: `M${x.toFixed(1)},${y.toFixed(1)} q${q(1.6)},${q(-1.6)} ${q(3.2)},0 q${q(-1)},${q(1.6)} ${q(-3.2)},0`, class: 'crumb', opacity: 0 }, crumbs);
          return { c, at: fx };
        });
        erases.push({ rub, len, s0: t, s1: t + dur, smd, cr });
        t += dur + .04;
      }
      // Flip the pencil, then write each changed field.
      const flip0 = t, flip1 = t + .24;
      t = flip1;
      const fresh = {};
      for (const s of newSlots) {
        if (!changed.has(s.k) && state.groups[s.k]) { fresh[s.k] = state.groups[s.k]; fresh[s.k].slot = s; continue; }
        const grp = drawDigits(s, curL); fresh[s.k] = grp;
        for (const it of grp.items) {
          for (const p of [it.a, it.b]) { p.setAttribute('stroke-dasharray', `${it.len + 1} ${it.len + 1}`); p.setAttribute('stroke-dashoffset', it.len + 1); }
          const dur = Math.max(.04, it.len / speed);
          writes.push({ ...it, s0: t, s1: t + dur });
          t += dur + .03;
        }
        t += .06;
      }
      for (const s of newSlots) if (s.lx != null && (fmtChanged || state.labelEls[s.k]?.textContent !== s.label.toUpperCase())) labelSwaps.push(s);
      const writeEnd = t;
      plan = { erases, writes, flip0, flip1, writeEnd, end: writeEnd + 1.0, fmtChanged, newSlots, labelSwaps, oldSlots: state.slots };
      state.groups = fresh; state.slots = newSlots; state.value = to;
      if (fmtChanged) drawLabels(newSlots);
      for (const s of plan.labelSwaps) if (state.labelEls[s.k]) state.labelEls[s.k].textContent = s.label.toUpperCase();
      return plan.end;
    }

    function render(t) {
      if (!plan) return;
      const P = plan;
      let tip = null, f = 0, alpha = 0;
      // Smudges, crumbs and the strokes the eraser missed fade out together after the rewrite,
      // done before P.end clears them, so nothing vanishes in one frame.
      const fade = 1 - clamp((t - P.writeEnd) / .9);
      oldL.setAttribute('opacity', ease(fade).toFixed(3));
      for (const e of P.erases) {
        const p = clamp((t - e.s0) / (e.s1 - e.s0));
        e.rub.setAttribute('stroke-dashoffset', e.len * (1 - p));
        // Smudge builds while rubbing and fades out after the rewrite.
        e.smd.setAttribute('opacity', (.1 * ease(p) * fade).toFixed(3));
        e.cr.forEach(({ c, at }) => c.setAttribute('opacity', (p > at ? .65 * fade : 0).toFixed(2)));
        if (p > 0 && p < 1) { tip = e.rub.getPointAtLength(e.len * p); f = 1; alpha = 1; }
      }
      for (const w of P.writes) {
        const p = clamp((t - w.s0) / (w.s1 - w.s0));
        for (const q of [w.a, w.b]) { q.setAttribute('stroke-dashoffset', ((w.len + 1) * (1 - p)).toFixed(2)); q.style.visibility = p > 0 ? '' : 'hidden'; }
        if (p > 0 && p < 1) { tip = w.a.getPointAtLength(w.len * p); f = 0; alpha = 1; }
      }
      // Labels that change (plural, or a new format) fade in as writing starts.
      labels.setAttribute('opacity', P.fmtChanged ? clamp((t - P.flip1) / .3).toFixed(2) : 1);
      if (!tip) {
        const firstErase = P.erases[0], firstWrite = P.writes[0], lastErase = P.erases[P.erases.length - 1], lastWrite = P.writes[P.writes.length - 1];
        if (firstErase && t < firstErase.s0) {           // arrive, eraser end down
          const a = firstErase.rub.getPointAtLength(0); tip = a; f = 1; alpha = clamp(t / .12);
        } else if (t >= P.flip0 - .04 && t < P.flip1 && firstWrite) {   // flip and travel
          const p = ease(clamp((t - P.flip0) / (P.flip1 - P.flip0)));
          const a = lastErase ? lastErase.rub.getPointAtLength(lastErase.len) : firstWrite.a.getPointAtLength(0);
          const b = firstWrite.a.getPointAtLength(0);
          tip = { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p - Math.sin(Math.PI * p) * 8 }; f = lastErase ? 1 - p : 0; alpha = 1;
        } else if (firstWrite && t >= P.flip1 && t < P.writeEnd + .2) {  // between strokes: hover at the last point
          const prev = [...P.writes].reverse().find(w => t >= w.s1) || firstWrite;
          const next = P.writes.find(w => t < w.s0);
          const a = prev.a.getPointAtLength(t >= prev.s1 ? prev.len : 0);
          if (next && t >= prev.s1) {
            const p = clamp((t - prev.s1) / Math.max(.01, next.s0 - prev.s1)), b = next.a.getPointAtLength(0);
            tip = { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p - Math.sin(Math.PI * p) * 3 };
          } else tip = a;
          f = 0; alpha = next ? 1 : 1 - clamp((t - P.writeEnd) / .2);
        }
      }
      if (tip && alpha > 0) pose(tip.x, tip.y, f, alpha); else pose(0, 0, 0, 0);
      if (t >= P.end) { oldL.replaceChildren(); rubs.replaceChildren(); smudges.replaceChildren(); crumbs.replaceChildren(); }
    }

    function play(from, to) {
      if (reduce()) { set(to); return Promise.resolve(); }
      const end = prepare(from, to);
      return new Promise(done => {
        const start = performance.now();
        const step = now => { const t = (now - start) / 1000; render(t); if (t < end) requestAnimationFrame(step); else done(); };
        requestAnimationFrame(step);
      });
    }
    return { set, prepare, render, play, get value() { return state.value; } };
  }

  // ---------- the live ticker ----------
  // Ticks on real minute boundaries (of the simulated clock when speed > 1). While the page
  // is hidden nothing runs; on return it catches up with one animated change.
  function live(c, last, { speed = 1, writeOnLoad = true, onChange = () => {} } = {}) {
    const t0 = Date.now(), clock = () => t0 + (Date.now() - t0) * speed;
    let shown = since(last, clock()), timer = null, busy = false, again = false;
    onChange(shown);
    // A change that arrives mid-write (a new end from setLast, say) is played when the write ends.
    const settle = () => { busy = false; if (again) { again = false; tick(); } };
    if (writeOnLoad) { busy = true; c.play(null, shown).then(settle); } else c.set(shown);
    const schedule = () => {
      clearTimeout(timer);
      const ms = (MIN - clock() % MIN) / speed + 40;
      timer = setTimeout(tick, ms);
    };
    async function tick() {
      if (document.hidden) return;
      if (busy) again = true;
      else {
        const next = since(last, clock());
        if (text(next) !== text(shown)) { busy = true; onChange(next); await c.play(shown, next); shown = next; settle(); }
      }
      schedule();
    }
    document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(timer); else tick(); });
    schedule();
    // A newer end for the featured round (golf.json at runtime), or another round's (rounds.js): rewrite once, then carry on.
    return { setLast(t) { if (t !== last) { last = t; tick(); } } };
  }

export { card, since, text, live };
