import * as THREE from 'three';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * The picture after the scene is drawn: the scene renders in HDR into a multisampled target, then
 * ambient occlusion from the depth buffer (no second scene pass), bloom on the bright parts, and one
 * finishing pass that tone maps, grades and vignettes.
 */

const AO_VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// Screen-space occlusion from depth alone: view position and normal are rebuilt from the depth
// buffer, then a spiral of samples within a world-space radius checks how much geometry rises above
// the surface's tangent plane.
const AO_FRAG = `
precision highp float;
uniform sampler2D tDepth;
uniform mat4 uProjInv;
uniform mat4 uProj;
uniform vec2 uTexel;
uniform float uRadius;
uniform float uFrame;
varying vec2 vUv;
vec3 viewPos(vec2 uv) {
  float d = texture2D(tDepth, uv).x;
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
float hash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
  vec3 p = viewPos(vUv);
  // normal from the nearer neighbour on each axis, so silhouettes don't smear
  vec3 px1 = viewPos(vUv + vec2(uTexel.x, 0.0)) - p;
  vec3 px0 = p - viewPos(vUv - vec2(uTexel.x, 0.0));
  vec3 py1 = viewPos(vUv + vec2(0.0, uTexel.y)) - p;
  vec3 py0 = p - viewPos(vUv - vec2(0.0, uTexel.y));
  vec3 dx = abs(px1.z) < abs(px0.z) ? px1 : px0;
  vec3 dy = abs(py1.z) < abs(py0.z) ? py1 : py0;
  vec3 n = normalize(cross(dx, dy));
  float dist = -p.z;
  float r = uRadius * (1.0 + dist * 0.02);
  // radius in screen space
  float rs = r * uProj[1][1] / max(dist, 0.1) * 0.5;
  if (rs < uTexel.y * 1.5) { gl_FragColor = vec4(1.0); return; }
  rs = min(rs, 0.12);
  float ang = hash(gl_FragCoord.xy + uFrame * 7.0) * 6.2831853;
  float occ = 0.0;
  const int N = 12;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + 0.5) / float(N);
    float a = ang + float(i) * 2.399963;
    vec2 off = vec2(cos(a), sin(a)) * rs * sqrt(t);
    vec3 q = viewPos(vUv + off) - p;
    float l = length(q);
    float up = dot(q, n) / max(l, 1e-4);
    // only nearby geometry, fading over the radius
    occ += max(up - 0.08, 0.0) * clamp(1.0 - l / r, 0.0, 1.0);
  }
  occ = pow(clamp(1.0 - occ / float(N) * 3.5, 0.0, 1.0), 1.6);
  // fade out with distance: far away the baked terrain light does this job
  occ = mix(clamp(occ, 0.0, 1.0), 1.0, smoothstep(60.0, 140.0, dist));
  gl_FragColor = vec4(occ, d, 0.0, 1.0);
}`;

