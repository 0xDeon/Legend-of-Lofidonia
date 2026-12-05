import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, cos, dot, float, fract, length, mix, mx_noise_float, normalGeometry, normalize, positionGeometry, positionWorld, sign, sin, smoothstep, step, texture, time, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { fbm, rng } from '../world/noise';
import { translucent } from './atmosphere';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());
type V2 = ReturnType<typeof mkV2>;
type V3 = ReturnType<typeof mkV3>;
type C3 = ReturnType<typeof mkC3>;

export type FlowerKind = 'lily' | 'whiteRose' | 'redRose' | 'spiderLily';

/** Where each field lies on the realism map (glades cut into the woods). */
export const FIELDS: { kind: FlowerKind; x: number; z: number; r: number; ground: [number, number, number] }[] = [
  { kind: 'lily', x: -72, z: 34, r: 22, ground: [0.5, 0.52, 0.45] },
  { kind: 'whiteRose', x: 42, z: -76, r: 20, ground: [0.5, 0.48, 0.42] },
  { kind: 'spiderLily', x: 78, z: 40, r: 20, ground: [0.3, 0.04, 0.03] },
];

// part ids stored in the template's `info.x`
const STEM = 0;
const LEAF = 1;
const PETAL = 2;
const ANTHER = 3;

/** Collects parametric surface patches into one indexed template geometry. */
class Builder {
  pos: number[] = [];
  info: number[] = [];
  idx: number[] = [];
  /** A (nu × nv) grid over u, v in [0, 1]; `g` runs base → tip along a petal, `ring` is depth in the bloom. */
  grid(nu: number, nv: number, f: (u: number, v: number) => THREE.Vector3, part: number, ring = 1) {
    const base = this.pos.length / 3;
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        const p = f(i / nu, j / nv);
        this.pos.push(p.x, p.y, p.z);
        this.info.push(part, j / nv, ring, (i / nu - 0.5) * 2);
      }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i;
        this.idx.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
  }
  /** A thin tube along `c(v)`. */
  tube(sides: number, rings: number, r: (v: number) => number, c: (v: number) => THREE.Vector3) {
    this.grid(sides, rings, (u, v) => {
      const a = u * Math.PI * 2;
      return c(v).add(new THREE.Vector3(Math.cos(a) * r(v), 0, Math.sin(a) * r(v)));
    }, STEM);
  }
  /** A leaf blade from `start`, heading out along azimuth `az`, arching up then drooping, folded at the midrib. */
  blade(nu: number, nv: number, start: THREE.Vector3, az: number, L: number, W: number, rise: number, part = LEAF, shape = (v: number) => Math.pow(Math.sin(Math.PI * Math.min(v * 0.92 + 0.08, 1)), 0.7)) {
    const out = new THREE.Vector3(Math.cos(az), 0, Math.sin(az));
    const side = new THREE.Vector3(-Math.sin(az), 0, Math.cos(az));
    this.grid(nu, nv, (u, v) => {
      const x = (u - 0.5) * 2;
      const w = W * shape(v);
      return start.clone()
        .addScaledVector(out, L * v)
        .add(new THREE.Vector3(0, L * (rise * v - (rise + 0.35) * v * v * 0.8) + Math.abs(x) * w * 0.35, 0))
        .addScaledVector(side, x * w);
    }, part);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('info', new THREE.Float32BufferAttribute(this.info, 4));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    return g;
  }
}

/**
 * Madonna lily (Lilium candidum): a tall stem with narrow leaves spiralling up it and white trumpet
 * flowers held out sideways, six tepals flaring and curling back at the tips, orange anthers.
 * Quality 0 = close up, 1 = middle distance, 2 = far sprites (heads only).
 */
