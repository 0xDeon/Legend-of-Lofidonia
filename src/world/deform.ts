/**
 * Ground that can be torn up while you play: a grid of height changes (1 m cells) laid over the baked
 * valley. Craters sink a bowl and throw up a rim; trenches cut a channel along a line. Dry land is
 * never dug below FLOOR (so no water shows in a dry hole), and ground near the river and lake is left
 * alone (their beds, water and fish are built once from the original heights).
 */

export const FLOOR = 0.6;
const EXTENT = 360;
const CELL = 1;
const N = (EXTENT * 2) / CELL + 1;

export type Box = { x0: number; z0: number; x1: number; z1: number };

export function createDeform(base: (x: number, z: number) => number, riverDist: (x: number, z: number) => number) {
  const off = new Float32Array(N * N);
  const listeners = new Set<(b: Box) => void>();
  let touched = false;

  const idx = (i: number, j: number) => j * N + i;
  const offsetAt = (x: number, z: number) => {
    if (!touched) return 0;
    const fx = (x + EXTENT) / CELL;
    const fz = (z + EXTENT) / CELL;
    if (fx < 0 || fz < 0 || fx >= N - 1 || fz >= N - 1) return 0;
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const a = off[idx(i, j)] + (off[idx(i + 1, j)] - off[idx(i, j)]) * tx;
    const b = off[idx(i, j + 1)] + (off[idx(i + 1, j + 1)] - off[idx(i, j + 1)]) * tx;
    return a + (b - a) * tz;
  };

  /**
   * Apply `shape(x, z)` (metres up or down) over a box of the grid. `carve`: cut down to the shape
   * rather than adding to what is there, so going over the same line again changes nothing.
   */
  function apply(x0: number, z0: number, x1: number, z1: number, shape: (x: number, z: number) => number, carve = false) {
    const i0 = Math.max(0, Math.floor((x0 + EXTENT) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((x1 + EXTENT) / CELL));
    const j0 = Math.max(0, Math.floor((z0 + EXTENT) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((z1 + EXTENT) / CELL));
    let any = false;
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = i * CELL - EXTENT;
        const z = j * CELL - EXTENT;
        const dh = shape(x, z);
        if (!dh) continue;
        const b = base(x, z);
        if (b < FLOOR + 0.4 || riverDist(x, z) < 3) continue;
        const k = idx(i, j);
        const next = !carve ? off[k] + dh : dh < 0 ? Math.min(off[k], dh) : off[k] >= 0 ? Math.max(off[k], dh) : off[k];
        off[k] = Math.max(FLOOR + 0.001 - b, next);
        any = true;
      }
    if (!any) return;
    touched = true;
    const box = { x0: i0 * CELL - EXTENT, z0: j0 * CELL - EXTENT, x1: i1 * CELL - EXTENT, z1: j1 * CELL - EXTENT };
    for (const f of listeners) f(box);
  }

  /** Bowl `depth` deep, `r` across the middle, with a rim of thrown-up earth. */
  const bowl = (d: number, r: number, depth: number) => {
    if (d < r) return -depth * (1 - (d / r) ** 2);
    const rim = r * 0.4;
    if (d < r + rim) return depth * 0.3 * Math.sin((Math.PI * (d - r)) / rim);
    return 0;
  };

  return {
    height: (x: number, z: number) => base(x, z) + offsetAt(x, z),
    offsetAt,
    crater(x: number, z: number, r: number, depth: number) {
      const R = r * 1.4 + CELL;
      apply(x - R, z - R, x + R, z + R, (px, pz) => bowl(Math.hypot(px - x, pz - z), r, depth));
    },
    /** A channel `w` either side of the line from a to b, `depth` deep, rounded at the ends. */
    trench(ax: number, az: number, bx: number, bz: number, w: number, depth: number) {
      const R = w * 1.4 + CELL;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      apply(Math.min(ax, bx) - R, Math.min(az, bz) - R, Math.max(ax, bx) + R, Math.max(az, bz) + R, (px, pz) => {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
        return bowl(Math.hypot(ax + dx * t - px, az + dz * t - pz), w, depth);
      }, true);
    },
    onChange(f: (b: Box) => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}

export type Deform = ReturnType<typeof createDeform>;
