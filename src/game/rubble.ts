import * as THREE from 'three/webgpu';

/**
 * A broken lump of earth or stone: a ball of facets pushed in and out at random, sliced flat on a
 * side or two like a fractured face, and stretched into a slab, shard or clod. Each seed gives a
 * different shape; flying chunks pick from a few so no two piles look stamped out.
 */
export function rubbleGeometry(seed: number) {
  let k = (seed * 7919 + 104729) % 233280;
  const r = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
  const geo = new THREE.IcosahedronGeometry(1, 1);
  const p = geo.getAttribute('position');
  // the same corner shared by several faces must move the same way, or the lump splits open
  const bump = new Map<string, number>();
  const cuts = Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
    const n = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    return { n, d: 0.35 + r() * 0.35 };
  });
  const stretch = new THREE.Vector3(0.75 + r() * 0.5, 0.45 + r() * 0.5, 0.6 + r() * 0.55);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let b = bump.get(key);
    if (b === undefined) bump.set(key, (b = 0.62 + r() * 0.55));
    v.multiplyScalar(b);
    for (const c of cuts) {
      const out = v.dot(c.n) - c.d;
      if (out > 0) v.addScaledVector(c.n, -out);
    }
    v.multiply(stretch);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * How big one piece of rubble is, for a blast that throws pieces of about `lo`..`hi` metres: most
 * are grit and stones smaller than that, some are fist to head sized, and now and then a slab or
 * boulder several times `hi` comes out.
 */
export function rubbleSize(lo: number, hi: number, r = Math.random) {
  const u = r();
  if (u < 0.045) return hi * (2 + r() * 2.5);
  if (u < 0.16) return hi * (1 + r() * 1);
  return lo * 0.15 + (hi - lo * 0.15) * r() ** 2.4;
}
