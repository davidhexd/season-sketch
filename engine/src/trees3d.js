// Trees as painted 3D volumes (2026-12-13: "they look flat on the course instead of 3D";
// likes a faint gouache). Several options for him to choose from, all with a faint gouache
// palette, painterly banded light (lit, half, shade), paper tooth and a soft, uneven edge:
//   volumes  one continuous canopy surface over each group of trees (a heightfield of domes)
//   spheres  a lumpy crown per tree, overlapping into groups
//   shells   three stacked translucent canopy layers, like layered washes
//   outlined volumes with a loose graphite contour
//   clumps   many small foliage clumps per tree, each a shaded disc facing the camera
// Input: D.canopy = [[u, v, r, h, arch]...], arch an index into ARCH.
import * as THREE from 'three';

export const ARCH = ['windswept', 'pine-clump', 'eucalypt', 'oak-dome', 'columnar', 'palm'];
const HUE = {   // faint gouache: soft, light, low chroma
  light: ['#7fa898', '#86a874', '#a4b396', '#a8b27a', '#7fa37a', '#a3b27c'],
  dark: ['#6f8f82', '#72895f', '#8a967f', '#8b9264', '#6b8466', '#899269'],
};
const SHAPE = [[1.1, .55], [1, .8], [.85, .9], [1.15, .6], [.55, 1.4], [.7, .5]];   // [width, height] factors per archetype

