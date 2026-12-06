import * as THREE from 'three/webgpu';
import { createRipples } from './ripples';

const run = (r: ReturnType<typeof createRipples>, seconds: number, at = new THREE.Vector3()) => {
  for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60, at);
};

test('a drop spreads into a ring that moves outward and fades', () => {
  const r = createRipples(128, 16);
  r.addDrop(0, 0, 0.05);
  run(r, 0.3);
  const ring = (d: number) => Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map((k) => Math.abs(r.heightAt(Math.cos(k) * d, Math.sin(k) * d))));
  const early = [0.5, 1, 2, 3].map(ring);
  run(r, 0.6);
  const later = [0.5, 1, 2, 3].map(ring);
  expect(later[3]).toBeGreaterThan(early[3]);
  run(r, 8);
  expect(Math.max(...[0, 0.5, 1, 2, 3, 4].map(ring))).toBeLessThan(0.002);
});

test('the field follows its focus without moving the ripples in the world', () => {
  const r = createRipples(128, 16);
  r.addDrop(2, 0, 0.05);
  run(r, 0.1);
  const before = r.heightAt(2, 0);
  r.update(0, new THREE.Vector3(9, 0, 0));
  expect(r.centre.value.x).toBeGreaterThan(8);
  expect(r.heightAt(2, 0)).toBeCloseTo(before, 5);
});

test('a jump further than the field clears it: nothing left to streak', () => {
  const r = createRipples(128, 16);
  r.addDrop(0, 0, 0.05);
  run(r, 0.1);
  r.update(0, new THREE.Vector3(500, 0, 0));
  r.update(0, new THREE.Vector3(0, 0, 0));
  for (const x of [-2, -1, 0, 1, 2]) expect(r.heightAt(x, 0)).toBe(0);
});
