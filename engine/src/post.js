// A painterly pass over the whole 3D scene (trees and ground together), as a screen-space
// post-process. Two looks, both rendered only on demand like the scene:
//   watercolor  wet edges where colour or depth changes, soft bleed across them, a hand-tremor
//               wobble, pigment granulation and paper grain
//   kuwahara    a 4-sector Kuwahara filter at half resolution: flat, brushy gouache patches,
//               then paper grain at full resolution
import * as THREE from 'three';

const NOISE = `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }`;

const WATERCOLOR = `
  uniform sampler2D tColor, tDepth; uniform vec2 res; uniform float dpr, near, far, dark; uniform vec3 paper; varying vec2 vUv; ${NOISE}
  float depthAt(vec2 uv) { float z = texture2D(tDepth, uv).x * 2. - 1.; return (2. * near * far) / (far + near - z * (far - near)); }
  float lum(vec3 c) { return dot(c, vec3(.3, .59, .11)); }
  void main() {
    vec2 px = 1. / res, fc = gl_FragCoord.xy / dpr;
    // hand tremor: a slow, small wobble of where the paint lands
    vec2 uv = vUv + (vec2(noise(fc * .045), noise(fc * .045 + 31.)) - .5) * px * 4. * dpr;
    vec4 base = texture2D(tColor, uv);
    // wet edges: Sobel on colour and on depth
    float e = 0., ed = 0., d0 = depthAt(uv), amin = base.a;
    vec3 blur = vec3(0.); float wsum = 0.;
    for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
      vec2 o = vec2(float(x), float(y)) * px * 1.6 * dpr;
      vec4 s = texture2D(tColor, uv + o);
      amin = min(amin, s.a);
      e += abs(lum(mix(paper, s.rgb, s.a)) - lum(mix(paper, base.rgb, base.a)));   // the empty background is paper, not black ed += abs(depthAt(uv + o) - d0) / max(d0, 1.);
      blur += s.rgb * s.a; wsum += s.a;
    }
    blur /= max(wsum, .001);
    // only where both sides are painted: no rim against the empty background
    float edge = clamp(e * .5 + ed * 1.6, 0., 1.) * (.55 + .45 * noise(fc * .25)) * smoothstep(.6, .95, amin);
    vec3 c = mix(base.rgb, blur, .35 + edge * .4);                // colour bleeds, more across edges
    c *= 1. - edge * (dark > .5 ? .18 : .32);                     // and pigment collects in them
    // uneven pigment: slow blotches and a few lifted, paler spots
    float blot = noise(fc * .018) * .6 + noise(fc * .05) * .4;
    c = mix(c, c * (.86 + .26 * blot), .7);
    c = mix(c, paper, smoothstep(.78, .95, noise(fc * .07 + 9.)) * .25);
    float pig = clamp(length(c - paper) * 1.8, 0., 1.);
    float gran = noise(fc * 1.4) * .6 + noise(fc * 4.1) * .4;
    c *= mix(1., .9 + .16 * gran, pig * .6);                      // granulation, only where there's paint
    float paperGrain = noise(fc * .55) * .5 + noise(fc * 1.9) * .3 + noise(vec2(fc.x * .08, fc.y * 2.2)) * .2;
    c *= .965 + .05 * paperGrain;
    gl_FragColor = vec4(c, base.a);
  }`;

const KUWAHARA = `
  uniform sampler2D tColor; uniform vec2 res; uniform vec3 paper; uniform float hardPick; varying vec2 vUv;
  // The target holds colour already multiplied by its alpha (normal blending over a clear,
  // transparent background), so it goes over the paper as is. Mixing it toward paper by alpha
  // again darkened every soft edge into a grey band (2026-12-14: "not grey").
  vec3 over(vec4 t) { return paper * (1. - t.a) + t.rgb; }
  void main() {
    vec2 px = 1. / res; vec3 m[4]; vec3 s[4];
    for (int k = 0; k < 4; k++) { m[k] = vec3(0.); s[k] = vec3(0.); }
    const int R = 3;
    for (int j = -R; j <= R; j++) for (int i = -R; i <= R; i++) {
      vec4 t4 = texture2D(tColor, vUv + vec2(float(i), float(j)) * px); vec3 c = over(t4), c2 = c * c;
      if (i <= 0 && j <= 0) { m[0] += c; s[0] += c2; }
      if (i >= 0 && j <= 0) { m[1] += c; s[1] += c2; }
      if (i <= 0 && j >= 0) { m[2] += c; s[2] += c2; }
      if (i >= 0 && j >= 0) { m[3] += c; s[3] += c2; }
    }
    // Soft sector weights (a generalised Kuwahara): each sector's mean weighted by how flat it is.
    // The classic hard pick of the flattest sector flips across smooth gradients and leaves
    // terraced, blocky steps (2026-12-13: "why's the banding back"); weighting keeps the
    // flat gouache patches and lets them meet softly.
    float n = float((R + 1) * (R + 1)), wsum = 0.; vec3 outc = vec3(0.);
    float best = 1e9; vec3 pick = vec3(0.);
    for (int k = 0; k < 4; k++) { vec3 mu = m[k] / n, v = abs(s[k] / n - mu * mu); float sg = v.r + v.g + v.b, w = 1. / pow(sg * 400. + 1e-3, 2.); outc += mu * w; wsum += w; if (sg < best) { best = sg; pick = mu; } }
    outc = hardPick > .5 ? pick : outc / wsum;   // hardPick: the old filter, kept only for the terrace diagnostic (lib/terrace.mjs, src/terrace-check.js)
    vec4 o4 = texture2D(tColor, vUv);
    gl_FragColor = vec4(mix(outc, over(o4), .22), o4.a);   // keep a little of the edges (bunkers, greens, hillshade)
  }`;

