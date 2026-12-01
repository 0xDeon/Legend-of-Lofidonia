import * as THREE from 'three';

const MOON_DIST = 900;
const STAR_DIST = 1000;

/**
 * Night sky drawn around the camera: a full moon with maria and a soft halo, sitting where the
 * moonlight comes from, and a field of stars that twinkle and fade in at dusk.
 */
export function createNightSky() {
  const group = new THREE.Group();

  const moonMat = new THREE.ShaderMaterial({
    uniforms: { uNight: { value: 0 } },
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `
uniform float uNight;
varying vec2 vUv;
float mHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float mNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mHash(i), mHash(i + vec2(1.0, 0.0)), f.x), mix(mHash(i + vec2(0.0, 1.0)), mHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  // disc occupies the inner quarter of the quad; the rest is halo
  float disc = smoothstep(0.26, 0.25, r);
  vec2 q = p / 0.25;
  float maria = mNoise(q * 2.2 + 3.0) * 0.6 + mNoise(q * 5.0) * 0.4;
  float craters = smoothstep(0.72, 0.8, mNoise(q * 9.0 + 11.0));
  float limb = sqrt(max(0.0, 1.0 - dot(q, q)));
  vec3 surface = vec3(0.93, 0.94, 0.9) * (0.72 + 0.28 * limb) * mix(1.0, 0.72, smoothstep(0.5, 0.75, maria)) * (1.0 - craters * 0.15);
  float halo = exp(-r * 5.5) * 0.55 + exp(-r * 18.0) * 0.5;
  vec3 col = surface * disc * 1.6 + vec3(0.6, 0.7, 1.0) * halo * (1.0 - disc);
  float a = max(disc, halo) * uNight;
  gl_FragColor = vec4(col * uNight, a);
}`,
  });
  const moon = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), moonMat);
  moon.renderOrder = -1;
  moon.frustumCulled = false;
  group.add(moon);

  const N = 2200;
  const pos = new Float32Array(N * 3);
  const seed = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    // upper hemisphere, denser toward a band like the milky way
    const u = Math.random();
    const y = Math.pow(u, 0.8) * 0.98 + 0.02;
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(1 - y * y);
    pos.set([Math.cos(a) * r * STAR_DIST, y * STAR_DIST, Math.sin(a) * r * STAR_DIST], i * 3);
    seed[i] = Math.random();
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  starGeo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const starMat = new THREE.ShaderMaterial({
    uniforms: { uNight: { value: 0 }, uTime: { value: 0 } },
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    vertexShader: `
attribute float seed;
uniform float uTime;
varying float vB;
void main() {
  vB = (0.35 + pow(seed, 6.0) * 1.6) * (0.75 + 0.25 * sin(uTime * (1.5 + seed * 3.0) + seed * 60.0));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = 1.2 + pow(seed, 8.0) * 2.5;
}`,
    fragmentShader: `
uniform float uNight;
varying float vB;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = smoothstep(0.5, 0.0, d) * vB * uNight;
  if (a < 0.01) discard;
  gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * a, a);
}`,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  stars.renderOrder = -2;
  group.add(stars);

  // rain clouds: a grey deck rolling over the whole sky, lit from inside by lightning
  const cloudMat = new THREE.ShaderMaterial({
    uniforms: { uCover: { value: 0 }, uTime: { value: 0 }, uLight: { value: new THREE.Color(1, 1, 1) }, uFlash: { value: 0 }, uWind: { value: new THREE.Vector2(1, 0.3) }, uFog: { value: new THREE.Color() } },
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.BackSide,
    vertexShader: `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,
    fragmentShader: `
uniform float uCover, uTime, uFlash;
uniform vec3 uLight, uFog;
uniform vec2 uWind;
varying vec3 vDir;
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), f.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float cFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += cNoise(p) * a;
    p = p * 2.07 + 3.1;
    a *= 0.5;
  }
  return s;
}
void main() {
  // project onto a flat cloud ceiling so clouds shrink toward the horizon
  float up = max(vDir.y, 0.02);
  vec2 p = vDir.xz / up * 1.6 + uWind * uTime * 0.012;
  float n = cFbm(p);
  float billow = cFbm(p * 2.3 - uWind * uTime * 0.01);
  float thick = smoothstep(0.38, 0.72, n * 0.75 + billow * 0.25);
  // heavy dark bellies with paler, brighter gaps between them
  vec3 base = mix(vec3(0.78, 0.8, 0.84), vec3(0.4, 0.42, 0.47), thick) * uLight;
  base *= 0.9 + 0.2 * cNoise(p * 7.0);
  base += vec3(0.75, 0.8, 1.0) * uFlash * (0.5 + thick * 0.9);
  // far away the deck melts into the rain haze, so there is no hard edge against the hills
  base = mix(uFog, base, smoothstep(0.02, 0.5, vDir.y));
  float a = uCover * mix(0.85, 1.0, thick) * smoothstep(-0.08, 0.04, vDir.y);
  gl_FragColor = vec4(base, a);
}`,
  });
  const clouds = new THREE.Mesh(new THREE.SphereGeometry(950, 32, 16), cloudMat);
  clouds.renderOrder = -1;
  clouds.frustumCulled = false;
  clouds.visible = false;

  return {
    clouds,
    group,
    /** Rain cover 0..1, the light reaching the cloud tops, lightning flash 0..1. */
    updateClouds(t: number, camera: THREE.Camera, cover: number, light: THREE.Color, flash: number, wind: THREE.Vector2, fog: THREE.Color) {
      clouds.visible = cover > 0.01;
      if (!clouds.visible) return;
      clouds.position.copy(camera.position);
      const u = cloudMat.uniforms;
      u.uCover.value = cover;
      u.uTime.value = t;
      u.uLight.value.copy(light);
      u.uFlash.value = flash;
      u.uWind.value.copy(wind);
      u.uFog.value.copy(fog);
    },
    /** moonDir: unit vector toward the moon. night 0..1. overcast hides the sky. */
    update(t: number, camera: THREE.Camera, moonDir: THREE.Vector3, night: number, overcast: number) {
      const show = THREE.MathUtils.smoothstep(night, 0.35, 0.85) * (1 - overcast);
      group.visible = show > 0.01;
      if (!group.visible) return;
      group.position.copy(camera.position);
      moon.position.copy(moonDir).multiplyScalar(MOON_DIST);
      moon.lookAt(camera.position);
      moonMat.uniforms.uNight.value = show;
      starMat.uniforms.uNight.value = show;
      starMat.uniforms.uTime.value = t;
    },
  };
}
