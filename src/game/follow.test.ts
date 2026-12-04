import { followTargets, MOUNTED_SPEED, MOUNTED_TELEPORT, stepFollower } from './follow';

test('two followers stand behind the player on either side', () => {
  const [a, b] = followTargets({ x: 0, z: 0 }, 0, 2);
  expect(a.z).toBeLessThan(0);
  expect(b.z).toBeLessThan(0);
  expect(a.x).toBeLessThan(0);
  expect(b.x).toBeGreaterThan(0);
});

test('targets rotate with the player', () => {
  const [a] = followTargets({ x: 0, z: 0 }, Math.PI, 1);
  expect(a.z).toBeGreaterThan(0);
});

test('follower moves toward its target without overshooting', () => {
  const f = { x: 0, z: 0, yaw: 0, speed: 0 };
  const s = stepFollower(f, { x: 0, z: -10 }, 1, 8);
  expect(s.z).toBeLessThan(0);
  expect(s.z).toBeGreaterThanOrEqual(-10);
  const close = stepFollower({ x: 0, z: -9.5, yaw: 0, speed: 0 }, { x: 0, z: -10 }, 1, 8);
  expect(close.z).toBeCloseTo(-10, 1);
});

test('follower idles inside the stop radius', () => {
  const s = stepFollower({ x: 0, z: 0, yaw: 1, speed: 3 }, { x: 0.2, z: 0 }, 0.016, 8);
  expect(s.speed).toBeLessThan(3);
  expect(s.x).toBeCloseTo(0, 1);
});

test('follower teleports when left far behind', () => {
  const s = stepFollower({ x: 0, z: 0, yaw: 0, speed: 0 }, { x: 100, z: 0 }, 0.016, 8);
  expect(s.x).toBe(100);
});

test('mounted followers ride a horse length back and further apart', () => {
  const [a, b, c] = followTargets({ x: 0, z: 0 }, 0, 3, true);
  const [fa, fb] = followTargets({ x: 0, z: 0 }, 0, 2);
  expect(a.z).toBeLessThan(fa.z - 1.5);
  expect(Math.abs(a.x - b.x)).toBeGreaterThan(Math.abs(fa.x - fb.x) + 1);
  expect(Math.abs(a.x - b.x)).toBeGreaterThanOrEqual(3.5);
  expect(a.z - c.z).toBeGreaterThanOrEqual(3);
});

test('a mounted follower keeps up with a gallop and only teleports past 40 m', () => {
  let f = { x: 0, z: 0, yaw: 0, speed: 0 };
  for (let i = 0; i < 120; i++) f = stepFollower(f, { x: 0, z: 30 + i * 0.2 }, 1 / 60, MOUNTED_SPEED, MOUNTED_TELEPORT);
  expect(f.speed).toBeGreaterThan(11);
  expect(stepFollower({ x: 0, z: 0, yaw: 0, speed: 0 }, { x: 0, z: 35 }, 0.016, MOUNTED_SPEED, MOUNTED_TELEPORT).z).toBeLessThan(1);
  expect(stepFollower({ x: 0, z: 0, yaw: 0, speed: 0 }, { x: 0, z: 45 }, 0.016, MOUNTED_SPEED, MOUNTED_TELEPORT).z).toBe(45);
});
