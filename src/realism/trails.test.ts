import * as THREE from 'three/webgpu';
import { createTrails } from './trails';

const at = new THREE.Vector3();
const run = (t: ReturnType<typeof createTrails>, seconds: number) => {
  for (let s = 0; s < seconds; s += 1 / 30) t.update(1 / 30, at);
};

test('a footprint presses the snow where it lands and nowhere else', () => {
  const t = createTrails(256, 32);
  t.stamp(3, 4, 0.25);
  expect(t.depthAt(3, 4)).toBeGreaterThan(0.8);
  expect(t.depthAt(3.6, 4)).toBe(0);
  expect(t.depthAt(-3, -4)).toBe(0);
});

test('treading the same spot again does not dig deeper than a full print', () => {
  const t = createTrails(256, 32);
  for (let i = 0; i < 20; i++) t.stamp(0, 0, 0.3);
  expect(t.depthAt(0, 0)).toBeLessThanOrEqual(1);
});

test('trails fill in over about a minute', () => {
  const t = createTrails(256, 32);
  t.stamp(0, 0, 0.3);
  run(t, 20);
  expect(t.depthAt(0, 0)).toBeGreaterThan(0.4);
  run(t, 60);
  expect(t.depthAt(0, 0)).toBeLessThan(0.1);
});

test('the field follows the player, keeping prints where they were; a long jump clears it', () => {
  const t = createTrails(256, 32);
  t.stamp(1, 0, 0.3);
  const before = t.depthAt(1, 0);
  t.update(0, new THREE.Vector3(12, 0, 0));
  expect(t.centre.value.x).toBeGreaterThan(8);
  expect(t.depthAt(1, 0)).toBeCloseTo(before, 5);
  t.update(0, new THREE.Vector3(900, 0, 0));
  t.update(0, new THREE.Vector3(0, 0, 0));
  expect(t.depthAt(1, 0)).toBe(0);
});

test('prints never reach the field edge, so the clamped texture cannot smear them across the map', () => {
  const t = createTrails(64, 8);
  t.stamp(7.95, 0, 0.5);
  t.stamp(0, 0, 0.5);
  // a shift that carries the middle print out to the field's edge
  t.update(0, new THREE.Vector3(7.9, 0, 1.5));
  t.update(0.2, new THREE.Vector3(7.9, 0, 1.5));
  const d = t.texture.image.data as Uint16Array;
  const n = 64;
  for (let k = 0; k < n; k++) for (const idx of [k, (n - 1) * n + k, k * n, k * n + n - 1]) expect(d[idx]).toBe(0);
});

test('the texture follows the field at once when it recentres', () => {
  const t = createTrails(256, 32);
  t.stamp(1, 0, 0.3);
  t.update(0.2, at);
  const v = t.texture.version;
  t.update(0, new THREE.Vector3(12, 0, 0));
  expect(t.texture.version).toBeGreaterThan(v);
});