const FINISH_FRAG = `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tAO;
uniform vec2 uAOTexel;
uniform float uExposure;
uniform float uAOStrength;
uniform vec3 uLift;
uniform vec3 uGain;
uniform float uContrast;
uniform float uSaturation;
uniform float uVignette;
uniform float uTime;
uniform float uDebug;
varying vec2 vUv;

// ACES filmic (the fit three.js uses), so the picture keeps the game's familiar contrast
vec3 rrtOdt(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
vec3 aces(vec3 c) {
  const mat3 inMat = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
  const mat3 outMat = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
  c = outMat * rrtOdt(inMat * (c / 0.6));
  return clamp(c, 0.0, 1.0);
}
vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

void main() {
  vec3 c = texture2D(tColor, vUv).rgb;
  // occlusion: a small depth-aware blur of the half-resolution result
  vec2 here = texture2D(tAO, vUv).xy;
  float ao = 0.0;
  float wsum = 0.0;
  for (int y = -1; y <= 1; y++)
    for (int x = -1; x <= 1; x++) {
      vec2 s = texture2D(tAO, vUv + vec2(float(x), float(y)) * uAOTexel).xy;
      float w = 1.0 / (1.0 + abs(s.y - here.y) * 4000.0);
      ao += s.x * w;
      wsum += w;
    }
  ao = ao / wsum;
  c *= mix(1.0, ao, uAOStrength);

  if (uDebug > 0.5) { gl_FragColor = vec4(vec3(ao), 1.0); return; }
  c = aces(c * uExposure);
  // grade in display-referred space: contrast about mid grey, lift the shadows, gain the highlights
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSaturation);
  c = (c - 0.18) * uContrast + 0.18;
  c = max(c, 0.0);
  c = c * uGain + uLift * (1.0 - c);
  vec2 v = vUv - 0.5;
  c *= 1.0 - uVignette * dot(v, v) * 1.6;
  c = toSRGB(clamp(c, 0.0, 1.0));
  // a touch of noise breaks up banding in the sky gradient
  c += (fract(sin(dot(gl_FragCoord.xy + uTime, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

export type Post = {
  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void;
  setSize(width: number, height: number, ratio: number): void;
  settings: { debug: number; exposure: number; ao: number; bloom: number; contrast: number; saturation: number; vignette: number };
};

export function createPost(renderer: THREE.WebGLRenderer): Post {
  const depth = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  const scene = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: depth });
  const aoTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.35, 0.55, 0.92);

  const aoMat = new THREE.ShaderMaterial({
    vertexShader: AO_VERT,
    fragmentShader: AO_FRAG,
    uniforms: {
      tDepth: { value: depth },
      uProjInv: { value: new THREE.Matrix4() },
      uProj: { value: new THREE.Matrix4() },
      uTexel: { value: new THREE.Vector2() },
      uRadius: { value: 1.6 },
      uFrame: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const finishMat = new THREE.ShaderMaterial({
    vertexShader: AO_VERT,
    fragmentShader: FINISH_FRAG,
    uniforms: {
      tColor: { value: scene.texture },
      tAO: { value: aoTarget.texture },
      uAOTexel: { value: new THREE.Vector2() },
      uExposure: { value: 1 },
      uAOStrength: { value: 0.85 },
      uLift: { value: new THREE.Vector3(0.012, 0.014, 0.022) },
      uGain: { value: new THREE.Vector3(1.03, 1.0, 0.95) },
      uContrast: { value: 1.08 },
      uSaturation: { value: 1.1 },
      uVignette: { value: 0.35 },
      uTime: { value: 0 },
      uDebug: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const aoQuad = new FullScreenQuad(aoMat);
  const finishQuad = new FullScreenQuad(finishMat);
  const settings = { debug: 0, exposure: 1.0, ao: 0.85, bloom: 0.35, contrast: 1.08, saturation: 1.1, vignette: 0.35 };
  let frame = 0;

  return {
    settings,
    setSize(w, h, ratio) {
      const W = Math.max(1, Math.floor(w * ratio));
      const H = Math.max(1, Math.floor(h * ratio));
      scene.setSize(W, H);
      const aw = Math.max(1, W >> 1);
      const ah = Math.max(1, H >> 1);
      aoTarget.setSize(aw, ah);
      aoMat.uniforms.uTexel.value.set(1 / aw, 1 / ah);
      finishMat.uniforms.uAOTexel.value.set(1 / aw, 1 / ah);
      bloom.setSize(W, H);
    },
    render(s, camera) {
      const tone = renderer.toneMapping;
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.setRenderTarget(scene);
      renderer.render(s, camera);

      const u = aoMat.uniforms;
      u.uProj.value.copy(camera.projectionMatrix);
      u.uProjInv.value.copy(camera.projectionMatrixInverse);
      u.uFrame.value = frame++ % 64;
      renderer.setRenderTarget(aoTarget);
      aoQuad.render(renderer);

      if (settings.bloom > 0) {
        bloom.strength = settings.bloom;
        bloom.render(renderer, scene, scene, 0, false);
      }

      const f = finishMat.uniforms;
      f.uExposure.value = settings.exposure;
      f.uAOStrength.value = settings.ao;
      f.uContrast.value = settings.contrast;
      f.uSaturation.value = settings.saturation;
      f.uVignette.value = settings.vignette;
      f.uTime.value = frame % 97;
      f.uDebug.value = settings.debug;
      renderer.setRenderTarget(null);
      finishQuad.render(renderer);
      renderer.toneMapping = tone;
    },
  };
}
