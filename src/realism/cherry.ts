import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, cos, float, fract, length, max, mix, normalize, positionGeometry, sin, smoothstep, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { fbm, rng } from '../world/noise';
import { createForest, type Spot, type TreeModel } from './forest';
import { translucent } from './atmosphere';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());

/** The cherry grove on the realism map. */
export const GROVE = { x: -40, z: -82, r: 30 };

/**
 * A blossom cluster card drawn on a canvas: a dark twig with a few bunches of five-petal flowers
 * (pale at the rim, flushed at the centre, with stamens) and buds, and plenty of empty space round
 * them, so branches and sky show through the crown. Pale on purpose: each tree tints it.
 */
function blossomTexture() {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const r = rng(5150);
  const flower = (x: number, y: number, rad: number, rot: number, tone: number) => {
    for (let i = 0; i < 5; i++) {
      g.save();
      g.translate(x, y);
      g.rotate(rot + (i / 5) * Math.PI * 2 + (r() - 0.5) * 0.25);
      const grad = g.createRadialGradient(0, 0, rad * 0.05, 0, 0, rad);
      grad.addColorStop(0, `rgb(${232 - tone * 18},${150 - tone * 40},${176 - tone * 30})`);
      grad.addColorStop(0.4, `rgb(250,${222 - tone * 26},${232 - tone * 16})`);
      grad.addColorStop(1, 'rgb(255,248,250)');
      g.fillStyle = grad;
      g.beginPath();
      // a rounded petal with the cherry's notch at its tip
      g.moveTo(0, 0);
      g.bezierCurveTo(rad * 0.5, -rad * 0.62, rad * 1.08, -rad * 0.45, rad, -rad * 0.07);
      g.lineTo(rad * 0.84, 0);
      g.lineTo(rad, rad * 0.07);
      g.bezierCurveTo(rad * 1.08, rad * 0.45, rad * 0.5, rad * 0.62, 0, 0);
      g.fill();
      g.restore();
    }
    g.fillStyle = 'rgb(196,70,104)';
    g.beginPath();
    g.arc(x, y, rad * 0.15, 0, Math.PI * 2);
    g.fill();
    for (let i = 0; i < 14; i++) {
      const a = r() * Math.PI * 2;
      const d = rad * (0.25 + r() * 0.25);
      g.strokeStyle = 'rgba(245,225,215,0.95)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
      g.stroke();
      g.fillStyle = 'rgb(220,170,70)';
      g.fillRect(x + Math.cos(a) * d - 1.5, y + Math.sin(a) * d - 1.5, 3, 3);
    }
  };
  // the twig the bunches hang from
  g.strokeStyle = 'rgb(58,40,36)';
  g.lineCap = 'round';
  g.lineWidth = 7;
  g.beginPath();
  g.moveTo(S * 0.5, S);
  g.bezierCurveTo(S * 0.45, S * 0.7, S * 0.6, S * 0.45, S * 0.52, S * 0.2);
  g.stroke();
  // three bunches along it, each 3-5 flowers on short stalks, with buds
  const bunches = [[0.36, 0.7], [0.64, 0.6], [0.34, 0.44], [0.66, 0.34], [0.48, 0.2], [0.5, 0.48]];
  for (const [bx, by] of bunches) {
    const n = 4 + Math.floor(r() * 3);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = S * (0.03 + r() * 0.09);
      const fx = S * bx + Math.cos(a) * d;
      const fy = S * by + Math.sin(a) * d;
      g.strokeStyle = 'rgb(110,120,60)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(S * bx, S * by);
      g.lineTo(fx, fy);
      g.stroke();
      flower(fx, fy, S * (0.06 + r() * 0.03), r() * 6, r());
    }
    for (let i = 0; i < 2; i++) {
      const a = r() * Math.PI * 2;
      g.fillStyle = 'rgb(214,82,124)';
      g.beginPath();
      g.ellipse(S * bx + Math.cos(a) * S * 0.11, S * by + Math.sin(a) * S * 0.11, 7, 11, a, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/**
 * Cherry trees from EZ-Tree's own options: a short, thick, gnarled trunk that splits low into wide
 * limbs; thin twigs bent down by a downward force so the outer branches droop; few blossom cards per
 * twig so the crown stays open.
 */
function cherryShape(k: { spread: number; droop: number; gnarl: number; trunk: number; leaves: number }) {
  return (o: Parameters<NonNullable<TreeModel['tweak']>>[0]) => {
    const b = o.branch as unknown as Record<string, Record<number, number>> & { levels: number; force: { direction: { x: number; y: number; z: number }; strength: number } };
    b.levels = 3;
    b.angle[1] = 46 * k.spread;
    b.angle[2] = 52;
    b.angle[3] = 40;
    b.children[0] = 6;
    b.children[1] = 4;
    b.children[2] = 3;
    b.start[1] = 0.36;
    b.start[2] = 0.2;
    b.start[3] = 0.1;
    b.length[0] *= 0.8 * k.trunk;
    b.length[1] *= 1.25 * k.spread;
    b.length[2] *= 1.1;
    b.radius[0] *= 1.9;
    b.radius[1] *= 1.25;
    b.gnarliness[0] = 0.16 * k.gnarl;
    b.gnarliness[1] = 0.32 * k.gnarl;
    b.gnarliness[2] = 0.28 * k.gnarl;
    b.gnarliness[3] = 0.15;
    b.twist[0] = 0.12;
    b.force.direction = { x: 0, y: 1, z: 0 };
    b.force.strength = -0.022 * k.droop;
    const l = o.leaves as unknown as { count: number; size: number; sizeVariance: number; angle: number; start: number };
    l.count = Math.round(k.leaves * 2.2);
    l.size *= 1.45;
    l.sizeVariance = 0.45;
    l.angle = 42;
    l.start = 0.25;
    const bark = o.bark as unknown as { type: string; textureScale: { x: number; y: number } };
    bark.type = 'oak';
    bark.textureScale = { x: 0.6, y: 3.5 };
  };
}

const CHERRY: TreeModel[] = [
  { preset: 'Oak Medium', seed: 1301, height: [7.5, 9.5], tweak: cherryShape({ spread: 1, droop: 1, gnarl: 1, trunk: 1, leaves: 9 }) },
  { preset: 'Oak Medium', seed: 4410, height: [6.5, 8], tweak: cherryShape({ spread: 1.12, droop: 1.6, gnarl: 1.3, trunk: 0.85, leaves: 8 }) },
  { preset: 'Ash Medium', seed: 8812, height: [8, 10], tweak: cherryShape({ spread: 0.95, droop: 1.2, gnarl: 0.9, trunk: 1.15, leaves: 9 }) },
  { preset: 'Oak Medium', seed: 2231, height: [5.5, 7], tweak: cherryShape({ spread: 1.2, droop: 2.2, gnarl: 1.4, trunk: 0.8, leaves: 7 }) },
  { preset: 'Ash Medium', seed: 6620, height: [9, 11], tweak: cherryShape({ spread: 1.05, droop: 0.9, gnarl: 1.1, trunk: 1.1, leaves: 10 }) },
  // the hero: broad, old and heavy, framing the main view
  { preset: 'Oak Large', seed: 9917, height: [12.5, 13.5], tweak: cherryShape({ spread: 1.18, droop: 1.5, gnarl: 1.35, trunk: 0.9, leaves: 9 }) },
];
const HERO = CHERRY.length - 1;

/**
 * The cherry grove: trees in clumps with clearings between (noise decides where), a single large
 * hero tree near the main view, fallen petals carpeting the ground under every crown, and petals
 * drifting down through the air.
 */
export function createCherryGrove(opts: {
  heightAt: (x: number, z: number) => number;
  windDir: ReturnType<typeof mkV2>;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
  renderer?: THREE.WebGPURenderer;
  /** Where the hero tree stands, and which way it turns. */
  hero?: { x: number; z: number; yaw: number };
  /** Where the grove stands (default GROVE). */
  at?: { x: number; z: number; r: number };
}) {
  const G = opts.at ?? GROVE;
  const spots: Spot[] = [];
  const r = rng(2024);
  for (let tries = 0; spots.length < 18 && tries < 6000; tries++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * (G.r + 6);
    const x = G.x + Math.cos(a) * d;
    const z = G.z + Math.sin(a) * d;
    // clumps where the noise is high, clearings where it is low
    if (fbm(x * 0.05 + 11, z * 0.05 - 3, 3) < 0.05) continue;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 7 * 7)) continue;
    spots.push({ x, z, model: Math.floor(r() * (CHERRY.length - 1)) });
  }
  if (opts.hero) spots.push({ x: opts.hero.x, z: opts.hero.z, model: HERO, yaw: opts.hero.yaw });
  const trees = createForest({
    heightAt: opts.heightAt,
    spots,
    windDir: opts.windDir,
    sunDir: opts.sunDir,
    sunColor: opts.sunColor,
    models: CHERRY,
    leaves: { map: blossomTexture(), lo: new THREE.Color(1.0, 0.82, 0.8), hi: new THREE.Color(1.1, 1.0, 0.95) },
    // white-pink to deeper pink, tree by tree
    tint: (rr) => new THREE.Color(1.06, 1.0, 0.98).lerp(new THREE.Color(1.05, 0.62, 0.7), Math.pow(rr(), 1.4)),
    barkTint: new THREE.Color(0.3, 0.24, 0.23),
    moss: true,
    lean: 0.12,
    bands: [40, 80],
    renderer: opts.renderer,
    seed: 77,
  });
  const group = new THREE.Group();
  const crowns = spots.map((s) => ({ x: s.x, z: s.z, r: s.model === HERO ? 7.5 : 4.2 }));
  const carpet = petalCarpet(crowns, opts);
  group.add(trees.group, carpet, fallingPetals({ ...opts, hero: opts.hero, at: G }));
  return {
    group,
    update: trees.update,
    spots,
    /** The trees themselves, for spells that fell, burn or blow them away. */
    forest: trees,
    /** The ground inside `b` changed: the fallen petals there lie on it as it is now. */
    settle(b: { x0: number; z0: number; x1: number; z1: number }) {
      const attr = carpet.geometry.getAttribute('petal') as THREE.InstancedBufferAttribute;
      const a = attr.array as Float32Array;
      let moved = false;
      for (let i = 0; i < a.length; i += 4) {
        const x = a[i];
        const z = a[i + 2];
        if (x < b.x0 - 1 || x > b.x1 + 1 || z < b.z0 - 1 || z > b.z1 + 1) continue;
        a[i + 1] = opts.heightAt(x, z) + 0.004;
        moved = true;
      }
      if (moved) attr.needsUpdate = true;
    },
    get verts() {
      return trees.verts;
    },
  };
}

/**
 * Fallen petals lying on the ground under each crown: thickest near the trunk and along the drip line,
 * thinning out past the crown's edge. Each is a small cupped quad, turned and tilted at random.
 */
function petalCarpet(crowns: { x: number; z: number; r: number }[], o: { heightAt: (x: number, z: number) => number }) {
  const quad = new THREE.PlaneGeometry(0.022, 0.018, 2, 1).rotateX(-Math.PI / 2);
  const pp = quad.attributes.position;
  for (let i = 0; i < pp.count; i++) pp.setY(i, Math.abs(pp.getX(i)) * 0.25);
  const pts: number[] = [];
  const r = rng(4242);
  for (const c of crowns) {
    const n = Math.round(Math.PI * c.r * c.r * 90);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const d = c.r * 1.25 * Math.pow(r(), 0.6);
      if (r() > THREE.MathUtils.smoothstep(c.r * 1.3 - d, 0, c.r * 0.5)) continue;
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      pts.push(x, o.heightAt(x, z) + 0.004, z, r());
    }
  }
  const N = pts.length / 4;
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.setAttribute('position', pp);
  geo.setAttribute('petal', new THREE.InstancedBufferAttribute(new Float32Array(pts), 4));
  geo.instanceCount = N;
  const P = attribute<'vec4'>('petal', 'vec4');
  const yaw = P.w.mul(40.0);
  const tilt = fract(P.w.mul(13.7)).sub(0.5).mul(0.9);
  const p = positionGeometry;
  const yawed = vec3(p.x.mul(cos(yaw)).sub(p.z.mul(sin(yaw))), p.y, p.x.mul(sin(yaw)).add(p.z.mul(cos(yaw))));
  const tilted = vec3(yawed.x, yawed.y.add(yawed.x.mul(tilt)), yawed.z);
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.6, metalness: 0 });
  mat.positionNode = P.xyz.add(tilted.mul(fract(P.w.mul(7.3)).mul(0.5).add(0.75)));
  const aged = fract(P.w.mul(29.1));
  mat.colorNode = mix(mix(vec3(1.0, 0.86, 0.9), vec3(0.95, 0.6, 0.72), fract(P.w.mul(3.1))), vec3(0.62, 0.48, 0.42), aged.mul(aged).mul(0.55));
  translucent(mat, 0.35, 3, 0.25);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Petals falling around the camera: each a small cupped quad that drifts down on the wind, flutters
 * and tumbles, near the grove and the hero tree. The cloud wraps round the camera like the dust.
 */
function fallingPetals(o: { windDir: ReturnType<typeof mkV2>; hero?: { x: number; z: number }; at: { x: number; z: number; r: number } }) {
  const G = o.at;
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
  const fromGrove = smoothstep(G.r + 12, G.r - 6, length(centre.xz.sub(vec2(G.x, G.z))));
  const fromHero = o.hero ? smoothstep(16.0, 4.0, length(centre.xz.sub(vec2(o.hero.x, o.hero.z)))) : float(0);
  const here = max(fromGrove, fromHero).mul(smoothstep(BOX * 0.5, BOX * 0.3, length(rel)));
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = centre.add(r2.mul(here).mul(S.w.mul(0.6).add(0.7)));
  const n = vec3(sa.mul(sb), ca.mul(sb).negate(), cb);
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);
  const col = mix(vec3(0.95, 0.62, 0.72), vec3(1.0, 0.86, 0.9), S.y);
  mat.colorNode = col;
  mat.roughness = 0.5;
  mat.metalness = 0;
  translucent(mat, 0.5, 3, 0.3);
  mat.emissiveNode = col.mul(0.04);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return mesh;
}
