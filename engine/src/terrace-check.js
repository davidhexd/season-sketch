// A render-side banding diagnostic (lib/terrace.mjs; not wired into the course-renderer, since it doesn't yet
// separate the old filter reliably): a test wash (soft green blotches and grain, like the rough)
// rendered plain and through the same gouache pass as the stills, at the same resolution. Returns
// the terrace score. Used by test/render-entry.js ?terrace=1.
import * as THREE from 'three';
import { Painterly } from './post.js';
import { NOISE } from './ground.js';
import { terraceScore } from '../lib/terrace.mjs';

export function rampTerraces(theme, { w = 600, h = 462, ss = 3, hardPick = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(ss); renderer.setSize(w, h);
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2); cam.position.z = 1;
  const a = theme === 'dark' ? [.2, .3, .19] : [.62, .78, .52], b = theme === 'dark' ? [.3, .42, .26] : [.78, .88, .66];
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: { a: { value: new THREE.Vector3(...a) }, b: { value: new THREE.Vector3(...b) } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `uniform vec3 a, b; varying vec2 vUv; ${NOISE}
      void main() { vec2 p = gl_FragCoord.xy; float g = noise(p * .9) * .5 + noise(p * 2.3) * .3 + noise(p * .21) * .2;
        float blot = noise(p * .012) * .55 + noise(p * .029 + 7.) * .3 + noise(p * .06 + 3.) * .15;   // soft washes, 20-80 px
        gl_FragColor = vec4(mix(a, b, clamp(vUv.x * .5 + blot * .8 - .2, 0., 1.)) * (.95 + .1 * g), 1.); }`,
  })));
  const gl = renderer.getContext(), W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, read = () => { const px = new Uint8Array(W * H * 4); gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
  renderer.render(scene, cam); const input = read();
  const fx = new Painterly(renderer, 'kuwahara', theme);
  fx.mats.kuwahara.uniforms.hardPick.value = hardPick ? 1 : 0;
  fx.render(scene, cam); const output = read();
  fx.dispose(); renderer.dispose(); renderer.forceContextLoss();
  return terraceScore(output, input, W, H);
}
