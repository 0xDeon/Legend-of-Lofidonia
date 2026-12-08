/**
 * Ground that can be torn up while you play: a grid of height changes (2 m cells, on the same points
 * as the terrain mesh, so what you walk on is what you see) laid over the baked
 * valley. Craters sink a bowl and throw up a rim; trenches cut a channel along a line. Dry land is
 * never dug below FLOOR (so no water shows in a dry hole), and ground near the river and lake is left
 * alone (their beds, water and fish are built once from the original heights).
 */

export const FLOOR = 0.6;
/** Seconds torn ground is left alone before it starts to mend. */
export const MEND_AFTER = 300;
/** How fast it mends once it starts: the time to close about two thirds of the way. */
const MEND_RATE = 6;
const EXTENT = 360;
const CELL = 2;
const N = (EXTENT * 2) / CELL + 1;

export type Box = { x0: number; z0: number; x1: number; z1: number };

export function createDeform(base: (x: number, z: number) => number, riverDist: (x: number, z: number) => number) {
  const off = new Float32Array(N * N);
  const listeners = new Set<(b: Box) => void>();
  const mendListeners = new Set<(b: Box, k: number) => void>();
  /** When each cell was last torn. */
  const when = new Float32Array(N * N);
  /** Boxes (in cells) holding torn ground still to mend. */
  const regions: { i0: number; i1: number; j0: number; j1: number }[] = [];
  let now = 0;
  let touched = false;
  /** Ground nothing may tear up (under a fixed landmark that must not be left floating). */
  const kept: { x: number; z: number; r: number }[] = [];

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
        if (kept.some((c) => (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r)) continue;
        const k = idx(i, j);
        const next = !carve ? off[k] + dh : dh < 0 ? Math.min(off[k], dh) : off[k] >= 0 ? Math.max(off[k], dh) : off[k];
        off[k] = Math.max(FLOOR + 0.001 - b, next);
        when[k] = now;
        any = true;
      }
    if (!any) return;
    touched = true;
    const hit = regions.find((r) => r.i0 <= i1 && r.i1 >= i0 && r.j0 <= j1 && r.j1 >= j0);
    if (hit) {
      hit.i0 = Math.min(hit.i0, i0);
      hit.i1 = Math.max(hit.i1, i1);
      hit.j0 = Math.min(hit.j0, j0);
      hit.j1 = Math.max(hit.j1, j1);
    } else regions.push({ i0, i1, j0, j1 });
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
    /** Never tear up the ground within r of x, z. */
    protect(x: number, z: number, r: number) {
      kept.push({ x, z, r });
    },
    crater(x: number, z: number, r: number, depth: number) {
      const R = r * 1.4 + CELL;
      apply(x - R, z - R, x + R, z + R, (px, pz) => bowl(Math.hypot(px - x, pz - z), r, depth));
    },
    /**
     * A crater torn out unevenly: a bowl with its floor and walls heaved into random lumps and hollows
     * of every size, so no two look alike and nothing in it is straight or pointed.
     */
    shatter(x: number, z: number, r: number, depth: number, rand: () => number = Math.random) {
      const R = r * 1.4 + CELL;
      const n = Math.max(6, Math.min(60, Math.round((r * r) / 4)));
      const lumps = Array.from({ length: n }, () => {
        const a = rand() * Math.PI * 2;
        const d = Math.sqrt(rand()) * r;
        const s = Math.max(2.5, r * (0.15 + rand() * 0.3));
        return { x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, h: (rand() - 0.5) * Math.min(depth, 4) * 2, k: 1 / (s * s) };
      });
      apply(x - R, z - R, x + R, z + R, (px, pz) => {
        const d = Math.hypot(px - x, pz - z);
        let h = bowl(d, r, depth);
        const fade = Math.max(0, 1 - d / (r * 1.35));
        if (fade) for (const l of lumps) h += fade * l.h * Math.exp(-((px - l.x) ** 2 + (pz - l.z) ** 2) * l.k);
        return h;
      });
    },
    /**
     * A channel `w` either side of the line from a to b, `depth` deep, rounded at the ends. `start`:
     * nothing behind this point (along the line) is dug, so whoever made it keeps their footing.
     */
    trench(ax: number, az: number, bx: number, bz: number, w: number, depth: number, start?: { x: number; z: number }) {
      const R = w * 1.4 + CELL;
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      apply(Math.min(ax, bx) - R, Math.min(az, bz) - R, Math.max(ax, bx) + R, Math.max(az, bz) + R, (px, pz) => {
        if (start && (px - start.x) * dx + (pz - start.z) * dz < CELL * Math.sqrt(l2)) return 0;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
        return bowl(Math.hypot(ax + dx * t - px, az + dz * t - pz), w, depth);
      }, true);
    },
    /**
     * Let time pass to `t` (`dt` since the last call): ground torn more than MEND_AFTER seconds ago
     * eases back to how it was. Mended boxes are told to onChange (to redraw) and onHeal.
     */
    heal(t: number, dt: number) {
      now = t;
      const k = 1 - Math.exp(-dt / MEND_RATE);
      for (let r = regions.length - 1; r >= 0; r--) {
        const g = regions[r];
        let left = false;
        let moved = false;
        for (let j = g.j0; j <= g.j1; j++)
          for (let i = g.i0; i <= g.i1; i++) {
            const c = idx(i, j);
            if (!off[c]) continue;
            if (t - when[c] < MEND_AFTER) {
              left = true;
              continue;
            }
            off[c] -= off[c] * k;
            if (Math.abs(off[c]) < 0.005) off[c] = 0;
            else left = true;
            moved = true;
          }
        if (!left) regions.splice(r, 1);
        if (!moved) continue;
        const box = { x0: g.i0 * CELL - EXTENT, z0: g.j0 * CELL - EXTENT, x1: g.i1 * CELL - EXTENT, z1: g.j1 * CELL - EXTENT };
        for (const f of listeners) f(box);
        for (const f of mendListeners) f(box, k);
      }
    },
    onHeal(f: (b: Box, k: number) => void) {
      mendListeners.add(f);
      return () => mendListeners.delete(f);
    },
    onChange(f: (b: Box) => void) {
      listeners.add(f);
      return () => listeners.delete(f);
    },
  };
}

export type Deform = ReturnType<typeof createDeform>;
