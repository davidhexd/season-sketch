// The flyover for a hole, played live on a click, from the current view (normally the whole-hole
// overview) into the tee shot. For each shot the camera first frames the strike
// and where the ball will land, with margin (2026-12-13: "keep the strike location in
// view"), then eases a little closer while the ball is in the air, and holds a beat where it
// finished. The putts play over the green, and the flyover ends zoomed out on the whole hole.
// plan() turns the shots into camera segments; at() says where the flyover is at time t.
import * as THREE from 'three';
import { fitView } from './scene.js';

// Pacing (2026-12-13: "cap roll time on screen for chips"): the longest a roll plays on
// screen, in seconds. A roll that would run longer at the flight's own speed-up (chips mostly) is
// sped up to fit, starting at true speed at touchdown and easing the extra speed-up in over its
// first ROLL_RAMP of the time (rollWarp), so it keeps its deceleration and eases to rest. Rolls
// under it (drives, approaches) play at true speed.
export const ROLL_CAP_S = 2, ROLL_RAMP = .35;
// The roll's real-time fraction (0-1) at on-screen fraction p of a segment sped up from D0 to D s:
// speed 1/D0 at first, eased (smoothstep) up to a constant c over the ramp, arriving at 1 at p = 1.
export function rollWarp(p, D0, D) {
  if (!(D0 > D)) return p;
  const r = ROLL_RAMP * D, c = 1 / D0 + (1 - D / D0) / (D - r / 2), t = p * D, u = Math.min(1, t / r);
  return Math.min(1, t / D0 + (c - 1 / D0) * (t < r ? r * (u ** 3 - u ** 4 / 2) : r / 2 + t - r));
}
const ease = x => x < .5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
const lerpAngle = (a, b, t) => { const d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return a + d * t; };
const mix = (A, B, t) => ({ target: A.target.clone().lerp(B.target, t), r: A.r + (B.r - A.r) * t, phi: A.phi + (B.phi - A.phi) * t, theta: lerpAngle(A.theta, B.theta, t) });

export function plan(H, start = null) {
  const { views, shots } = H, segs = [];
  const flying = shots.filter(s => s.type !== 'putt' && s.type !== 'penalty' && s.type !== 'drop');
  const putts = shots.filter(s => s.type === 'putt');
  let cam = start || views.final;   // from wherever the view is (the overview, normally)
  flying.forEach((s, k) => {
    const len = s.a.distanceTo(s.b), sd = new THREE.Vector3(s.b.x - s.a.x, 0, s.b.z - s.a.z).normalize();
    // Slightly from the side (2026-12-13: "can the flyby also be slightly from an angle?"):
    // about 20 degrees off the shot's line, on the same side as the overview (H.side), and a
    // little lower, so each flight is seen partly side-on and its arc reads.
    const theta = Math.atan2(-sd.x, -sd.z) + (H.side ?? -1) * .35;
    // Address: from behind and to the side of the ball, the strike low in the frame and the landing in view.
    const address = fitView([s.a, s.b, s.a.clone().addScaledVector(sd, -12)], theta, 1.06, { margin: .7, target: s.a.clone().lerp(s.b, .42), min: 70 });
    // In the air: a little closer, following the ball toward where it lands.
    const air = { target: s.a.clone().lerp(s.b, .7), r: address.r * .8, theta, phi: 1.04 };
    const land = { target: s.b.clone(), r: Math.max(60, address.r * .62), theta: theta + (H.side ?? -1) * .04, phi: 1.0 };
    segs.push({ from: cam, to: address, dur: k ? 1.1 : 1.6, shot: s.i, kind: 'aim' });
    // The flight, then straight into the bounces and roll with no pause at touchdown
    // (2026-12-13: "it freezes for a second before rolling out"). The roll starts at the flight's
    // landing speed (scene.js bounceRoll) and plays at the flight's speed-up, so the ball's speed on
    // screen carries through touchdown (only the first bounce's grip changes it), and it eases into
    // rest by its own rolling friction. The camera follows through the roll; the hold comes at rest.
    const fly = 1.6 + Math.min(1, len / 260) * 1.1, R = H.rollInfo?.[s.i];
    segs.push({ from: address, to: air, dur: fly, shot: s.i, kind: 'shot' });
    if (R && R.flightT > 0 && R.T > 0) {
      const play = Math.max(.05, fly * R.T / R.flightT);   // the flight's own speed-up (the roll starts at its landing speed); capped on screen below
      segs.push({ from: air, to: land, dur: play, shot: s.i, kind: 'roll' });
      segs.push({ from: land, to: land, dur: .55, shot: s.i, kind: 'hold', rested: true });   // a beat to see where it finished
    } else segs.push({ from: air, to: land, dur: .8, shot: s.i, kind: 'hold' });   // no roll (holed, water, OB, lost, or a bounce in place)
    cam = land;
  });
  if (putts.length) {
    const theta = cam.theta, pts = [...putts.flatMap(p => [p.a, p.b]), H.pin];
    const green = fitView(pts, theta, .92, { margin: .5, min: 45 });
    segs.push({ from: cam, to: green, dur: .9, shot: putts[0].i, kind: 'aim' });
    segs.push({ from: green, to: green, dur: .8 + .7 * putts.length, putts: putts.map(p => p.i), kind: 'putts' });
    cam = green;
  }
  segs.push({ from: cam, to: views.final, dur: 2.4, kind: 'outro' });   // pull back to the whole hole
  // Longer ease in and out at the ends (2026-12-13: smoother, less abrupt).
  segs[0].dur *= 1.35; segs[segs.length - 1].dur *= 1.3;
  // About 11-19 s in all, with no roll longer than ROLL_CAP_S on screen (the fit and the cap
  // settle together in a few rounds; a capped roll keeps its true-speed length as D0).
  const fit = cap => { const total = segs.reduce((a, s) => a + (s.kind === 'roll' ? Math.min(s.dur, cap) : s.dur), 0); return Math.min(1, 19 / total) * Math.max(1, 11 / total); };
  let k = fit(Infinity); for (let n = 0; n < 4; n++) k = fit(ROLL_CAP_S / k);
  for (const s of segs) { s.dur *= k; if (s.kind === 'roll' && s.dur > ROLL_CAP_S) { s.D0 = s.dur; s.dur = ROLL_CAP_S; } }
  // One continuous camera path through every segment's end pose ("continuous spline
  // paths ... no velocity discontinuities", position and orientation eased together): a
  // time-knotted Hermite spline over target, log distance (zoom changes feel even), theta
  // (unwrapped) and phi. Velocity is zero only at the very start and end.
  const keys = [{ t: 0, ...flat(segs[0].from) }];
  let acc = 0;
  for (const sg of segs) { acc += sg.dur; keys.push({ t: acc, ...flat(sg.to) }); }
  for (let i = 1; i < keys.length; i++) { let d = keys[i].th - keys[i - 1].th; d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; keys[i].th = keys[i - 1].th + d; }
  // drop keys that land on the same time (zero-length segments)
  const K = keys.filter((q, i) => i === 0 || q.t - keys[i - 1].t > 1e-4);
  return Object.assign(segs, { duration: acc, keys: K });
}
const CH = ['x', 'y', 'z', 'lr', 'th', 'ph'];
const flat = v => ({ x: v.target.x, y: v.target.y, z: v.target.z, lr: Math.log(v.r), th: v.theta, ph: v.phi });
// The camera pose at time t on the spline. Tangents: centred differences over the knot times
// (zero at the ends), limited so a hold doesn't overshoot (monotone in each channel).
export function poseAt(segs, t) {
  const K = segs.keys, n = K.length;
  if (t <= K[0].t) return unflat(K[0]);
  if (t >= K[n - 1].t) return unflat(K[n - 1]);
  let i = 0; while (i < n - 2 && K[i + 1].t < t) i++;
  const A = K[i], B = K[i + 1], h = B.t - A.t, u = (t - A.t) / h;
  const tan = (j, c) => {
    if (j === 0 || j === n - 1) return 0;
    const P = K[j - 1], Q = K[j], R = K[j + 1], d1 = (Q[c] - P[c]) / (Q.t - P.t), d2 = (R[c] - Q[c]) / (R.t - Q.t);
    if (d1 * d2 <= 0) return 0;                       // a turning point: rest there, no overshoot
    return 2 / (1 / d1 + 1 / d2);                     // harmonic mean (Fritsch-Carlson), smooth and monotone
  };
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1, h10 = u ** 3 - 2 * u ** 2 + u, h01 = -2 * u ** 3 + 3 * u ** 2, h11 = u ** 3 - u ** 2;
  const o = {};
  for (const c of CH) o[c] = h00 * A[c] + h10 * h * tan(i, c) + h01 * B[c] + h11 * h * tan(i + 1, c);
  return unflat(o);
}
const unflat = o => ({ target: new THREE.Vector3(o.x, o.y, o.z), r: Math.exp(o.lr), theta: o.th, phi: o.ph });

