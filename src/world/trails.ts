import { noise2 } from './noise';
import { WATER_LEVEL } from './worldgen';

/**
 * The trail network: footpaths from Frostfall Village out to every region and between neighbouring
 * regions. Each trail is routed across the real terrain with A*, so it follows valleys and mountain
 * passes, skirts water and cliffs, and reuses trails already laid (so branches join a shared trunk).
 * Used by tools/bake_world.ts; the result is baked into the world files.
 */

export type Pt = [number, number];

/** Waypoints: the village, then a few places in each region (north is -z). */
export const NODES: Record<string, Pt> = {
  village: [0, 0],
  lakesN: [0, -150],
  meadowS: [0, 170],
  woodEdge: [-200, -40],
  woodHeart: [-390, -70],
  woodSouth: [-330, 110],
  flatsEdge: [200, -40],
  flatsHeart: [390, -70],
  flatsSouth: [330, 110],
  iceMid: [0, -440],
  iceWest: [-320, -410],
  iceEast: [320, -410],
  swampNorth: [-420, 230],
  swampHeart: [-330, 360],
  swampSouth: [-150, 470],
  dunesNorth: [420, 230],
  oasis: [300, 282],
  dunesSouth: [150, 470],
};

export const EDGES: [string, string][] = [
  ['village', 'lakesN'], ['village', 'meadowS'], ['village', 'woodEdge'], ['village', 'flatsEdge'],
  ['woodEdge', 'woodHeart'], ['woodEdge', 'woodSouth'], ['flatsEdge', 'flatsHeart'], ['flatsEdge', 'flatsSouth'],
  ['lakesN', 'iceMid'], ['iceMid', 'iceWest'], ['iceMid', 'iceEast'], ['woodHeart', 'iceWest'], ['flatsHeart', 'iceEast'],
  ['woodSouth', 'swampNorth'], ['swampNorth', 'swampHeart'], ['swampHeart', 'swampSouth'], ['meadowS', 'swampSouth'],
  ['flatsSouth', 'dunesNorth'], ['dunesNorth', 'oasis'], ['oasis', 'dunesSouth'], ['meadowS', 'dunesSouth'],
];

/** Path half-width (m) of the worn strip; the ground frays out to twice that. */
export const TRAIL_HALF_WIDTH = 1.3;

type Grid = { h: Float32Array; n: number; step: number; half: number };

/** A* between two points over a coarse copy of the height grid. `reuse` marks cells already on a trail. */
function route(g: Grid, a: Pt, b: Pt, reuse: Uint8Array): Pt[] {
  const { n, step, half, h } = g;
  const idx = (x: number, z: number) => Math.round((z + half) / step) * n + Math.round((x + half) / step);
  const start = idx(a[0], a[1]);
  const goal = idx(b[0], b[1]);
  const gx = goal % n;
  const gz = Math.floor(goal / n);
  const cost = new Float32Array(n * n).fill(Infinity);
  const from = new Int32Array(n * n).fill(-1);
  const closed = new Uint8Array(n * n);
  // binary heap of [f, index]
  const heap: number[] = [];
  const push = (f: number, k: number) => {
    heap.push(f, k);
    let c = heap.length / 2 - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p * 2] <= heap[c * 2]) break;
      [heap[p * 2], heap[c * 2]] = [heap[c * 2], heap[p * 2]];
      [heap[p * 2 + 1], heap[c * 2 + 1]] = [heap[c * 2 + 1], heap[p * 2 + 1]];
      c = p;
    }
  };
  const pop = () => {
    const k = heap[1];
    const lk = heap.pop()!;
    const lf = heap.pop()!;
    const size = heap.length / 2;
    if (size > 0) {
      // move the last pair to the root and sift it down
      heap[0] = lf;
      heap[1] = lk;
      let c = 0;
      for (;;) {
        const l = c * 2 + 1;
        const r = l + 1;
        let m = c;
        if (l < size && heap[l * 2] < heap[m * 2]) m = l;
        if (r < size && heap[r * 2] < heap[m * 2]) m = r;
        if (m === c) break;
        [heap[m * 2], heap[c * 2]] = [heap[c * 2], heap[m * 2]];
        [heap[m * 2 + 1], heap[c * 2 + 1]] = [heap[c * 2 + 1], heap[m * 2 + 1]];
        c = m;
      }
    }
    return k;
  };
  cost[start] = 0;
  push(0, start);
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (heap.length) {
    const k = pop();
    if (k === goal) break;
    if (closed[k]) continue;
    closed[k] = 1;
    const i = k % n;
    const j = Math.floor(k / n);
    for (const [di, dj] of DIRS) {
      const ii = i + di;
      const jj = j + dj;
      if (ii < 1 || jj < 1 || ii >= n - 1 || jj >= n - 1) continue;
      const kk = jj * n + ii;
      if (closed[kk]) continue;
      const run = Math.hypot(di, dj) * step;
      const y = h[kk];
      const slope = Math.abs(y - h[k]) / run;
      // easy going: flat ground, no water, not too high; existing trails are cheaper still
      let c = run * (1 + slope * 14 + slope * slope * 90);
      if (y < WATER_LEVEL + 0.4) c += run * 30;
      if (y > 70) c += run * (y - 70) * 0.5;
      c *= 0.85 + 0.3 * (noise2(ii * 0.35, jj * 0.35) * 0.5 + 0.5);
      if (reuse[kk]) c *= 0.55;
      const nc = cost[k] + c;
      if (nc < cost[kk]) {
        cost[kk] = nc;
        from[kk] = k;
        push(nc + Math.hypot(ii - gx, jj - gz) * step, kk);
      }
    }
  }
  const out: Pt[] = [];
  for (let k = goal; k !== -1; k = from[k]) {
    out.push([(k % n) * step - half, Math.floor(k / n) * step - half]);
    reuse[k] = 1;
    if (k === start) break;
  }
  return out.reverse();
}

