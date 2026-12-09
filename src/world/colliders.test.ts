import { Colliders } from './colliders';

test('pushes a point out of a circle along the shortest path', () => {
  const c = new Colliders();
  c.add(0, 0, 2);
  const p = c.resolve(1, 0, 0.5);
  expect(p.x).toBeCloseTo(2.5);
  expect(p.z).toBeCloseTo(0);
});

test('leaves points outside every circle untouched', () => {
  const c = new Colliders();
  c.add(10, 10, 1);
  expect(c.resolve(0, 0, 0.5)).toEqual({ x: 0, z: 0 });
});

test('finds colliders across grid cell borders', () => {
  const c = new Colliders(8);
  c.add(7.9, 0, 1);
  const p = c.resolve(8.5, 0, 0.4);
  expect(p.x).toBeCloseTo(9.3);
});

test('handles a point exactly at a circle center', () => {
  const c = new Colliders();
  c.add(3, 3, 1);
  const p = c.resolve(3, 3, 0.5);
  expect(Math.hypot(p.x - 3, p.z - 3)).toBeCloseTo(1.5);
});

test('a removed collider stops blocking', () => {
  const c = new Colliders();
  c.add(5, 5, 1);
  c.add(20, 20, 1);
  expect(c.resolve(5, 5.5, 0.5)).not.toEqual({ x: 5, z: 5.5 });
  c.removeNear(5, 5, 0.5);
  expect(c.resolve(5, 5.5, 0.5)).toEqual({ x: 5, z: 5.5 });
  expect(c.resolve(20, 20.5, 0.5)).not.toEqual({ x: 20, z: 20.5 });
});

test('what was knocked down can be put back where it stood', () => {
  const c = new Colliders();
  c.add(5, 5, 1);
  const gone = c.removeNear(5, 5, 0.5);
  expect(gone).toEqual([{ x: 5, z: 5, r: 1 }]);
  for (const g of gone) c.add(g.x, g.z, g.r);
  expect(c.resolve(5, 5.5, 0.5)).not.toEqual({ x: 5, z: 5.5 });
});