function lily(q: number) {
  const b = new Builder();
  const H = 1.0;
  const stemC = (v: number) => new THREE.Vector3(0.04 * v * v, v * H, 0);
  const top = stemC(1);
  if (q < 2) {
    b.tube(q ? 3 : 4, q ? 2 : 7, () => 0.005, stemC);
    const leaves = q ? 4 : 9;
    for (let i = 0; i < leaves; i++) {
      const h = 0.08 + (i / leaves) * 0.68;
      b.blade(q ? 1 : 2, q ? 2 : 4, stemC(h), i * 2.4, 0.15 * (1 - h * 0.45), 0.012, 0.9);
    }
  }
  const heads = q === 0 ? [{ az: 0.3, L: 0.12, dy: 0 }, { az: 2.7, L: 0.1, dy: -0.07 }] : [{ az: 0.3, L: 0.12, dy: 0 }];
  for (const f of heads) {
    // the flower's axis points out and a little down from the stem top
    const A = new THREE.Vector3(Math.cos(f.az) * 0.85, -0.3, Math.sin(f.az) * 0.85).normalize();
    const B = new THREE.Vector3().crossVectors(A, new THREE.Vector3(0, 1, 0)).normalize();
    const C = new THREE.Vector3().crossVectors(B, A).normalize();
    const base = top.clone().add(new THREE.Vector3(Math.cos(f.az) * 0.025, f.dy, Math.sin(f.az) * 0.025));
    for (let i = 0; i < 6; i++) {
      const phi = (i * Math.PI) / 3;
      const Lt = f.L * (i % 2 ? 0.94 : 1);
      const R = B.clone().multiplyScalar(Math.cos(phi)).addScaledVector(C, Math.sin(phi));
      const T = B.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(C, Math.cos(phi));
      b.grid(q === 0 ? 4 : 1, q === 0 ? 6 : 2, (u, v) => {
        const x = (u - 0.5) * 2;
        const along = Lt * (v - 0.18 * v ** 4);
        const rr = 0.005 + Lt * (0.1 * v + 0.78 * v ** 3);
        const w = 0.024 * (Lt / 0.12) * Math.pow(Math.sin(Math.PI * Math.min(v * 0.9 + 0.1, 1)), 0.75);
        const wave = Math.sin(x * 2.2 + v * 9) * 0.0022 * v * Math.abs(x);
        return base.clone().addScaledVector(A, along).addScaledVector(R, rr - x * x * w * 0.35 + wave).addScaledVector(T, x * w);
      }, PETAL);
    }
    if (q === 0)
      for (let i = 0; i < 6; i++) {
        const phi = (i * Math.PI) / 3 + 0.5;
        const R = B.clone().multiplyScalar(Math.cos(phi)).addScaledVector(C, Math.sin(phi));
        const T = B.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(C, Math.cos(phi));
        b.grid(1, 3, (u, v) => base.clone().addScaledVector(A, 0.085 * v).addScaledVector(R, 0.014 * v * v).addScaledVector(T, (u - 0.5) * (v > 0.75 ? 0.006 : 0.0015)), ANTHER);
      }
  }
  return { geo: b.geometry(), H };
}

/**
 * Red spider lily (Lycoris radiata): a bare green scape topped by a ring of florets, each with six
 * narrow, wavy tepals curled right back and six long stamens sweeping out and up past them, so the
 * head reads as a red firework. It flowers leafless; the leaves come after.
 */
function spiderLily(q: number) {
  const b = new Builder();
  const H = 0.48;
  const stemC = (v: number) => new THREE.Vector3(0.02 * v * v, v * H, 0);
  const top = stemC(1);
  if (q < 2) b.tube(q ? 3 : 5, q ? 2 : 6, (v) => 0.0045 - v * 0.0012, stemC);
  const florets = q === 0 ? 6 : q === 1 ? 5 : 4;
  const up = new THREE.Vector3(0, 1, 0);
  for (let k = 0; k < florets; k++) {
    const az = (k / florets) * Math.PI * 2 + 0.4;
    // short pedicel out and up from the scape's top
    const out = new THREE.Vector3(Math.cos(az), 0.55, Math.sin(az)).normalize();
    const base = top.clone().addScaledVector(out, 0.022);
    if (q === 0) b.tube(3, 1, () => 0.0018, (v) => top.clone().addScaledVector(out, 0.022 * v));
    const A = out.clone().lerp(up, 0.3).normalize();
    const B = new THREE.Vector3().crossVectors(A, up).normalize();
    const C = new THREE.Vector3().crossVectors(B, A).normalize();
    for (let i = 0; i < 6; i++) {
      const phi = (i * Math.PI) / 3 + k;
      const R = B.clone().multiplyScalar(Math.cos(phi)).addScaledVector(C, Math.sin(phi));
      const T = B.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(C, Math.cos(phi));
      const L = 0.042 * (i % 2 ? 0.92 : 1);
      b.grid(q === 0 ? 2 : 1, q === 0 ? 7 : 3, (u, v) => {
        const x = (u - 0.5) * 2;
        // the tepal leaves along the floret's axis, then curls back on itself
        const th = 0.5 + 2.4 * v * v;
        const along = A.clone().multiplyScalar(Math.cos(th)).addScaledVector(R, Math.sin(th));
        const w = 0.0055 * Math.pow(Math.sin(Math.PI * Math.min(v * 0.9 + 0.1, 1)), 0.6);
        const wave = Math.sin(v * 22 + i) * 0.0016 * v;
        return base.clone().addScaledVector(along, L * v).addScaledVector(T, x * w).addScaledVector(R, wave);
      }, PETAL, 1);
    }
    if (q === 0)
      for (let i = 0; i < 6; i++) {
        const phi = (i * Math.PI) / 3 + k + 0.5;
        const R = B.clone().multiplyScalar(Math.cos(phi)).addScaledVector(C, Math.sin(phi));
        const T = B.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(C, Math.cos(phi));
        // long filaments sweeping out along the floret and arching up, a pollen-tipped anther at the end
        b.grid(1, 5, (u, v) => {
          const p = base.clone().addScaledVector(A, 0.085 * v).addScaledVector(R, 0.012 * v).addScaledVector(up, 0.03 * v * v);
          return p.addScaledVector(T, (u - 0.5) * (v > 0.9 ? 0.005 : 0.0011));
        }, ANTHER);
      }
  }
  return { geo: b.geometry(), H };
}

