import * as THREE from 'three/webgpu';
import { splitByGrid, splitByHeight } from './fracture';

const tall = () => new THREE.BoxGeometry(1, 10, 1, 1, 20, 1);
const tris = (g: THREE.BufferGeometry) => g.index!.count / 3;
/** The box round the triangles a piece keeps (three's own box spans every shared vertex). */
const boxOf = (g: THREE.BufferGeometry) => {
  const b = new THREE.Box3();
  const p = new THREE.Vector3();
  for (const i of g.index!.array) b.expandByPoint(p.fromBufferAttribute(g.attributes.position, i));
  return b;
};

test('a cut at a height splits a mesh into the part above and the part below, losing nothing', () => {
  const g = tall();
  const { above, below } = splitByHeight(g, 2);
  expect(tris(above)).toBeGreaterThan(0);
  expect(tris(below)).toBeGreaterThan(0);
  expect(tris(above) + tris(below)).toBe(tris(g));
  expect(boxOf(above).min.y).toBeGreaterThan(1.4);
});

test('the pieces share the original vertex data (no copies)', () => {
  const g = tall();
  const { above } = splitByHeight(g, 0);
  expect(above.attributes.position).toBe(g.attributes.position);
});

test('a grid split breaks a mesh into chunks, each with its own centre, covering every triangle', () => {
  const g = new THREE.BoxGeometry(8, 8, 8, 8, 8, 8);
  const chunks = splitByGrid(g, 4);
  expect(chunks.length).toBeGreaterThan(4);
  expect(chunks.reduce((n, c) => n + tris(c.geo), 0)).toBe(tris(g));
  for (const c of chunks) {
    const mid = boxOf(c.geo).getCenter(new THREE.Vector3());
    expect(mid.distanceTo(c.centre)).toBeLessThan(4);
    expect(c.radius).toBeGreaterThan(0);
  }
});
