/** An animal's body as a box: centred on x, z, standing on `ground`, `l` long along its heading `yaw`. */
export type Body = { x: number; z: number; ground: number; yaw: number; w: number; h: number; l: number };
type P = { x: number; y: number; z: number };

/**
 * Where the straight line a→b first enters `body`, as a fraction 0..1 of the way from a to b,
 * or -1 if it never does. Used for arrows (one frame's flight) and for the aiming ray.
 */
export function enterBody(a: P, b: P, body: Body): number {
  const s = Math.sin(body.yaw);
  const c = Math.cos(body.yaw);
  // into the animal's own frame: x across, y up from the ground, z along its heading
  const local = (p: P): [number, number, number] => {
    const dx = p.x - body.x;
    const dz = p.z - body.z;
    return [dx * c - dz * s, p.y - body.ground, dx * s + dz * c];
  };
  const p = local(a);
  const q = local(b);
  const lo = [-body.w / 2, 0, -body.l / 2];
  const hi = [body.w / 2, body.h, body.l / 2];
  let t0 = 0;
  let t1 = 1;
  for (let k = 0; k < 3; k++) {
    const d = q[k] - p[k];
    if (Math.abs(d) < 1e-12) {
      if (p[k] < lo[k] || p[k] > hi[k]) return -1;
      continue;
    }
    let u = (lo[k] - p[k]) / d;
    let v = (hi[k] - p[k]) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
    if (t0 > t1) return -1;
  }
  return t0;
}