/**
 * A garden rose bush: a few thorny canes of different heights, each with compound leaves and one
 * full bloom. Each bloom is rings of separate cupped petals: the inner ones furled upright into a
 * bud, the outer ones opening wider with their tips rolled back.
 */
function rose(q: number) {
  const b = new Builder();
  const H = 0.85;
  const up = new THREE.Vector3(0, 1, 0);
  const canes = q === 0 ? [{ az: 0.3, h: 1, lean: 0.14 }, { az: 2.4, h: 0.82, lean: 0.22 }, { az: 4.4, h: 0.68, lean: 0.28 }] : [{ az: 0.3, h: 1, lean: 0.14 }, { az: 3.2, h: 0.78, lean: 0.25 }];
  const rings = q === 0
    ? [{ n: 3, L: 0.02, W: 0.017, th: 0.04, curl: 0.1 }, { n: 4, L: 0.025, W: 0.022, th: 0.12, curl: 0.2 }, { n: 5, L: 0.03, W: 0.027, th: 0.24, curl: 0.4 }, { n: 5, L: 0.034, W: 0.031, th: 0.38, curl: 0.6 }, { n: 6, L: 0.038, W: 0.035, th: 0.55, curl: 0.85 }, { n: 7, L: 0.041, W: 0.036, th: 0.78, curl: 1.1 }]
    : [{ n: 4, L: 0.028, W: 0.026, th: 0.15, curl: 0.3 }, { n: 5, L: 0.035, W: 0.034, th: 0.45, curl: 0.7 }, { n: 6, L: 0.04, W: 0.036, th: 0.72, curl: 1.0 }];
  const res = q === 0 ? [3, 4] : [1, 1];
  for (const c of canes) {
    const Hc = H * c.h;
    const out = new THREE.Vector3(Math.cos(c.az), 0, Math.sin(c.az));
    const stemC = (v: number) => new THREE.Vector3(0, v * Hc, 0).addScaledVector(out, c.lean * Hc * v * v + 0.01 * Math.sin(v * 7));
    const top = stemC(1);
    if (q < 2) {
      b.tube(q ? 3 : 4, q ? 2 : 6, (v) => 0.006 - v * 0.002, stemC);
      const leaves = q ? 1 : 4;
      for (let i = 0; i < leaves; i++) {
        const h = 0.3 + (i / leaves) * 0.55;
        const az = c.az + 1.2 + i * 2.3;
        const s = stemC(h);
        const dir = new THREE.Vector3(Math.cos(az), 0.4, Math.sin(az)).normalize();
        const shape = (v: number) => Math.pow(Math.sin(Math.PI * v), 0.6);
        b.blade(q ? 1 : 2, q ? 1 : 3, s.clone().addScaledVector(dir, 0.07), az, 0.06, 0.03, 0.3, LEAF, shape);
        if (q === 0) for (const sd of [-1, 1]) b.blade(2, 3, s.clone().addScaledVector(dir, 0.035), az + sd * 1.1, 0.05, 0.024, 0.2, LEAF, shape);
      }
      // sepals folded back under the bloom
      if (q === 0) for (let i = 0; i < 5; i++) b.blade(1, 2, top.clone(), (i * Math.PI * 2) / 5, 0.024, 0.005, -0.6);
    }
    // the bloom faces along the cane's last direction
    const tip = stemC(1).sub(stemC(0.9)).normalize();
    const tilt = new THREE.Quaternion().setFromUnitVectors(up, tip.lerp(up, 0.5).normalize());
    rings.forEach((k, ri) => {
      for (let i = 0; i < k.n; i++) {
        const phi = (i / k.n) * Math.PI * 2 + ri * 1.1;
        const R = new THREE.Vector3(Math.cos(phi), 0, Math.sin(phi));
        const T = new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi));
        b.grid(res[0], res[1], (u, v) => {
          const x = (u - 0.5) * 2;
          // centreline leans out by th, tips roll back by curl
          const th = k.th + k.curl * v * v * v;
          const along = R.clone().multiplyScalar(Math.sin(th)).addScaledVector(up, Math.cos(th));
          const nrm = R.clone().multiplyScalar(Math.cos(th)).addScaledVector(up, -Math.sin(th));
          const w = k.W * Math.sin(Math.PI * (0.2 + 0.8 * v) * 0.62) * (1 + 0.08 * Math.sin(i * 3.7 + ri));
          // cupped across: edges fold in toward the bloom's centre; outer rims roll out
          const cup = x * x * w * (0.55 - k.curl * 0.35 * v);
          const p = R.clone().multiplyScalar(0.002 + ri * 0.0028).addScaledVector(along, k.L * v).addScaledVector(T, x * w).addScaledVector(nrm, -cup);
          return p.applyQuaternion(tilt).add(top);
        }, PETAL, rings.length > 1 ? ri / (rings.length - 1) : 1);
      }
    });
  }
  return { geo: b.geometry(), H };
}

