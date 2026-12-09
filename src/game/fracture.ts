import * as THREE from 'three/webgpu';

/**
 * Breaking real meshes into pieces. Each piece is a new geometry that shares the original's vertex
 * buffers and keeps only some of its triangles, so a broken tree or house still uses its own
 * materials and costs no copy of its vertices.
 */

function indexOf(geo: THREE.BufferGeometry) {
  if (geo.index) return geo.index.array as ArrayLike<number>;
  return Array.from({ length: geo.attributes.position.count }, (_, i) => i);
}

/** A geometry with the original's attributes and only these triangles. */
export function subset(geo: THREE.BufferGeometry, tris: number[]) {
  const out = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(geo.attributes)) out.setAttribute(name, attr);
  out.setIndex(tris);
  out.computeBoundingSphere();
  return out;
}

/** Split at height `y` (in the geometry's own space): triangles whose middle is above, and below. */
export function splitByHeight(geo: THREE.BufferGeometry, y: number) {
  const idx = indexOf(geo);
  const pos = geo.attributes.position;
  const above: number[] = [];
  const below: number[] = [];
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    const my = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
    (my > y ? above : below).push(a, b, c);
  }
  return { above: subset(geo, above), below: subset(geo, below) };
}

export type Chunk = { geo: THREE.BufferGeometry; centre: THREE.Vector3; radius: number };

/**
 * Break a mesh into chunks on a grid of `cell`-sized boxes (in the geometry's own space): each
 * triangle goes with the box its middle falls in. `scale` turns geometry units into metres for the
 * radius.
 */
export function splitByGrid(geo: THREE.BufferGeometry, cell: number, scale = 1) {
  const idx = indexOf(geo);
  const pos = geo.attributes.position;
  const bins = new Map<string, { tris: number[]; sum: THREE.Vector3; n: number }>();
  const p = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t];
    const b = idx[t + 1];
    const c = idx[t + 2];
    p.set(pos.getX(a) + pos.getX(b) + pos.getX(c), pos.getY(a) + pos.getY(b) + pos.getY(c), pos.getZ(a) + pos.getZ(b) + pos.getZ(c)).divideScalar(3);
    const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)},${Math.floor(p.z / cell)}`;
    let bin = bins.get(key);
    if (!bin) bins.set(key, (bin = { tris: [], sum: new THREE.Vector3(), n: 0 }));
    bin.tris.push(a, b, c);
    bin.sum.add(p);
    bin.n++;
  }
  const out: Chunk[] = [];
  for (const bin of bins.values()) {
    const g = subset(geo, bin.tris);
    const centre = bin.sum.divideScalar(bin.n);
    let r = 0;
    for (const i of bin.tris) r = Math.max(r, p.fromBufferAttribute(pos, i).distanceTo(centre));
    out.push({ geo: g, centre, radius: Math.max(0.05, r * scale) });
  }
  return out;
}
