import * as THREE from 'three';
import { rng } from './noise';

const MAX = 14000;
const BOX = new THREE.Vector3(46, 26, 46);

/**
 * Rain and snow as one GPU particle field around the camera. Every drop's position is a fixed seed
 * wrapped inside a box that follows the camera, so nothing is updated on the CPU. `weight` morphs
 * drops between heavy streaks (rain, 1) and light drifting flakes (snow, 0).
 */
export function createPrecipitation() {
  const quad = new THREE.PlaneGeometry(1, 1);
  quad.translate(0, -0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const seeds = new Float32Array(MAX * 4);
  const r = rng(77);
  for (let i = 0; i < MAX; i++) seeds.set([r(), r(), r(), r()], i * 4);
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = 0;

  const uniforms = {
    uTime: { value: 0 },
    uCam: { value: new THREE.Vector3() },
    uBox: { value: BOX },
    uWeight: { value: 1 },
    uWind: { value: new THREE.Vector2(0.8, 0.3) },
    uColor: { value: new THREE.Color('#c7d4e2') },
    uLight: { value: 1 },
    uSand: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 seed;
      uniform float uTime, uWeight, uSand;
      uniform vec3 uCam, uBox;
      uniform vec2 uWind;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        // sand: dust driven almost flat along the ground by the gale, swirling
        float speed = mix(mix(1.1, 16.0, uWeight) * (0.8 + seed.w * 0.4), 0.6 + seed.w, uSand);
        vec3 drift = vec3(uWind.x, 0.0, uWind.y) * mix(mix(2.2, 1.4, uWeight), 9.0 + seed.w * 6.0, uSand);
        float sway = (1.0 - uWeight) * 0.6 + uSand * 1.5;
        vec3 p = seed.xyz * uBox + drift * uTime - vec3(0.0, speed * uTime, 0.0);
        p.x += sin(uTime * 1.3 + seed.w * 40.0) * sway;
        p.z += cos(uTime * 1.1 + seed.w * 23.0) * sway;
        p = mod(p - uCam + uBox * 0.5, uBox) + uCam - uBox * 0.5;
        // camera-facing quads; rain stretches along its fall direction
        vec3 fall = normalize(vec3(drift.x, -speed, drift.z));
        vec3 toCam = normalize(cameraPosition - p);
        vec3 side = normalize(cross(fall, toCam));
        float d0 = length(p - cameraPosition);
        float len = mix(mix(0.11, 0.7 + seed.w * 0.4, uWeight), 0.5 + seed.w * 1.2, uSand);
        float wid = mix(mix(0.11, 0.03, uWeight), 0.05, uSand) * max(1.0, d0 * 0.08);
        vec3 up = mix(normalize(cross(toCam, side)), -fall, max(uWeight, uSand));
        vec3 world = p + side * (position.x * wid) + up * (position.y * len);
        vUv = uv;
        float d = length(p - uCam);
        vFade = smoothstep(uBox.x * 0.5, uBox.x * 0.3, d) * smoothstep(0.4, 1.5, length(p - cameraPosition));
        gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uWeight, uLight, uSand;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vFade;
      void main() {
        vec2 c = vUv - 0.5;
        float flake = smoothstep(0.5, 0.1, length(c));
        float streak = (1.0 - abs(c.x) * 1.6) * smoothstep(0.0, 0.4, vUv.y);
        float a = mix(flake, streak * 0.7, uWeight) * vFade * mix(1.0, 0.45, uSand);
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor * uLight, a);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;

  return {
    mesh,
    /** amount 0..1, weight 1 = rain, 0 = snow. */
    update(t: number, camPos: THREE.Vector3, amount: number, weight: number, wind: THREE.Vector2, light: number, sand = 0) {
      uniforms.uTime.value = t;
      uniforms.uCam.value.copy(camPos);
      uniforms.uWeight.value = weight;
      uniforms.uWind.value.copy(wind);
      uniforms.uLight.value = light;
      uniforms.uSand.value = sand > amount ? 1 : 0;
      uniforms.uColor.value.set(sand > amount ? '#d2aa6e' : weight > 0.5 ? '#b9c7d6' : '#f4f8ff');
      geo.instanceCount = Math.round(MAX * Math.min(1, Math.max(amount, sand)) * (sand > amount ? 0.9 : weight > 0.5 ? 1 : 0.55));
      mesh.visible = geo.instanceCount > 0;
    },
  };
}