type Look = { base: THREE.Color; tip: THREE.Color; anther: THREE.Color; leaf: [THREE.Color, THREE.Color]; cupAO: number; filament?: THREE.Color };
const LOOKS: Record<FlowerKind, Look> = {
  lily: { base: new THREE.Color(0.32, 0.4, 0.1), tip: new THREE.Color(0.86, 0.86, 0.8), anther: new THREE.Color(0.5, 0.16, 0.02), leaf: [new THREE.Color(0.03, 0.08, 0.012), new THREE.Color(0.08, 0.16, 0.03)], cupAO: 0.7 },
  whiteRose: { base: new THREE.Color(0.62, 0.58, 0.34), tip: new THREE.Color(0.86, 0.84, 0.78), anther: new THREE.Color(0.6, 0.45, 0.1), leaf: [new THREE.Color(0.02, 0.06, 0.012), new THREE.Color(0.05, 0.11, 0.025)], cupAO: 0.5 },
  spiderLily: { base: new THREE.Color(0.22, 0.0, 0.008), tip: new THREE.Color(0.62, 0.012, 0.03), anther: new THREE.Color(0.45, 0.28, 0.06), filament: new THREE.Color(0.5, 0.01, 0.025), leaf: [new THREE.Color(0.04, 0.09, 0.02), new THREE.Color(0.07, 0.14, 0.03)], cupAO: 0.6 },
  redRose: { base: new THREE.Color(0.025, 0.0, 0.003), tip: new THREE.Color(0.36, 0.006, 0.022), anther: new THREE.Color(0.6, 0.45, 0.1), leaf: [new THREE.Color(0.02, 0.06, 0.012), new THREE.Color(0.05, 0.11, 0.025)], cupAO: 0.35 },
};

/**
 * A field of one kind of flower, built the way the meadow is: every plant is procedural, instanced in
 * camera-centred patches that wrap as you move, in three levels of detail with dithered borders; the
 * GPU places, bends and colours each one. Stems lean and sway in the same rolling gusts as the grass,
 * heads nod, petals glow when the sun is behind them. Plants only grow inside the field's ragged
 * edge, thick in clumps and thinner between.
 */
