import * as THREE from 'three/webgpu';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';

/**
 * Broken pieces, each made the way a real break makes them: a scatter of random points wrapped in a
 * hull, then cut through once or twice at random angles where it split off. No two seeds give the
 * same piece, and none of them is a box, a ball or any regular solid.
 */

const seeded = (seed: number) => {
  let k = (seed * 7919 + 104729) % 233280;
  return () => (k = (k * 9301 + 49297) % 233280) / 233280;
};

type Fragment = {
  /** Half-size along x, y, z (before the random spread). */
  size: [number, number, number];
  /** How many points the hull is wrapped round: fewer is sharper and plainer. */
  points: number;
  /** Fracture planes sliced through it. */
  cuts: number;
  /** Narrower at both ends of z (splinters, shards). */
  taper?: number;
  /** Sheared flat this far up (share of its height): the face that was the ground's surface. */
  top?: number;
};

function fragment(r: () => number, f: Fragment) {
  const pts: THREE.Vector3[] = [];
  const [sx, sy, sz] = f.size;
  for (let i = 0; i < f.points; i++) {
    const v = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1);
    if (v.lengthSq() > 1) v.normalize();
    v.multiplyScalar(0.55 + r() * 0.45);
    const t = f.taper ? 1 - f.taper * Math.abs(v.z) : 1;
    pts.push(new THREE.Vector3(v.x * sx * t, v.y * sy * t, v.z * sz));
  }
  for (let c = 0; c < f.cuts; c++) {
    const n = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    const d = 0.25 + r() * 0.35;
    const reach = Math.abs(n.x) * sx + Math.abs(n.y) * sy + Math.abs(n.z) * sz;
    for (const p of pts) {
      const out = p.dot(n) - d * reach;
      if (out > 0) p.addScaledVector(n, -out);
    }
  }
  if (f.top !== undefined) for (const p of pts) p.y = Math.min(p.y, f.top * sy);
  const geo = new ConvexGeometry(pts);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo as unknown as THREE.BufferGeometry;
}

/** Paint each face by which way it looks: `up` on faces looking up, `rest` on the others. */
function paint(geo: THREE.BufferGeometry, test: (n: THREE.Vector3) => boolean, yes: number, no: number) {
  const nrm = geo.getAttribute('normal');
  const c = new Float32Array(nrm.count * 3);
  const a = new THREE.Color(yes);
  const b = new THREE.Color(no);
  const n = new THREE.Vector3();
  for (let i = 0; i < nrm.count; i++) (test(n.fromBufferAttribute(nrm, i)) ? a : b).toArray(c, i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

/** A broken lump of earth or stone, roughly a unit across. */
export function rubbleGeometry(seed: number) {
  const r = seeded(seed);
  return fragment(r, { size: [0.8 + r() * 0.4, 0.5 + r() * 0.45, 0.65 + r() * 0.5], points: 9 + Math.floor(r() * 10), cuts: 1 + Math.floor(r() * 3) });
}

/** A splinter of stone: long, flat-faced and sharp, the kind that breaks off a struck rock. */
export function shardGeometry(seed: number) {
  const r = seeded(seed + 70);
  return fragment(r, { size: [0.3 + r() * 0.2, 0.2 + r() * 0.15, 1 + r() * 0.5], points: 7 + Math.floor(r() * 5), cuts: 1 + Math.floor(r() * 2), taper: 0.6 });
}

/** A clod of ground torn up whole: grass on whatever faces look up, bare earth everywhere else. */
export function sodGeometry(seed: number) {
  const r = seeded(seed);
  const geo = fragment(r, { size: [0.9 + r() * 0.3, 0.4 + r() * 0.2, 0.8 + r() * 0.35], points: 12 + Math.floor(r() * 8), cuts: 1, top: 0.45 });
  return paint(geo, (n) => n.y > 0.5, 0x4c7a2e, 0x5c4430);
}

/** A broken board: long and thin, its ends snapped off crooked. */
export function plankGeometry(seed: number) {
  const r = seeded(seed + 50);
  return fragment(r, { size: [0.3 + r() * 0.15, 0.11, 1.3 + r() * 0.4], points: 14 + Math.floor(r() * 6), cuts: 1 });
}

/** A length of trunk snapped off at both ends: bark round it, bright torn wood where it broke. */
export function logGeometry(seed: number) {
  const r = seeded(seed + 90);
  const pts: THREE.Vector3[] = [];
  const len = 1.1 + r() * 0.4;
  const sides = 6 + Math.floor(r() * 4);
  for (const end of [-1, 1])
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2 + r() * 0.5;
      const rad = 0.45 + r() * 0.12;
      // a snapped end: the break runs ragged across the trunk, not square
      pts.push(new THREE.Vector3(Math.cos(a) * rad, Math.sin(a) * rad, end * (len + (r() - 0.5) * 0.35)));
    }
  for (let i = 0; i < sides; i++) {
    const a = r() * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * 0.52, Math.sin(a) * 0.52, (r() - 0.5) * len * 1.6));
  }
  const geo = new ConvexGeometry(pts) as unknown as THREE.BufferGeometry;
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return paint(geo, (n) => Math.abs(n.z) > 0.6, 0xd9b77a, 0x4a3322);
}

/** A splinter of wood: thin, coming to a point at both ends, a little crooked. */
export function splinterGeometry(seed: number) {
  const r = seeded(seed + 110);
  return fragment(r, { size: [0.06 + r() * 0.03, 0.04, 1], points: 8, cuts: 0, taper: 0.85 });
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
