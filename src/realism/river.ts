import * as THREE from 'three/webgpu';

/**
 * The valley's river and its lake. Water stands at the world's water level (0); the land is carved
 * down to a bed below it. The river rises at a spring in the north-east foothills, passes east of
 * the village, widens into a deep, clear lake near where the player starts, and runs on west into
 * the marsh.
 */
export const WATER_Y = 0;

/** Centreline control points (x, z), downstream order, and the half-width (m) at each. */
const COURSE: [number, number, number][] = [
  [92, -140, 3],
  [86, -112, 5],
  [72, -70, 6],
  [60, -40, 7],
  [44, 8, 8],
  [32, 46, 10],
  [22, 96, 10],
  [6, 132, 9],
  [-40, 160, 9],
  [-100, 150, 10],
  [-160, 120, 11],
  [-215, 60, 12],
];
const RIVER_DEPTH = 4.5;
/** The deep lake: a bowl with a flat floor, where the wreck lies. */
export const LAKE = { x: 30, z: 70, r: 27, depth: 16 };

const BANK_SLOPE = 0.45;
const BANK_TOP = 0.4;

type Seg = { ax: number; az: number; bx: number; bz: number; wa: number; wb: number };

/** The course as short straight pieces, from a Catmull-Rom curve through the control points. */
function segments(): Seg[] {
  const pts: [number, number, number][] = [];
  const P = (i: number) => COURSE[Math.max(0, Math.min(COURSE.length - 1, i))];
  for (let i = 0; i < COURSE.length - 1; i++) {
    const [p0, p1, p2, p3] = [P(i - 1), P(i), P(i + 1), P(i + 2)];
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const n = Math.max(2, Math.ceil(len / 3));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const t2 = t * t;
      const t3 = t2 * t;
      const cr = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      pts.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), p1[2] + (p2[2] - p1[2]) * t]);
    }
  }
  pts.push(COURSE[COURSE.length - 1]);
  const out: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i++) out.push({ ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], wa: pts[i][2], wb: pts[i + 1][2] });
  return out;
}

const SEGS = segments();

/** Distance (m) from (x, z) to the river's centreline, the half-width there, and how far downstream (0..1). */
export function riverNear(x: number, z: number) {
  let best = Infinity;
  let w = 0;
  let along = 0;
  for (let i = 0; i < SEGS.length; i++) {
    const s = SEGS[i];
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const l2 = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / l2));
    const px = s.ax + dx * t - x;
    const pz = s.az + dz * t - z;
    const d = px * px + pz * pz;
    if (d < best) {
      best = d;
      w = s.wa + (s.wb - s.wa) * t;
      along = (i + t) / SEGS.length;
    }
  }
  return { d: Math.sqrt(best), w, along };
}

/** The highest the land may stand at distance `d` from a channel of half-width `w` and depth `depth`. */
function profile(d: number, w: number, depth: number) {
  if (d >= w) return BANK_TOP + (d - w) * BANK_SLOPE;
  const k = 1 - (d / w) ** 2;
  return BANK_TOP - (depth + BANK_TOP) * Math.min(1, k * 1.6);
}

/** Furthest from the centreline (m) the river's banks can reach. */
const REACH = 60;
/**
 * The pieces of the course near each 16 m cell, so a height lookup only measures those: the land
 * is sampled hundreds of thousands of times while the valley is built.
 */
const CELL = 16;
const EXT = 320;
const NC = Math.ceil((EXT * 2) / CELL);
const buckets: (Seg[] | null)[] = new Array(NC * NC).fill(null);
for (let j = 0; j < NC; j++)
  for (let i = 0; i < NC; i++) {
    const cx = -EXT + (i + 0.5) * CELL;
    const cz = -EXT + (j + 0.5) * CELL;
    const near = SEGS.filter((s) => {
      const dx = s.bx - s.ax;
      const dz = s.bz - s.az;
      const t = Math.max(0, Math.min(1, ((cx - s.ax) * dx + (cz - s.az) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(s.ax + dx * t - cx, s.az + dz * t - cz) < REACH + CELL;
    });
    if (near.length) buckets[j * NC + i] = near;
  }

function nearInBucket(x: number, z: number) {
  const i = Math.floor((x + EXT) / CELL);
  const j = Math.floor((z + EXT) / CELL);
  if (i < 0 || j < 0 || i >= NC || j >= NC) return null;
  const list = buckets[j * NC + i];
  if (!list) return null;
  let best = Infinity;
  let w = 0;
  for (const s of list) {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz)));
    const px = s.ax + dx * t - x;
    const pz = s.az + dz * t - z;
    const d = px * px + pz * pz;
    if (d < best) {
      best = d;
      w = s.wa + (s.wb - s.wa) * t;
    }
  }
  return { d: Math.sqrt(best), w };
}

export function carve(x: number, z: number, h: number) {
  const ld = Math.hypot(x - LAKE.x, z - LAKE.z);
  let y = Math.min(h, profile(ld, LAKE.r, LAKE.depth));
  const r = nearInBucket(x, z);
  if (r && r.d < REACH) y = Math.min(y, profile(r.d, r.w, RIVER_DEPTH));
  return y;
}

/** How deep the water is at (x, z), given the ground height there (0 on dry land). */
export const waterDepth = (ground: number) => Math.max(0, WATER_Y - ground);

/**
 * The river and lake surface as world-space quads at WATER_Y, kept to the cells where the ground
 * dips below it; the banks hide the square edges.
 */
export function waterGeometry(heightAt: (x: number, z: number) => number, cell = 4) {
  let x0 = LAKE.x - LAKE.r, x1 = LAKE.x + LAKE.r, z0 = LAKE.z - LAKE.r, z1 = LAKE.z + LAKE.r;
  for (const [x, z, w] of COURSE) {
    x0 = Math.min(x0, x - w - 8); x1 = Math.max(x1, x + w + 8);
    z0 = Math.min(z0, z - w - 8); z1 = Math.max(z1, z + w + 8);
  }
  const nx = Math.ceil((x1 - x0) / cell);
  const nz = Math.ceil((z1 - z0) / cell);
  const h = new Float32Array((nx + 1) * (nz + 1));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) h[j * (nx + 1) + i] = heightAt(x0 + i * cell, z0 + j * cell);
  const pos: number[] = [];
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      if (Math.min(h[a], h[a + 1], h[a + nx + 1], h[a + nx + 2]) > WATER_Y + 0.1) continue;
      const xa = x0 + i * cell, xb = xa + cell, za = z0 + j * cell, zb = za + cell;
      pos.push(xa, 0, za, xa, 0, zb, xb, 0, za, xb, 0, za, xa, 0, zb, xb, 0, zb);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.computeBoundingSphere();
  return { geometry: g, x: (x0 + x1) / 2, z: (z0 + z1) / 2, width: x1 - x0, depth: z1 - z0 };
}
