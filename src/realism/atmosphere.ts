import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, color, dot, float, fract, length, mix, normalize, normalWorld, positionWorld, pow, sin, smoothstep, time,
  uniform, uv, vec3,
} from 'three/tsl';
import { rng } from '../world/noise';

const mkV3 = () => uniform(new THREE.Vector3());

/**
 * Faked light shafts, as in the forest scene: soft additive beams leaning along the sun through gaps
 * in the canopy, all one instanced mesh. Each beam fades at its edges (seen side-on), toward its ends,
 * and as the camera walks into it.
 */
export function createShafts(opts: { spots: { x: number; z: number; y: number }[]; sunDir: THREE.Vector3; tint?: THREE.Color; strength?: number }) {
  const LEN = 34;
  const geo = new THREE.CylinderGeometry(1, 1.6, LEN, 16, 1, true).translate(0, LEN / 2, 0);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  const view = normalize(cameraPosition.sub(positionWorld));
  const edge = pow(abs(dot(normalWorld, view)), 2.0);
  const along = uv().y;
  const ends = smoothstep(0.0, 0.12, along).mul(smoothstep(1.0, 0.45, along));
  const near = smoothstep(3.0, 14.0, length(positionWorld.sub(cameraPosition)));
  const shimmer = sin(time.mul(0.4).add(positionWorld.x.mul(0.3))).mul(0.15).add(0.85);
  mat.colorNode = color(opts.tint ?? new THREE.Color(1.0, 0.86, 0.62)).mul(edge.mul(ends).mul(near).mul(shimmer).mul(opts.strength ?? 0.05));
  const mesh = new THREE.InstancedMesh(geo, mat, opts.spots.length);
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(up, opts.sunDir.clone().normalize());
  const m4 = new THREE.Matrix4();
  const r = rng(61);
  opts.spots.forEach((s, i) => {
    const w = 0.7 + r() * 1.3;
    m4.compose(new THREE.Vector3(s.x, s.y, s.z), q, new THREE.Vector3(w, 1, w));
    mesh.setMatrixAt(i, m4);
  });
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

/** Spores and dust drifting in the air around the camera, catching the light. */
export function createDust(opts: { count: number; box: number; sunDir: ReturnType<typeof mkV3> }) {
  const pos = new Float32Array(opts.count * 3);
  const seed = new Float32Array(opts.count);
  const r = rng(73);
  for (let i = 0; i < opts.count; i++) {
    pos.set([r(), r(), r()], i * 3);
    seed[i] = r();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  const p = attribute<'vec3'>('position', 'vec3');
  const s = attribute<'float'>('seed', 'float');
  const B = float(opts.box);
  // each mote drifts slowly; the cloud wraps around the camera so it never runs out
  const drift = vec3(sin(time.mul(0.2).add(s.mul(40.0))).mul(0.04), time.mul(0.012).mul(s.add(0.3)), time.mul(0.03));
  const local = fract(p.add(drift).sub(cameraPosition.div(B))).sub(0.5).mul(B);
  mat.positionNode = cameraPosition.add(local);
  const d = length(local);
  const twinkle = sin(time.mul(s.mul(2.0).add(0.6)).add(s.mul(60.0))).mul(0.5).add(0.5);
  mat.colorNode = mix(color(0.9, 0.85, 0.7), color(1.0, 0.75, 0.45), s).mul(twinkle.mul(0.7).add(0.3)).mul(smoothstep(B.mul(0.5), B.mul(0.2), d)).mul(1.4);
  mat.sizeNode = float(0.035).add(s.mul(0.03));
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  void opts.sunDir;
  return pts;
}