const NOISE = `
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
// Gouache light: three soft value bands with a wobbly terminator, paper tooth, mixed toward paper.
const GOUACHE = `
  vec3 gouache(vec3 base, vec3 N, vec3 W, vec2 frag, vec3 light, vec3 paper, float faint, float dark) {
    float wob = (noise(W.xz * .35) - .5) * .35 + (noise(W.xz * 1.7) - .5) * .12;
    float l = dot(normalize(N), light) + wob;
    float band = mix(mix(.56, .8, smoothstep(-.25, -.05, l)), 1.07, smoothstep(.25, .45, l));
    vec3 c = base * band;
    c = mix(c, c * vec3(.86, .9, 1.02), (1. - band) * .6);        // cool shade
    float tooth = noise(frag * 1.1) * .5 + noise(frag * 2.9) * .3 + noise(frag * .23) * .2;
    c *= .94 + .09 * tooth;
    return mix(paper, c, faint);
  }
  // pigment pools where the surface turns away from the eye: a darker, soft silhouette edge
  // (much lighter on the night card, where dark rims read as heavy outlines)
  vec3 pool(vec3 c, vec3 N, vec3 W, float dark) { float f = 1. - abs(dot(normalize(N), normalize(cameraPosition - W))); return c * mix(1., dark > .5 ? .94 : .82, pow(f, 2.5)); }
  // trees between the camera and what it looks at (the ball, the green) fade out of the way
  float clearView(vec3 W, vec3 focus) {
    vec3 a = cameraPosition, ab = focus - a; float t = clamp(dot(W - a, ab) / dot(ab, ab), 0., 1.);
    float d = length(W - a - ab * t);
    return mix(1., mix(.12, 1., smoothstep(7., 18., d)), smoothstep(.04, .12, t) * (1. - smoothstep(.9, .98, t)));
  }`;

function material({ paper, light, faint, dark, instanced = false, alpha = 1, edge = false, shared }) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: alpha >= 1,
    uniforms: { paper: { value: new THREE.Color(paper) }, light: { value: light }, faint: { value: faint }, darkMode: { value: dark ? 1 : 0 }, alpha: { value: alpha }, ...shared },
    vertexShader: `attribute vec3 color; attribute float edge; varying vec3 vN; varying vec3 vW; varying vec3 vC; varying float vE;
      ${instanced ? 'attribute vec3 iColor; attribute float iFade;' : ''} varying float vF;
      void main() {
        vec4 w = modelMatrix * ${instanced ? 'instanceMatrix *' : ''} vec4(position, 1.);
        vN = normalize(mat3(modelMatrix) * ${instanced ? 'mat3(instanceMatrix) *' : ''} normal); vW = w.xyz;
        vC = ${instanced ? 'iColor' : 'color'}; vE = ${instanced ? '1.' : 'edge'}; vF = ${instanced ? 'iFade' : '1.'};
        gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 paper, light, focus; uniform float faint, darkMode, alpha, dpr; varying vec3 vN; varying vec3 vW; varying vec3 vC; varying float vE; varying float vF; ${NOISE} ${GOUACHE}
      void main() {
        vec2 frag = gl_FragCoord.xy / dpr;
        vec3 c = pool(gouache(vC, vN, vW, frag, light, paper, faint, darkMode), vN, vW, darkMode);
        float e = vE + (noise(vW.xz * .4) - .5) * .5;      // a soft, uneven edge where the wash runs out
        if (e < .08) discard;
        float a = alpha * smoothstep(.08, .45, e) * clearView(vW, focus) * vF;
        if (a < .02) discard;
        gl_FragColor = vec4(c, a); }`,
  });
}

// A canopy heightfield over the hole: domes per tree, merged where they meet.
function heightfield(D, toV, ground, cell = 2, scale = 1) {
  const T = D.canopy, W = D.widthM, H = D.heightM, nx = Math.ceil(W / cell) + 1, nz = Math.ceil(H / cell) + 1;
  const top = new Float32Array(nx * nz), cov = new Float32Array(nx * nz), col = new Float32Array(nx * nz * 3), wsum = new Float32Array(nx * nz);
  for (const [u, v, r, h, a] of T) {
    const [wf, hf] = SHAPE[a] || SHAPE[3], R = r * 1.1 * wf, crown = Math.min(14, h * .55 * hf) * scale, base = Math.max(1.5, h * .35);
    const cx = u * W, cz = v * H, c = new THREE.Color((D.hue || HUE.light)[a] || HUE.light[3]);
    for (let z = Math.max(0, Math.floor((cz - R) / cell)); z <= Math.min(nz - 1, Math.ceil((cz + R) / cell)); z++)
      for (let x = Math.max(0, Math.floor((cx - R) / cell)); x <= Math.min(nx - 1, Math.ceil((cx + R) / cell)); x++) {
        const d = Math.hypot(x * cell - cx, z * cell - cz) / R; if (d >= 1) continue;
        const i = z * nx + x, y = (base + crown * Math.sqrt(1 - d * d)) * scale, w = 1 - d;
        if (y > top[i]) top[i] = y;
        cov[i] = Math.max(cov[i], 1 - d * d);
        col[i * 3] += c.r * w; col[i * 3 + 1] += c.g * w; col[i * 3 + 2] += c.b * w; wsum[i] += w;
      }
  }
  const pos = [], colors = [], edges = [], idx = [], map = new Int32Array(nx * nz).fill(-1);
  for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) {
    const i = z * nx + x; if (cov[i] <= 0 && !neighbour(i)) continue;
    const u = x * cell / W, v = z * cell / H, g = toV([u, v]);
    map[i] = pos.length / 3;
    pos.push(g.x, g.y + top[i], g.z);
    const ws = wsum[i] || 1; colors.push(col[i * 3] / ws || .7, col[i * 3 + 1] / ws || .75, col[i * 3 + 2] / ws || .65);
    edges.push(Math.min(1, cov[i] * 1.6));
  }
  function neighbour(i) { const x = i % nx, z = (i / nx) | 0; for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, zz = z + dz; if (xx >= 0 && zz >= 0 && xx < nx && zz < nz && cov[zz * nx + xx] > 0) return true; } return false; }
  for (let z = 0; z < nz - 1; z++) for (let x = 0; x < nx - 1; x++) {
    const a = map[z * nx + x], b = map[z * nx + x + 1], c = map[(z + 1) * nx + x], d = map[(z + 1) * nx + x + 1];
    if (a < 0 || b < 0 || c < 0 || d < 0) continue;
    if (edges[a] + edges[b] + edges[c] + edges[d] === 0) continue;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('edge', new THREE.Float32BufferAttribute(edges, 1));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}

export function addTrees(scene, D, { style, toV, ground, theme, shared, keep }) {
  if (!D.canopy?.length || style === 'none') return;
  const dark = theme === 'dark', paper = dark ? '#1b1c1a' : '#fbf8f0', light = new THREE.Vector3(...(D.sun || [-.55, .7, -.35])).normalize();   // the real sun when the course-renderer knows it
  D = { ...D, hue: HUE[theme] };
  const faint = dark ? .86 : .86;
  if (style === 'volumes' || style === 'outlined') {
    const geo = keep(heightfield(D, toV, ground));
    scene.add(new THREE.Mesh(geo, keep(material({ paper, light, faint, dark, shared }))));
    if (style === 'outlined') {   // a loose graphite contour: an inverted hull, slightly larger
      const hull = keep(geo.clone()), p = hull.attributes.position, n = hull.attributes.normal;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * .45, p.getY(i) + n.getY(i) * .45, p.getZ(i) + n.getZ(i) * .45);
      const m = keep(new THREE.MeshBasicMaterial({ color: dark ? '#d8d4cc' : '#4b4a47', side: THREE.BackSide, transparent: true, opacity: .55 }));
      scene.add(new THREE.Mesh(hull, m));
    }
  } else if (style === 'shells') {
    for (const [k, s] of [[0, .55], [1, .8], [2, 1]]) {
      const geo = keep(heightfield(D, toV, ground, 2, s));
      const m = keep(material({ paper, light, faint: faint * (.7 + k * .15), dark, alpha: k === 2 ? .85 : .5, shared }));
      const mesh = new THREE.Mesh(geo, m); mesh.renderOrder = k; scene.add(mesh);
    }
  } else if (style === 'spheres') {
    const g = keep(new THREE.IcosahedronGeometry(1, 3)), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {   // lumpy, like a crown, not a ball
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 1 + .13 * Math.sin(x * 5.1 + y * 3.3) + .09 * Math.sin(z * 6.7 - y * 4.2);
      p.setXYZ(i, x * k, y * k, z * k);
    }
    g.computeVertexNormals();
    const mat = keep(material({ paper, light, faint, dark, instanced: true, shared }));
    const mesh = new THREE.InstancedMesh(g, mat, D.canopy.length), colors = new Float32Array(D.canopy.length * 3), fades = new Float32Array(D.canopy.length).fill(1), m4 = new THREE.Matrix4();
    D.canopy.forEach(([u, v, r, h, a], i) => {
      const [wf, hf] = SHAPE[a] || SHAPE[3], b = toV([u, v]), cr = r * 1.05 * wf, ch = Math.min(12, h * .32 * hf) + 1;
      m4.compose(new THREE.Vector3(b.x, b.y + Math.max(1.5, h * .3) + ch * .8, b.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, u * 40 + v * 17, 0)), new THREE.Vector3(cr, ch, cr));
      mesh.setMatrixAt(i, m4);
      const c = new THREE.Color(HUE[theme][a] || HUE[theme][3]); colors.set([c.r, c.g, c.b], i * 3); fades[i] = D.canopy[i][5] ?? 1;   // fades with the painting (alpha)
    });
    g.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
    g.setAttribute('iFade', new THREE.InstancedBufferAttribute(fades, 1));
    scene.add(mesh);
  } else if (style === 'clumps' || style === 'strokes') {
    const strokes = style === 'strokes' ? 1 : 0;
    // Foliage clumps: camera-facing discs shaded as if they were small spheres (so the lit side
    // stays toward the sun as you orbit), soft ragged rims, layered into each crown.
    const C = [];
    D.canopy.forEach(([u, v, r, h, a], ti) => {
      const [wf, hf] = SHAPE[a] || SHAPE[3], b = toV([u, v]), n = Math.round(4 + r * 1.6), cr = r * wf, ch = Math.min(12, h * .32 * hf) + 1, y0 = b.y + Math.max(1.5, h * .3) + ch * .8;
      for (let k = 0; k < n; k++) {
        const s = Math.sin(ti * 12.9898 + k * 78.233) * 43758.5453, f = s - Math.floor(s), g2 = Math.sin(ti * 3.1 + k * 7.7) * .5 + .5, q = Math.sin(ti * 5.3 + k * 2.9) * .5 + .5;
        const ang = f * Math.PI * 2, d = Math.sqrt(g2) * cr * .75;
        C.push([b.x + Math.cos(ang) * d, y0 + (q - .45) * ch * 1.3, b.z + Math.sin(ang) * d, cr * (.42 + q * .2), a]);
      }
    });
    const geo = keep(new THREE.InstancedBufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const P = new Float32Array(C.length * 4), Cc = new Float32Array(C.length * 3);
    C.forEach(([x, y, z, s, a], i) => { P.set([x, y, z, s], i * 4); const c = new THREE.Color(HUE[theme][a] || HUE[theme][3]); Cc.set([c.r, c.g, c.b], i * 3); });
    geo.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 4)); geo.setAttribute('iC', new THREE.InstancedBufferAttribute(Cc, 3));
    geo.instanceCount = C.length;
    const mat = keep(new THREE.ShaderMaterial({
      transparent: true, depthWrite: true,
      uniforms: { paper: { value: new THREE.Color(paper) }, light: { value: light }, faint: { value: faint }, darkMode: { value: dark ? 1 : 0 }, ...shared },
      vertexShader: `attribute vec4 iP; attribute vec3 iC; varying vec2 vQ; varying vec3 vC; varying vec3 vW; varying vec3 vRight; varying vec3 vUp; varying vec3 vFwd;
        void main() { vec4 mv = viewMatrix * vec4(iP.xyz, 1.); mv.xy += position.xy * iP.w; vQ = position.xy; vC = iC; vW = iP.xyz;
          vRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); vUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]); vFwd = vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
          gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 paper, light, focus; uniform float faint, darkMode, dpr; varying vec2 vQ; varying vec3 vC; varying vec3 vW; varying vec3 vRight; varying vec3 vUp; varying vec3 vFwd; ${NOISE} ${GOUACHE}
        void main() {
          float ang = atan(vQ.y, vQ.x), rr = length(vQ) * (1. + (noise(vec2(ang * 2.2, vW.x * .3)) - .5) * (.35 + ${strokes}. * .35));
          if (rr > 1.) discard;
          vec3 N = normalize(vRight * vQ.x + vUp * vQ.y + vFwd * sqrt(max(0., 1. - dot(vQ, vQ))));
          vec3 c = gouache(vC, N, vW + vec3(vQ, 0.) * 2., gl_FragCoord.xy / dpr, light, paper, faint, darkMode);
          float a = smoothstep(1., .82, rr);
          if (${strokes} > 0) {   // brush strokes: streaks running around the clump, ragged where they end
            vec2 dir = normalize(vec2(-vQ.y, vQ.x) + .001), q = vec2(dot(vQ, dir), dot(vQ, vec2(-dir.y, dir.x)));
            float st = noise(vec2(q.x * 3. + vW.x, q.y * 14. + vW.z));
            c *= .9 + .18 * st;
            a *= smoothstep(.15, .45, st + (1. - rr) * .6);
          }
          gl_FragColor = vec4(c, a * clearView(vW, focus)); }`,
    }));
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; scene.add(mesh);
  }
}
