import * as THREE from 'three/webgpu';
import {
  Discard, Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, cross, float, length, max, mix, mod, normalize, positionGeometry, sin, smoothstep, uniform, uv,
  varying, vec3, vec4,
} from 'three/tsl';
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
    uTime: uniform(0),
    uCam: uniform(new THREE.Vector3()),
    uBox: uniform(BOX),
    uWeight: uniform(1),
    uWind: uniform(new THREE.Vector2(0.8, 0.3)),
    uColor: uniform(new THREE.Color('#c7d4e2')),
    uLight: uniform(1),
    uSand: uniform(0),
  };
  const { uTime, uCam, uBox, uWeight, uWind, uColor, uLight, uSand } = uniforms;
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const seed = attribute<'vec4'>('seed', 'vec4');
  // sand: dust driven almost flat along the ground by the gale, swirling
  const speed = mix(mix(1.1, 16.0, uWeight).mul(seed.w.mul(0.4).add(0.8)), seed.w.add(0.6), uSand);
  const drift = vec3(uWind.x, 0.0, uWind.y).mul(mix(mix(2.2, 1.4, uWeight), seed.w.mul(6.0).add(9.0), uSand));
  const sway = float(1).sub(uWeight).mul(0.6).add(uSand.mul(1.5));
  const p0 = seed.xyz.mul(uBox).add(drift.mul(uTime)).sub(vec3(0.0, speed.mul(uTime), 0.0));
  const p1 = p0.add(vec3(sin(uTime.mul(1.3).add(seed.w.mul(40.0))).mul(sway), 0, cos(uTime.mul(1.1).add(seed.w.mul(23.0))).mul(sway)));
  const p = mod(p1.sub(uCam).add(uBox.mul(0.5)), uBox).add(uCam).sub(uBox.mul(0.5));
  // camera-facing quads; rain stretches along its fall direction
  const fall = normalize(vec3(drift.x, speed.negate(), drift.z));
  const toCam = normalize(cameraPosition.sub(p));
  const side = normalize(cross(fall, toCam));
  const d0 = length(p.sub(cameraPosition));
  const len = mix(mix(0.11, seed.w.mul(0.4).add(0.7), uWeight), seed.w.mul(1.2).add(0.5), uSand);
  const wid = mix(mix(0.11, 0.03, uWeight), 0.05, uSand).mul(max(1.0, d0.mul(0.08)));
  const up = mix(normalize(cross(toCam, side)), fall.negate(), max(uWeight, uSand));
  const world = p.add(side.mul(positionGeometry.x.mul(wid))).add(up.mul(positionGeometry.y.mul(len)));
  const vFade = varying(smoothstep(uBox.x.mul(0.5), uBox.x.mul(0.3), length(p.sub(uCam))).mul(smoothstep(0.4, 1.5, d0)));
  mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1.0));
  mat.colorNode = Fn(() => {
    const c = uv().sub(0.5);
    const flake = smoothstep(0.5, 0.1, length(c));
    const streak = float(1).sub(abs(c.x).mul(1.6)).mul(smoothstep(0.0, 0.4, uv().y));
    const a = mix(flake, streak.mul(0.7), uWeight).mul(vFade).mul(mix(1.0, 0.45, uSand));
    Discard(a.lessThan(0.01));
    return vec4(uColor.mul(uLight), a);
  })();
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
