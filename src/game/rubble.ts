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

const seeded = (seed: number) => {
  let k = (seed * 7919 + 104729) % 233280;
  return () => (k = (k * 9301 + 49297) % 233280) / 233280;
};

/** Move each box corner by the same amount on every face that shares it, so the block stays closed. */
function jitter(geo: THREE.BufferGeometry, r: () => number, amount: number) {
  const p = geo.getAttribute('position');
  const moved = new Map<string, THREE.Vector3>();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const key = `${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)}`;
    let m = moved.get(key);
    if (!m) moved.set(key, (m = new THREE.Vector3((r() - 0.5) * amount, (r() - 0.5) * amount, (r() - 0.5) * amount)));
    p.setXYZ(i, v.x + m.x, v.y + m.y, v.z + m.z);
  }
}

/**
 * A broken slab: a box knocked out of true, wider and longer than it is tall, so it lands and lies
 * on a flat face. Its faces keep their own UVs, for a brick or stone texture.
 */
export function blockGeometry(seed: number) {
  const r = seeded(seed);
  const geo = new THREE.BoxGeometry(2, 2, 2);
  jitter(geo, r, 0.45);
  geo.scale(0.8 + r() * 0.45, 0.35 + r() * 0.3, 0.7 + r() * 0.45);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** A block of ground torn up whole: grass on its top face, bare earth down its sides and under it. */
export function sodGeometry(seed: number) {
  const geo = blockGeometry(seed);
  const n = geo.getAttribute('normal');
  const c = new Float32Array(n.count * 3);
  const grass = new THREE.Color(0x4c7a2e);
  const earth = new THREE.Color(0x5c4430);
  for (let i = 0; i < n.count; i++) (n.getY(i) > 0.5 ? grass : earth).toArray(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

/** A broken plank or beam: long, thin, its ends knocked crooked. */
export function plankGeometry(seed: number) {
  const r = seeded(seed + 50);
  const geo = new THREE.BoxGeometry(0.5 + r() * 0.3, 0.22, 2.4 + r() * 0.8);
  jitter(geo, r, 0.12);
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

/** A splinter of stone: a long, sharp-ended wedge, the kind that breaks off a struck rock. */
export function shardGeometry(seed: number) {
  const r = seeded(seed + 70);
  const geo = new THREE.OctahedronGeometry(1, 0);
  jitter(geo, r, 0.3);
  geo.scale(0.3 + r() * 0.15, 0.22 + r() * 0.12, 1 + r() * 0.45);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** A length of trunk snapped off at both ends: bark round it, bright torn wood where it broke. */
export function logGeometry(seed: number) {
  const r = seeded(seed + 90);
  const geo = new THREE.CylinderGeometry(0.5, 0.55, 2.2 + r() * 0.8, 7, 1).rotateX(Math.PI / 2);
  jitter(geo, r, 0.16);
  geo.computeVertexNormals();
  const n = geo.getAttribute('normal');
  const c = new Float32Array(n.count * 3);
  const bark = new THREE.Color(0x4a3322);
  const fresh = new THREE.Color(0xd9b77a);
  for (let i = 0; i < n.count; i++) (Math.abs(n.getZ(i)) > 0.6 ? fresh : bark).toArray(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  geo.computeBoundingSphere();
  return geo;
}

/** A splinter of wood: thin, tapering to a point, a little crooked. */
export function splinterGeometry(seed: number) {
  const r = seeded(seed + 110);
  const geo = new THREE.CylinderGeometry(0.012, 0.07 + r() * 0.03, 2, 4, 1).rotateX(Math.PI / 2);
  jitter(geo, r, 0.04);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}
