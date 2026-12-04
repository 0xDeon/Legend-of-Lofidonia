import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, cos, dot, float, fract, length, max, mix, normalize, positionGeometry, positionWorld, pow, sin,
  smoothstep, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { rng } from '../world/noise';
import { createForest, type TreeModel } from './forest';
import { sunLit } from './atmosphere';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());

/** The cherry grove on the realism map. */
export const GROVE = { x: -40, z: -82, r: 30 };

/**
 * A cluster of cherry blossom drawn on a canvas: five-petal flowers with notched petals, pale at the
 * rim and deeper pink toward the centre, with stamens and a few buds; transparent around them.
 */
function blossomTexture() {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const r = rng(5150);
  const flower = (x: number, y: number, rad: number, rot: number, tone: number) => {
    for (let i = 0; i < 5; i++) {
      const a = rot + (i / 5) * Math.PI * 2;
      g.save();
      g.translate(x, y);
      g.rotate(a);
      const grad = g.createRadialGradient(0, 0, rad * 0.1, 0, 0, rad);
      grad.addColorStop(0, `rgb(${220 - tone * 20},${110 - tone * 30},${150 - tone * 20})`);
      grad.addColorStop(0.45, `rgb(${248 - tone * 6},${196 - tone * 30},${214 - tone * 18})`);
      grad.addColorStop(1, `rgb(255,${236 - tone * 22},${242 - tone * 12})`);
      g.fillStyle = grad;
      g.beginPath();
      // a petal with the cherry's notch at its tip
      g.moveTo(0, 0);
      g.bezierCurveTo(rad * 0.55, -rad * 0.55, rad * 1.05, -rad * 0.4, rad, -rad * 0.08);
      g.lineTo(rad * 0.86, 0);
      g.lineTo(rad, rad * 0.08);
      g.bezierCurveTo(rad * 1.05, rad * 0.4, rad * 0.55, rad * 0.55, 0, 0);
      g.fill();
      g.restore();
    }
    g.fillStyle = 'rgb(200,60,90)';
    g.beginPath();
    g.arc(x, y, rad * 0.16, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 12; i++) {
      const a = r() * Math.PI * 2;
      const d = rad * (0.2 + r() * 0.25);
      g.strokeStyle = 'rgba(240,220,200,0.9)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      g.stroke();
      g.fillStyle = 'rgb(235,190,90)';
      g.fillRect(x + Math.cos(a) * d - 1, y + Math.sin(a) * d - 1, 2.2, 2.2);
    }
  };
  // a few small fresh leaves behind the flowers
  for (let i = 0; i < 3; i++) {
    g.fillStyle = `rgb(${90 + i * 10},${120 + i * 8},50)`;
    g.save();
    g.translate(S * (0.3 + r() * 0.4), S * (0.75 + r() * 0.15));
    g.rotate(r() * Math.PI * 2);
    g.beginPath();
    g.ellipse(0, 0, 22, 9, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  for (let i = 0; i < 11; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * S * 0.3;
    flower(S * 0.5 + Math.cos(a) * d, S * 0.48 + Math.sin(a) * d * 0.9, S * (0.11 + r() * 0.05), r() * 6, r());
  }
  for (let i = 0; i < 4; i++) {
    const a = r() * Math.PI * 2;
    const d = S * (0.3 + r() * 0.08);
    g.fillStyle = 'rgb(225,95,135)';
    g.beginPath();
    g.ellipse(S * 0.5 + Math.cos(a) * d, S * 0.48 + Math.sin(a) * d, 7, 10, a, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Wide, low-branching trees with spreading limbs and dense blossom, from EZ-Tree's oak and ash. */
const CHERRY: TreeModel[] = [
  { preset: 'Oak Medium', seed: 1301, height: [8, 11], tweak: (o) => cherryShape(o, 1) },
  { preset: 'Oak Medium', seed: 4410, height: [7, 10], tweak: (o) => cherryShape(o, 0.9) },
  { preset: 'Ash Medium', seed: 8812, height: [9, 12], tweak: (o) => cherryShape(o, 1.1) },
];

function cherryShape(o: TreeModel extends { tweak?: (x: infer T) => void } ? T : never, k: number) {
  const b = o.branch as unknown as Record<string, Record<number, number>>;
  b.angle[1] = 62 * k;
  b.angle[2] = 48;
  b.start[1] = 0.32;
  b.length[0] *= 0.75;
  b.radius[0] *= 1.7;
  b.radius[1] *= 1.3;
  b.length[1] *= 1.25;
  const l = o.leaves as unknown as { count: number; size: number; sizeVariance: number; angle: number };
  l.size *= 1.25;
  l.sizeVariance = 0.4;
  l.angle = 60;
}

/**
 * The cherry grove: a dozen blossoming trees on a lawn carpeted with fallen petals, and petals
 * drifting down through the air and tumbling on the wind.
 */
export function createCherryGrove(opts: {
  heightAt: (x: number, z: number) => number;
  windDir: ReturnType<typeof mkV2>;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
}) {
  const spots: { x: number; z: number }[] = [];
  const r = rng(2024);
  for (let tries = 0; spots.length < 14 && tries < 4000; tries++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * (GROVE.r - 4);
    const x = GROVE.x + Math.cos(a) * d;
    const z = GROVE.z + Math.sin(a) * d;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 9 * 9)) continue;
    spots.push({ x, z });
  }
  const trees = createForest({
    heightAt: opts.heightAt,
    spots,
    windDir: opts.windDir,
    sunDir: opts.sunDir,
    sunColor: opts.sunColor,
    models: CHERRY,
    leaves: { map: blossomTexture(), lo: new THREE.Color(0.62, 0.52, 0.58), hi: new THREE.Color(1.05, 1.0, 1.02) },
    barkTint: new THREE.Color(0.45, 0.33, 0.32),
    seed: 77,
  });
  const group = new THREE.Group();
  group.add(trees.group, fallingPetals(opts));
  return {
    group,
    update: trees.update,
    spots,
    get verts() {
      return trees.verts;
    },
  };
}

/**
 * Petals falling around the camera: each a small cupped quad that drifts down on the wind, flutters
 * and tumbles, and fades out away from the grove. The cloud wraps round the camera like the dust.
 */
function fallingPetals(o: { windDir: ReturnType<typeof mkV2>; sunDir: ReturnType<typeof mkV3>; sunColor: ReturnType<typeof mkC3> }) {
  const N = 6000;
  const BOX = 30;
  const quad = new THREE.PlaneGeometry(0.014, 0.012, 2, 1);
  const pp = quad.attributes.position;
  for (let i = 0; i < pp.count; i++) pp.setZ(i, -Math.abs(pp.getX(i)) * 0.4);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', pp);
  const seeds = new Float32Array(N * 4);
  const r = rng(31337);
  for (let i = 0; i < seeds.length; i++) seeds[i] = r();
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = N;
  const S = attribute<'vec4'>('seed', 'vec4');
  const B = float(BOX);
  const fall = time.mul(float(0.55).add(S.w.mul(0.4)));
  const sway = sin(time.mul(S.w.mul(1.5).add(1.0)).add(S.z.mul(40.0))).mul(0.6);
  const drift = vec3(o.windDir.x.mul(time.mul(0.9)).add(sway), fall.negate(), o.windDir.y.mul(time.mul(0.9)).add(sway.mul(0.5)));
  const rel = fract(S.xyz.add(drift.div(B)).sub(cameraPosition.div(B))).sub(0.5).mul(B);
  const centre = cameraPosition.add(rel);
  // the petal tumbles about a tilted axis
  const a = time.mul(S.z.mul(3.0).add(1.5)).add(S.x.mul(30.0));
  const b = time.mul(S.y.mul(2.0).add(0.8));
  const p = positionGeometry;
  const ca = cos(a);
  const sa = sin(a);
  const cb = cos(b);
  const sb = sin(b);
  const r1 = vec3(p.x.mul(ca).sub(p.y.mul(sa)), p.x.mul(sa).add(p.y.mul(ca)), p.z);
  const r2 = vec3(r1.x, r1.y.mul(cb).sub(r1.z.mul(sb)), r1.y.mul(sb).add(r1.z.mul(cb)));
  const fromGrove = length(centre.xz.sub(vec2(GROVE.x, GROVE.z)));
  const here = smoothstep(GROVE.r + 12, GROVE.r - 6, fromGrove).mul(smoothstep(BOX * 0.5, BOX * 0.3, length(rel)));
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = centre.add(r2.mul(here).mul(S.w.mul(0.6).add(0.7)));
  const n = vec3(sa.mul(sb), ca.mul(sb).negate(), cb);
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  const col = mix(vec3(0.95, 0.62, 0.72), vec3(1.0, 0.86, 0.9), S.y);
  mat.colorNode = col;
  mat.roughness = 0.5;
  mat.metalness = 0;
  const view = normalize(positionWorld.sub(cameraPosition));
  mat.emissiveNode = col.mul(o.sunColor).mul(pow(max(dot(view, o.sunDir), 0.0), 3.0).mul(0.9)).mul(sunLit(positionWorld, o.sunDir)).add(col.mul(0.04));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}