/** Chaikin corner cutting, then a gentle meander so trails don't look ruled. */
function soften(p: Pt[], seed: number): Pt[] {
  let q = p;
  for (let it = 0; it < 3; it++) {
    const r: Pt[] = [q[0]];
    for (let i = 0; i < q.length - 1; i++) {
      const [a, b] = [q[i], q[i + 1]];
      r.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    r.push(q[q.length - 1]);
    q = r;
  }
  return q.map(([x, z], i) => {
    const w = Math.min(1, i / 20, (q.length - 1 - i) / 20);
    return [x + noise2(x * 0.05 + seed, z * 0.05) * 2.2 * w, z + noise2(x * 0.05, z * 0.05 + seed) * 2.2 * w] as Pt;
  });
}

/** Route every edge of the network over a height grid (`h`, n x n, `step` m apart, centred on 0). */
export function buildTrails(h: Float32Array, n: number, step: number, half: number): Pt[][] {
  // route on a 4 m grid: plenty for path shape, quick to search
  const k = Math.max(1, Math.round(4 / step));
  const m = Math.floor((n - 1) / k) + 1;
  const coarse = new Float32Array(m * m);
  for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) coarse[j * m + i] = h[j * k * n + i * k];
  const grid: Grid = { h: coarse, n: m, step: step * k, half };
  const reuse = new Uint8Array(m * m);
  return EDGES.map(([a, b], e) => soften(route(grid, NODES[a], NODES[b], reuse), e * 7.3));
}

/**
 * Distance (m) from every cell of a grid to the nearest trail centreline, capped at `cap`.
 * Grid is `size` x `size`, `step` m apart, centred on 0.
 */
export function trailDistance(trails: Pt[][], size: number, step: number, half: number, cap = 25): Float32Array {
  const d = new Float32Array(size * size).fill(cap);
  const r = Math.ceil(cap / step);
  for (const t of trails)
    for (let s = 0; s < t.length - 1; s++) {
      const [ax, az] = t[s];
      const [bx, bz] = t[s + 1];
      const vx = bx - ax;
      const vz = bz - az;
      const len2 = vx * vx + vz * vz || 1;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) + half) / step) - r);
      const i1 = Math.min(size - 1, Math.ceil((Math.max(ax, bx) + half) / step) + r);
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) + half) / step) - r);
      const j1 = Math.min(size - 1, Math.ceil((Math.max(az, bz) + half) / step) + r);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const px = i * step - half;
          const pz = j * step - half;
          const u = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
          const dist = Math.hypot(px - ax - vx * u, pz - az - vz * u);
          const k = j * size + i;
          if (dist < d[k]) d[k] = dist;
        }
    }
  return d;
}

/**
 * Carve trail beds into the height grid: across the path the ground levels out to the height of the
 * centreline (smoothed along the trail), so paths cut a little shelf into hillsides.
 */
export function carveTrails(h: Float32Array, n: number, step: number, half: number, trails: Pt[][]) {
  const sample = (x: number, z: number) => {
    const i = Math.min(n - 1, Math.max(0, Math.round((x + half) / step)));
    const j = Math.min(n - 1, Math.max(0, Math.round((z + half) / step)));
    return h[j * n + i];
  };
  const reach = TRAIL_HALF_WIDTH * 2.6;
  for (const t of trails) {
    // centreline heights, smoothed along the trail
    const raw = t.map(([x, z]) => sample(x, z));
    const bed = raw.map((_, i) => {
      let s = 0;
      let c = 0;
      for (let k = Math.max(0, i - 6); k <= Math.min(raw.length - 1, i + 6); k++) {
        s += raw[k];
        c++;
      }
      return s / c;
    });
    for (let s = 0; s < t.length - 1; s++) {
      const [ax, az] = t[s];
      const [bx, bz] = t[s + 1];
      const vx = bx - ax;
      const vz = bz - az;
      const len2 = vx * vx + vz * vz || 1;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - reach + half) / step));
      const i1 = Math.min(n - 1, Math.ceil((Math.max(ax, bx) + reach + half) / step));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - reach + half) / step));
      const j1 = Math.min(n - 1, Math.ceil((Math.max(az, bz) + reach + half) / step));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const px = i * step - half;
          const pz = j * step - half;
          const u = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
          const dist = Math.hypot(px - ax - vx * u, pz - az - vz * u);
          if (dist > reach) continue;
          const target = bed[s] * (1 - u) + bed[s + 1] * u;
          const w = 1 - Math.min(1, Math.max(0, (dist - TRAIL_HALF_WIDTH) / (reach - TRAIL_HALF_WIDTH)));
          const k = j * n + i;
          // where a trail has to cross water it becomes a low causeway just above the surface
          h[k] += (Math.max(target, WATER_LEVEL + 0.25) - h[k]) * w * w * 0.85;
        }
    }
  }
}
