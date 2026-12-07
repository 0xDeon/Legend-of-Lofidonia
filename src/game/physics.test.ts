import * as THREE from 'three/webgpu';
import { createPhysics } from './physics';

const flat = () => 0;
const run = (w: ReturnType<typeof createPhysics>, secs: number) => {
  for (let t = 0; t < secs; t += 1 / 60) w.step(1 / 60);
};

test('a dropped chunk falls, lands on the ground and comes to rest', () => {
  const w = createPhysics(flat);
  const b = w.add({ at: new THREE.Vector3(0, 5, 0), spheres: [[0, 0, 0, 0.5]], mass: 10 });
  run(w, 4);
  expect(b.p.y).toBeCloseTo(0.5, 1);
  expect(b.v.length()).toBeLessThan(0.05);
  expect(b.asleep).toBe(true);
});

test('chunks thrown on each other pile up instead of passing through', () => {
  const w = createPhysics(flat);
  const a = w.add({ at: new THREE.Vector3(0, 0.5, 0), spheres: [[0, 0, 0, 0.5]], mass: 10 });
  const b = w.add({ at: new THREE.Vector3(0.05, 3, 0), spheres: [[0, 0, 0, 0.5]], mass: 10 });
  run(w, 4);
  expect(a.p.distanceTo(b.p)).toBeGreaterThan(0.9);
});

test('a tall trunk tipped a little topples over and ends up lying down', () => {
  const w = createPhysics(flat);
  const spheres: [number, number, number, number][] = [];
  for (let y = 0; y <= 8; y += 1) spheres.push([0, y, 0, 0.35]);
  const t = w.add({ at: new THREE.Vector3(0, 0.36, 0), spheres, mass: 400, centre: new THREE.Vector3(0, 4, 0) });
  t.w.set(0, 0, -0.4);
  run(w, 8);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(t.q);
  expect(Math.abs(up.y)).toBeLessThan(0.35);
});

test('a fixed body (a stump) holds still and stops what lands on it', () => {
  const w = createPhysics(flat);
  w.add({ at: new THREE.Vector3(0, 1, 0), spheres: [[0, 0, 0, 1]], mass: Infinity });
  const b = w.add({ at: new THREE.Vector3(0, 4, 0), spheres: [[0, 0, 0, 0.5]], mass: 5 });
  run(w, 0.6);
  expect(b.p.y).toBeGreaterThan(2.2);
});

test('the oldest bodies are dropped when the pool is full', () => {
  const w = createPhysics(flat, 3);
  const first = w.add({ at: new THREE.Vector3(0, 1, 0), spheres: [[0, 0, 0, 0.2]], mass: 1 });
  for (let i = 0; i < 3; i++) w.add({ at: new THREE.Vector3(i, 1, 0), spheres: [[0, 0, 0, 0.2]], mass: 1 });
  expect(w.bodies.includes(first)).toBe(false);
  expect(w.bodies.length).toBe(3);
});

test('a pull field draws loose things in, swirls them round and lifts them', () => {
  const w = createPhysics(flat);
  const b = w.add({ at: new THREE.Vector3(10, 0.5, 0), spheres: [[0, 0, 0, 0.5]], mass: 10 });
  const centre = new THREE.Vector3(0, 6, 0);
  for (let i = 0; i < 60; i++) {
    w.pull(centre, 20, 30, 10, 12, 1 / 60);
    w.step(1 / 60);
  }
  expect(Math.hypot(b.p.x, b.p.z)).toBeLessThan(9);
  expect(b.p.y).toBeGreaterThan(1);
  expect(Math.abs(b.p.z)).toBeGreaterThan(0.1);
});

test('a lump of rock thrown along the ground tumbles to a stop instead of rolling on like a ball', () => {
  const w = createPhysics(flat);
  const b = w.add({ at: new THREE.Vector3(0, 0.6, 0), spheres: [[0, 0, 0, 0.5]], mass: 40, v: new THREE.Vector3(8, 0, 0), rough: true });
  run(w, 6);
  expect(b.p.x).toBeLessThan(9);
  expect(b.asleep).toBe(true);
});

test('a rock on a gentle slope stays put once it has settled', () => {
  const slope = (x: number) => -x * 0.2;
  const w = createPhysics(slope);
  const b = w.add({ at: new THREE.Vector3(0, 0.55, 0), spheres: [[0, 0, 0, 0.5]], mass: 40, rough: true });
  run(w, 6);
  expect(b.p.x).toBeLessThan(2);
});
