import * as THREE from 'three/webgpu';
import { Discard, Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, float, length, mod, normalize, positionGeometry, smoothstep, time, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import { rng } from '../world/noise';

const BOX = new THREE.Vector3(40, 24, 40);

/**
 * Rain as one GPU field of streaks round the camera: every drop is a fixed seed wrapped inside a box
 * that follows the camera, so nothing is updated per drop on the CPU. `amount` (0..1) sets how many
 * of the `max` drops fall; `light` dims them with the sky.
 */
export function createRain(max: number) {
  const quad = new THREE.PlaneGeometry(1, 1).translate(0, -0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  geo.setAttribute('uv', quad.getAttribute('uv'));
  const seeds = new Float32Array(max * 4);
  const r = rng(77);
  for (let i = 0; i < max; i++) seeds.set([r(), r(), r(), r()], i * 4);
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = 0;

  const wind = uniform(new THREE.Vector2(0.8, 0.3));
  const light = uniform(1);
  const box = vec3(BOX.x, BOX.y, BOX.z);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const seed = attribute<'vec4'>('seed', 'vec4');
  const speed = seed.w.mul(4.0).add(13.0);
  const drift = vec3(wind.x, 0.0, wind.y).mul(1.4);
  const p0 = seed.xyz.mul(box).add(drift.mul(time)).sub(vec3(0.0, speed.mul(time), 0.0));
  const p = mod(p0.sub(cameraPosition).add(box.mul(0.5)), box).add(cameraPosition).sub(box.mul(0.5));
  // camera-facing streaks stretched along the fall
  const fall = normalize(vec3(drift.x, speed.negate(), drift.z));
  const toCam = normalize(cameraPosition.sub(p));
  const side = normalize(cross(fall, toCam));
  const d0 = length(p.sub(cameraPosition));
  const len = seed.w.mul(0.4).add(0.7);
  const wid = float(0.03).mul(d0.mul(0.08).max(1.0));
  const world = p.add(side.mul(positionGeometry.x.mul(wid))).sub(fall.mul(positionGeometry.y.mul(len)));
  const fade = varying(smoothstep(BOX.x * 0.5, BOX.x * 0.3, length(p.xz.sub(cameraPosition.xz))).mul(smoothstep(1.5, 5.0, d0)));
  mat.vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1.0));
  mat.colorNode = Fn(() => {
    const c = uv().sub(0.5);
    const a = float(1).sub(abs(c.x).mul(1.6)).mul(smoothstep(0.0, 0.4, uv().y)).mul(0.35).mul(fade);
    Discard(a.lessThan(0.01));
    return vec4(vec3(0.78, 0.83, 0.89).mul(light), a);
  })();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.name = 'rain';
  return {
    mesh,
    update(amount: number, w: THREE.Vector2, sky: number) {
      geo.instanceCount = Math.round(max * Math.min(1, Math.max(0, amount)));
      mesh.visible = geo.instanceCount > 0;
      wind.value.copy(w);
      light.value = sky;
    },
  };
}
