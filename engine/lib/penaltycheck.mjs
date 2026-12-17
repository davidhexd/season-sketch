// The drop rule for generated penalty tee shots (lib/golfdata.mjs normalizeHole):
// the golfer is assumed to drop laterally from where the ball crossed the OB line or entered
// the water, no nearer the hole. For every penalised tee shot that went out of bounds or into water
// and was followed by a drop where it went out (not back by the tee):
//  - it records its crossing point C;
//  - the drop is no nearer the hole than C: straight-line distance to the pin, as in the Rules
//    (progress along the hole's line jumps at a dogleg), to 1 cm;
//  - the drop is in bounds (inside the OB line: straight through C along the hole's line there, or
//    along the shot's recorded obDir), on the same side of the hole, within 30 m of C;
//  - the ball finishes at least 1 m out;
//  - the drawn path (the same curve as scene.js: the chord bowed by the slice or hook, or not when
//    the shot says bow: 0) last crosses that line no nearer the hole than the drop (the Rules'
//    reference point is where the ball last crossed the edge).
// Used by test/penalty-check.mjs and, as a warning, by build-page.mjs.
import { holeStory, nearestOnLine, exitPoint, obLine, projector } from './golfdata.mjs';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Every checked shot in the rounds given (or just holes `only`, a Set of "roundId#n"):
// [{ where, ok, why | note }].
export function checkPenalties(g, rounds = g.rounds, only = null) {
  const out = [];
  for (const r of rounds.filter(r => r.shots?.length)) for (let h = 1; h <= r.holes.length; h++) {
    if (only && !only.has(`${r.id}#${h}`)) continue;
    let st; try { st = holeStory(g, r, h); } catch { st = null; }
    if (!st) continue;
    const { shots, line, proj } = st;
    shots.forEach((s, i) => {
      const next = shots[i + 1];
      if (!s.generated || !['ob', 'water'].includes(s.lie) || next?.type !== 'penalty') return;
      const drop = proj.m(next.to), tee = s.a;
      if (dist(tee, drop) < 15) return;   // a re-tee: not a lateral drop
      const where = `${r.id} No. ${h} (${s.lie})`, why = [];
      let note = '';
      const at = nearestOnLine(line, drop), pin = line[line.length - 1], toPin = dist(drop, pin);
      if (!s.cross) why.push('no crossing point recorded');
      else {
        const C = proj.m(s.cross), side = Math.sign(nearestOnLine(line, C).side) || 1, ob = obLine(line, C, side, s.obDir);   // metres past the OB line at C
        if (dist(C, pin) > toPin + .01) why.push(`crosses ${(dist(C, pin) - toPin).toFixed(2)} m further from the hole than the drop (the drop is nearer the hole)`);
        if (ob(drop) >= 0) why.push(`the drop is ${ob(drop).toFixed(1)} m out of bounds`);
        if (Math.sign(at.side) === -side && Math.abs(at.side) > 3) why.push('the drop is across the hole from the crossing');
        if (dist(C, drop) > 30) why.push(`the drop is ${dist(C, drop).toFixed(0)} m from the crossing`);
        if (ob(s.b) < 1) why.push('finishes inside the OB line');
        const X = exitPoint(line, tee, s.b, s.offset * (s.bow ?? 1), C, side, toPin, pin, s.obDir);
        if (!X) why.push('the drawn path last leaves play nearer the hole than the drop, or never');
        else note = `crossing ${(toPin - dist(C, pin)).toFixed(2)} m nearer the hole than the drop (drawn path ${(toPin - dist(X, pin)).toFixed(2)} m), ${dist(C, drop).toFixed(1)} m from it${s.bow === 0 ? ', unbowed' : ''}${s.obDir ? ', OB line turned' : ''}`;
      }
      out.push(why.length ? { where, ok: false, why: why.join('; ') } : { where, ok: true, note });
    });
  }
  return out;
}

// The fuzz (review, 2026-12-13): every logged penalty's drop moved -40..40 m east and north in
// 10 m steps, under two seeds (the round id seeds the generated path), each checked on its own
// hole. Deterministic: the same rounds every run. Returns { rounds, only } for checkPenalties.
export function fuzzRounds(g) {
  const rounds = [], only = new Set();
  for (const r of g.rounds.filter(r => r.shots?.length)) {
    const proj = projector(...g.courses[r.course].location);
    r.holes.forEach((hole, i) => {
      const n = i + 1, hs = r.shots.filter(s => s.hole === n && s.type !== 'putt');
      if (!hole?.penalties || hs.length < 2) return;   // null: an unscored hole (partial round)
      const dropShot = hs[1], d0 = proj.m(dropShot.from);
      for (let dx = -40; dx <= 40; dx += 10) for (let dy = -40; dy <= 40; dy += 10) for (const seed of [0, 1]) {
        const id = `${r.id}~fz${n}_${dx}_${dy}_${seed}`, drop = proj.ll([d0[0] + dx, d0[1] + dy]);
        const shots = r.shots.map(s => s === dropShot ? { ...s, from: drop } : s === hs[0] && s.to[0] === dropShot.from[0] && s.to[1] === dropShot.from[1] ? { ...s, to: drop } : s);
        rounds.push({ ...r, id, shots }); only.add(`${id}#${n}`);
      }
    });
  }
  return { rounds, only };
}