const PAPER = `
  uniform sampler2D tColor; uniform float dpr, dark; uniform vec3 paper; varying vec2 vUv; ${NOISE}
  void main() { vec2 fc = gl_FragCoord.xy / dpr; vec4 c = texture2D(tColor, vUv);
    float g = noise(fc * .55) * .5 + noise(fc * 1.9) * .3 + noise(vec2(fc.x * .08, fc.y * 2.2)) * .2;
    float pig = clamp(length(c.rgb - paper) * 1.8, 0., 1.);
    vec3 o = c.rgb * (.965 + .05 * g) * mix(1., .93 + .12 * noise(fc * 1.3), pig * .5);
    // brighter and more saturated (the holes looked grey and muddy)
    float l = dot(o, vec3(.3, .59, .11));
    vec3 lift = mix(vec3(l), o, 1.5) * (dark > .5 ? 1.08 : 1.05);
    o = mix(o, lift, pig);   // only the paint: bare paper stays the card's colour (no lighter rectangle)
    o += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) / 255.;   // dither: no 8-bit steps on smooth washes
    gl_FragColor = vec4(clamp(o, 0., 1.), c.a); }`;

export class Painterly {
  constructor(renderer, mode, theme) {
    this.r = renderer; this.mode = mode;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
    this.qs = new THREE.Scene(); this.qs.add(this.quad); this.qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const paper = new THREE.Color(theme === 'dark' ? '#1b1c1a' : '#fbf8f0');
    this.common = { paper: { value: paper }, dpr: { value: 2 }, dark: { value: theme === 'dark' ? 1 : 0 } };
    this.mats = {
      watercolor: new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: WATERCOLOR, transparent: true, uniforms: { tColor: { value: null }, tDepth: { value: null }, res: { value: new THREE.Vector2() }, near: { value: 1 }, far: { value: 4000 }, ...this.common } }),
      kuwahara: new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: KUWAHARA, transparent: true, uniforms: { tColor: { value: null }, res: { value: new THREE.Vector2() }, paper: this.common.paper, hardPick: { value: 0 } } }),
      paper: new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: PAPER, transparent: true, uniforms: { tColor: { value: null }, ...this.common } }),
    };
  }
  target(w, h, depth) {
    const key = `${w}x${h}${depth ? 'd' : ''}`;
    if (this[key]) return this[key];
    const t = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType });
    if (depth) { t.depthTexture = new THREE.DepthTexture(w, h); t.depthTexture.type = THREE.UnsignedIntType; }
    return (this[key] = t);
  }
  pass(mat, out) { this.quad.material = mat; this.r.setRenderTarget(out); this.r.clear(); this.r.render(this.qs, this.qcam); }
  // Layer 0 (ground, trees, buildings) goes through the filter; layer 1 (ball paths, flag,
  // drop marks) is drawn on top afterwards, crisp.
  render(scene, cam) {
    cam.layers.set(0);
    this.renderFiltered(scene, cam);
    const ac = this.r.autoClear; this.r.autoClear = false;
    cam.layers.set(1); this.r.render(scene, cam);
    this.r.autoClear = ac; cam.layers.enableAll();
  }
  renderFiltered(scene, cam) {
    // Everything over the card's own colour, opaque (review S2: a transparent black background
    // made fading ground blend toward black, the grey halo). The course-renderer clears to the same paper.
    this.r.setClearColor(this.common.paper.value, 1);
    const size = this.r.getDrawingBufferSize(new THREE.Vector2()), W = size.x, H = size.y, dpr = this.r.getPixelRatio();
    this.common.dpr.value = dpr;
    if (this.mode === 'kuwahara') {
      const half = this.target(Math.ceil(W / 2), Math.ceil(H / 2), false), k = this.target(Math.ceil(W / 2) + 1, Math.ceil(H / 2) + 1, false);
      this.r.setRenderTarget(half); this.r.clear(); this.r.render(scene, cam);
      const km = this.mats.kuwahara; km.uniforms.tColor.value = half.texture; km.uniforms.res.value.set(half.width, half.height);
      this.pass(km, k);
      const pm = this.mats.paper; pm.uniforms.tColor.value = k.texture;
      this.pass(pm, null);
    } else {
      const t = this.target(W, H, true);
      this.r.setRenderTarget(t); this.r.clear(); this.r.render(scene, cam);
      const wm = this.mats.watercolor; wm.uniforms.tColor.value = t.texture; wm.uniforms.tDepth.value = t.depthTexture;
      wm.uniforms.res.value.set(W, H); wm.uniforms.near.value = cam.near; wm.uniforms.far.value = cam.far;
      this.pass(wm, null);
    }
    this.r.setRenderTarget(null);
  }
  dispose() { for (const k of Object.keys(this)) if (this[k]?.isWebGLRenderTarget) this[k].dispose(); for (const m of Object.values(this.mats)) m.dispose(); this.quad.geometry.dispose(); }
}