export function createFlowerField(opts: {
  field: (typeof FIELDS)[number];
  heightTex: THREE.Texture;
  extent: number;
  windDir: V2;
  sunDir: V3;
  sunColor: C3;
  push: V3;
  /** Multiplier on how many plants the field holds. */
  density?: number;
  /** Distances (m) where plants drop to the middle and the far level (default 10, 30). */
  bands?: [number, number];
}) {
  const f = opts.field;
  const isLily = f.kind === 'lily' || f.kind === 'spiderLily';
  // lilies per m², rose bushes per m², inside the field's ragged edge and thick in clumps
  const dens = (isLily ? 6 : 2.6) * (opts.density ?? 1);
  const plants: number[] = [];
  const r = rng(707 + f.x);
  const area = Math.PI * f.r * f.r;
  for (let i = 0; i < area * dens; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * f.r;
    const x = f.x + Math.cos(a) * d;
    const z = f.z + Math.sin(a) * d;
    const edge = d + fbm(x * 0.07, z * 0.07 + 9, 2) * 5;
    const inField = THREE.MathUtils.smoothstep(f.r - edge, 0, 6);
    const n = fbm(x * (isLily ? 0.22 : 0.35), z * (isLily ? 0.22 : 0.35) + 4, 2);
    const clump = isLily ? THREE.MathUtils.smoothstep(n, -0.35, 0.35) * 0.7 + 0.3 : THREE.MathUtils.smoothstep(n, -0.15, 0.3) * 0.85 + 0.15;
    if (r() > inField * clump) continue;
    plants.push(x, z, r(), r());
  }
  const N = plants.length / 4;
  // full plants up close, simpler ones in the middle distance, heads only far away
  const BANDS = [...(opts.bands ?? [10, 30]), f.r + 90];
  const layers = [0, 1, 2].map((q) => layer(q, N, opts));
  const group = new THREE.Group();
  for (const l of layers) group.add(l.mesh);
  const last = new THREE.Vector3(1e9, 0, 0);
  return {
    group,
    plants: N,
    /** Sorts the plants into detail levels by distance; hides the field when it is out of reach. */
    update(cam: THREE.Vector3) {
      if (last.distanceToSquared(cam) < 1) return;
      last.copy(cam);
      const counts = [0, 0, 0];
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(plants[i * 4] - cam.x, plants[i * 4 + 1] - cam.z);
        const q = d < BANDS[0] ? 0 : d < BANDS[1] ? 1 : d < BANDS[2] ? 2 : -1;
        if (q < 0) continue;
        layers[q].seeds.set(plants.slice(i * 4, i * 4 + 4), counts[q] * 4);
        counts[q]++;
      }
      layers.forEach((l, q) => {
        l.geo.instanceCount = counts[q];
        l.attr.needsUpdate = true;
        l.mesh.visible = counts[q] > 0;
      });
    },
  };
}

