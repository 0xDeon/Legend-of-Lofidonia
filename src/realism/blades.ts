import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, cos, dot, float, max, mix, mx_noise_float, normalize, positionGeometry, positionWorld, pow, sin,
  smoothstep, time, uniform, varying, vec3, vec4,
} from 'three/tsl';
import { rng } from '../world/noise';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());
type V2 = ReturnType<typeof mkV2>;
type V3 = ReturnType<typeof mkV3>;
type C3 = ReturnType<typeof mkC3>;

const SEGS = 5;

/**
 * A meadow of individual blades, lit like everything else (standard PBR: sun, sky, shadows), with
 * colour drawn from real grass: dark and damp at the root, olive to yellow-green up the blade, the odd
 * dry straw blade. Rolling gusts lay patches over and show their paler side; the sun glints off them
 * and shines through them when it is behind. One blade template, instanced per blade.
 */
export function createBlades(opts: {
  count: number;
  radius: number;
  heightAt: (x: number, z: number) => number;
  density: (x: number, z: number) => number;
  windDir: V2;
  sunDir: V3;
  sunColor: C3;
}) {
  // template: a tapered strip of SEGS segments; x in [-1, 1] across, y in [0, 1] along
  const pos: number[] = [];
  const idx: number[] = [];
  for (let s = 0; s <= SEGS; s++) {
    const t = s / SEGS;
    if (s === SEGS) pos.push(0, 1, 0);
    else pos.push(-1, t, 0, 1, t, 0);
  }
  for (let s = 0; s < SEGS - 1; s++) {
    const a = s * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const a = (SEGS - 1) * 2;
  idx.push(a, a + 1, a + 2);

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const root = new Float32Array(opts.count * 4);
  const shape = new Float32Array(opts.count * 4);
  const r = rng(77);
  let n = 0;
  for (let tries = 0; n < opts.count && tries < opts.count * 4; tries++) {
    const ang = r() * Math.PI * 2;
    // more blades close by, where they are seen up close
    const d = Math.pow(r(), 0.75) * opts.radius;
    const x = Math.cos(ang) * d;
    const z = Math.sin(ang) * d;
    if (r() > opts.density(x, z)) continue;
    const far = d / opts.radius;
    root.set([x, opts.heightAt(x, z) - 0.02, z, r()], n * 4);
    // height, width (wider far away so the field stays covered), yaw, lean
    const h = (0.35 + Math.pow(r(), 1.6) * 0.75) * (0.8 + opts.density(x, z) * 0.4);
    shape.set([h, (0.006 + r() * 0.006) * (1 + far * 2.5), r() * Math.PI * 2, r()], n * 4);
    n++;
  }
  geo.setAttribute('root', new THREE.InstancedBufferAttribute(root.subarray(0, n * 4), 4));
  geo.setAttribute('shape', new THREE.InstancedBufferAttribute(shape.subarray(0, n * 4), 4));
  geo.instanceCount = n;

  const R = attribute<'vec4'>('root', 'vec4');
  const S = attribute<'vec4'>('shape', 'vec4');
  const t = positionGeometry.y;
  const x = positionGeometry.x;
  const base = R.xyz;
  const h = S.x;
  const w = S.y;
  const yaw = S.z;
  const side = vec3(cos(yaw), 0, sin(yaw).negate());
  const face = vec3(sin(yaw), 0, cos(yaw));

  // wind: gusts roll downwind across the field; a quicker flutter on each blade
  const drift = opts.windDir.mul(time.mul(3.2));
  const g = mx_noise_float(vec3(base.xz.sub(drift).mul(0.045), time.mul(0.08)))
    .mul(0.7)
    .add(mx_noise_float(vec3(base.xz.sub(drift.mul(1.8)).mul(0.2), 2.0)).mul(0.3));
  const gust = smoothstep(-0.3, 0.6, g);
  const flutter = sin(time.mul(R.w.mul(2.0).add(3.5)).add(R.w.mul(30.0)).add(base.x.mul(0.8))).mul(0.06);
  const lean = vec3(cos(R.w.mul(40.0)), 0, sin(R.w.mul(40.0))).mul(S.w.mul(0.35));
  const push = vec3(opts.windDir.x, 0, opts.windDir.y).mul(gust.mul(0.65).add(0.08).add(flutter));
  const bend = lean.add(push);
  const bl = bend.length().min(1.2);
  const across = side.mul(x).mul(w).mul(float(1).sub(t.mul(0.7)));
  const p = base.add(across).add(vec3(0, t.mul(h).mul(float(1).sub(bl.mul(bl).mul(0.32).mul(t))), 0)).add(bend.mul(t.mul(t)).mul(h));

  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = p;
  // a rounded blade: the normal turns across its width and tips back as it bends
  const nWorld = normalize(face.add(side.mul(x).mul(0.6)).add(vec3(0, 0.5, 0)).sub(bend.mul(0.5)));
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(nWorld), 0)).xyz);

  // colour from real meadow grass
  const hue = mx_noise_float(vec3(base.xz.mul(0.08), 7.0)).mul(0.5).add(0.5);
  const lush = mix(vec3(0.05, 0.11, 0.018), vec3(0.11, 0.15, 0.025), hue);
  const tip = mix(lush, vec3(0.2, 0.19, 0.06), smoothstep(0.55, 1.0, t).mul(0.5));
  const dry = smoothstep(0.9, 0.97, R.w);
  const blade = mix(mix(vec3(0.012, 0.022, 0.006), tip, smoothstep(0.0, 0.55, t)), vec3(0.32, 0.26, 0.13).mul(t.mul(0.5).add(0.5)), dry);
  // a gust shows the paler underside
  const col = mix(blade, blade.mul(vec3(1.5, 1.45, 1.2)), gust.mul(t).mul(0.5));
  mat.colorNode = varying(col);
  mat.roughnessNode = float(0.55);
  mat.metalness = 0;
  // light through the blade toward the sun
  const view = normalize(positionWorld.sub(cameraPosition));
  const through = pow(max(dot(view, opts.sunDir), 0.0), 6.0);
  mat.emissiveNode = varying(col).mul(opts.sunColor).mul(through.mul(t).mul(2.2));

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return { mesh, count: n };
}