// The camera at time t, which shots' callouts are showing, and where the ball is
// ({ i, p }: stroke i at progress p, or null). Reveals strokes as a side effect.
export function at(H, segs, t) {
  let acc = 0;
  for (const [seg, s] of segs.entries()) {
    if (t <= acc + s.dur || s === segs[segs.length - 1]) {
      const p = Math.max(0, Math.min(1, (t - acc) / s.dur)), e = ease(p);
      let ball = null, shown;
      if (s.kind === 'aim') { H.reveal(s.shot, 0); ball = { i: s.shot, p: 0 }; shown = s.shot - 1; }
      else if (s.kind === 'shot') { const q = Math.min(1, p); H.reveal(s.shot, q); ball = { i: s.shot, p: q }; shown = s.shot - (p < .98 ? 1 : 0); }   // touchdown exactly at the segment's end
      else if (s.kind === 'roll') { H.reveal(s.shot, 1); ball = { i: s.shot, p: 1, settle: rollWarp(p, s.D0, s.dur) }; shown = s.shot; }   // the roll's samples are equal in time; a capped roll eases into its speed-up
      else if (s.kind === 'hold') { H.reveal(s.shot, 1); ball = { i: s.shot, p: 1, settle: s.rested ? 1 : Math.min(1, p * s.dur / .5) }; shown = s.shot; }   // at rest (or a little bounce in place)
      else if (s.kind === 'putts') {
        const n = s.putts.length, k = Math.min(n - 1, Math.floor(p * n)), q = Math.min(1, (p * n - k) * 1.15);
        H.reveal(s.putts[k], q); ball = { i: s.putts[k], p: q }; shown = k === n - 1 && q >= 1 ? s.putts[k] : s.putts[k] - 1;
      } else { H.reveal(1e9, 1); shown = 1e9; }   // outro: everything drawn, the ball holed
      return { cam: segs.keys ? poseAt(segs, Math.min(t, segs.duration)) : mix(s.from, s.to, s.kind === 'putts' ? 0 : e), shown, ball, seg };
    }
    acc += s.dur;
  }
}