function layer(q: number, cap: number, o: Parameters<typeof createFlowerField>[0]) {
  const f = o.field;
  const look = LOOKS[f.kind];
  const t = f.kind === 'lily' ? lily(q) : f.kind === 'spiderLily' ? spiderLily(q) : rose(q);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = t.geo.index;
  for (const k of ['position', 'normal', 'info']) geo.setAttribute(k, t.geo.attributes[k]);
  const seeds = new Float32Array(Math.max(cap, 1) * 4);
  const attr = new THREE.InstancedBufferAttribute(seeds, 4);
  attr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('seed', attr);
  geo.instanceCount = 0;

  // seed: world x, z, then two random numbers
  const S = attribute<'vec4'>('seed', 'vec4');
  const h1 = fract(S.z.mul(17.13).add(S.w.mul(3.71)));
  const h2 = fract(S.z.mul(41.7).add(S.w.mul(9.3)));
  const h3 = fract(S.w.mul(23.9).add(S.z.mul(5.1)));
  const info = attribute<'vec4'>('info', 'vec4');

  const xz = S.xy;
  const ground = texture(o.heightTex, xz.add(o.extent).div(o.extent * 2)).level(float(0)).r;

  const sc = mix(0.75, 1.2, S.z).mul(q === 2 ? 1.25 : 1);
  const yaw = h3.mul(6.2832);
  const cy = cos(yaw);
  const sy = sin(yaw);
  const rot = (v: typeof normalGeometry) => vec3(v.x.mul(cy).sub(v.z.mul(sy)), v.y, v.x.mul(sy).add(v.z.mul(cy)));

  // wind as in the meadow, but the stems are stiffer; a lean of their own; parted round the player
  const p = xz.mul(0.035);
  const warp = vec2(mx_noise_float(vec3(p, 7.0)), mx_noise_float(vec3(p, 13.0))).mul(1.6);
  const gust = smoothstep(-0.35, 0.65, mx_noise_float(vec3(p.add(warp).sub(o.windDir.mul(time.mul(0.32))), time.mul(0.04))));
  const nod = sin(time.mul(h1.mul(2.0).add(2.2)).add(h2.mul(30.0))).mul(0.06);
  const windAmt = float(0.08).add(gust.mul(0.32)).add(nod);
  const lean = vec2(sin(h2.mul(19.0)), cos(h2.mul(19.0))).mul(h1.mul(0.18));
  const away = xz.sub(o.push.xz);
  const near = smoothstep(0.9, 0.15, length(away));
  const bend = lean.add(o.windDir.mul(windAmt)).add(normalize(away.add(vec2(1e-4, 0))).mul(near.mul(0.9)));

  const Hs = float(t.H).mul(sc);
  const hN = positionGeometry.y.div(t.H).clamp(0, 1.2);
  // the heads swing on their own, a beat behind the stem: downwind with the gusts, and a slow sway across it
  const across = vec2(o.windDir.y.negate(), o.windDir.x);
  const swing = o.windDir.mul(sin(time.mul(h2.mul(0.8).add(1.5)).add(h1.mul(20.0))).mul(0.05).add(gust.mul(0.07))).add(across.mul(sin(time.mul(h3.mul(0.6).add(1.1)).add(h2.mul(13.0))).mul(0.04)));
  const off = bend.mul(hN.mul(hN)).add(swing.mul(smoothstep(0.65, 1.0, hN))).mul(Hs);
  const local = rot(positionGeometry).mul(sc);
  const root = vec3(xz.x, ground.sub(0.02), xz.y);
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = root.add(local).add(vec3(off.x, dot(off, off).div(Hs.max(0.01)).mul(-0.5), off.y));

  // normals turn with the plant and always face the viewer (petals are seen from both sides)
  const nW = varying(rot(normalGeometry));
  const nn = normalize(nW);
  const nf = nn.mul(sign(dot(nn, cameraPosition.sub(positionWorld))).add(0.001));
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(nf, 0)).xyz);

  const part = info.x;
  const g = info.y;
  const depth = info.z;
  const c = (k: THREE.Color) => vec3(k.r, k.g, k.b);
  const isPetal = step(1.5, part).mul(step(part, 2.5));
  // deep in the cup the petal is darker; toward its rim it catches more light, so each petal reads
  const rim = smoothstep(0.55, 1.0, abs(info.w)).mul(g);
  const midrib = smoothstep(0.35, 0.0, abs(info.w)).mul(smoothstep(0.75, 0.1, g)).mul(f.kind === 'lily' ? 0.5 : 0.0);
  const petal = mix(c(look.base), c(look.tip), smoothstep(0.0, 0.55, g)).mul(mix(look.cupAO, 1.0, depth)).mul(mix(0.86, 1.06, h2)).mul(float(1).add(rim.mul(0.25)));
  const veins = smoothstep(0.75, 1.0, abs(sin(info.w.mul(f.kind === 'spiderLily' ? 9.0 : 23.0)))).mul(smoothstep(0.9, 0.2, g)).mul(0.12);
  const petalC = mix(petal, c(look.base), midrib).mul(float(1).sub(veins));
  const leaf = mix(c(look.leaf[0]), c(look.leaf[1]), h1);
  const stem = c(look.leaf[0]).mul(1.3);
  const anther = mix(look.filament ? c(look.filament) : vec3(0.2, 0.3, 0.06), c(look.anther), step(look.filament ? 0.9 : 0.75, g));
  const col = mix(mix(stem, leaf, step(0.5, part)), mix(petalC, anther, step(2.5, part)), step(1.5, part));
  const groundAO = mix(mix(0.25, 1.0, smoothstep(0.0, 0.45, hN)), float(1), isPetal);
  const colV = varying(col.mul(groundAO));
  const petalV = varying(isPetal);
  mat.colorNode = colV;
  mat.roughnessNode = mix(0.62, 0.48, petalV);
  mat.metalness = 0;
  // light through petals and leaves when looking toward the sun
  translucent(mat, mix(0.25, 0.6, petalV), 2.5, 0.25);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return { mesh, geo, attr, seeds };
}
