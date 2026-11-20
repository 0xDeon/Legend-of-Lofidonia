import { moveDirection, stepPlayer, type Input, type PlayerState } from './movement';

const flat = () => 2;
const none: Input = { forward: false, back: false, left: false, right: false, sprint: false, jump: false };
const at = (over: Partial<PlayerState> = {}): PlayerState => ({ x: 0, y: 2, z: 0, vy: 0, yaw: 0, speed: 0, grounded: true, ...over });

test('moveDirection is camera-relative and normalized', () => {
  expect(moveDirection(none, 0)).toEqual({ x: 0, z: 0 });
  const fwd = moveDirection({ ...none, forward: true }, 0);
  expect(fwd.x).toBeCloseTo(0);
  expect(fwd.z).toBeCloseTo(-1);
  const right = moveDirection({ ...none, right: true }, 0);
  expect(right.x).toBeCloseTo(1);
  expect(right.z).toBeCloseTo(0);
  const turned = moveDirection({ ...none, forward: true }, Math.PI / 2);
  expect(turned.x).toBeCloseTo(-1);
  expect(turned.z).toBeCloseTo(0);
  const diag = moveDirection({ ...none, forward: true, right: true }, 0);
  expect(Math.hypot(diag.x, diag.z)).toBeCloseTo(1);
});

test('standing still keeps the player on the ground', () => {
  const s = stepPlayer(at(), none, 0, 0.016, flat, 100);
  expect(s.y).toBeCloseTo(2);
  expect(s.grounded).toBe(true);
  expect(s.x).toBeCloseTo(0);
});

test('sprinting is faster than walking', () => {
  let walk = at();
  let run = at();
  for (let i = 0; i < 60; i++) {
    walk = stepPlayer(walk, { ...none, forward: true }, 0, 1 / 60, flat, 100);
    run = stepPlayer(run, { ...none, forward: true, sprint: true }, 0, 1 / 60, flat, 100);
  }
  expect(-walk.z).toBeGreaterThan(2);
  expect(-run.z).toBeGreaterThan(-walk.z * 1.5);
});

test('jumping only works on the ground and gravity lands the player', () => {
  let s = stepPlayer(at(), { ...none, jump: true }, 0, 1 / 60, flat, 100);
  expect(s.vy).toBeGreaterThan(0);
  expect(s.grounded).toBe(false);
  const vy = s.vy;
  s = stepPlayer(s, { ...none, jump: true }, 0, 1 / 60, flat, 100);
  expect(s.vy).toBeLessThan(vy);
  for (let i = 0; i < 240; i++) s = stepPlayer(s, none, 0, 1 / 60, flat, 100);
  expect(s.grounded).toBe(true);
  expect(s.y).toBeCloseTo(2);
});

test('player follows terrain height and faces travel direction', () => {
  const slope = (x: number) => 2 + x * 0.1;
  let s = at();
  for (let i = 0; i < 60; i++) s = stepPlayer(s, { ...none, right: true }, 0, 1 / 60, slope, 100);
  expect(s.y).toBeCloseTo(slope(s.x), 1);
  expect(Math.cos(s.yaw - Math.PI / 2)).toBeGreaterThan(0.9);
});

test('player cannot leave the world bounds', () => {
  let s = at({ x: 99 });
  for (let i = 0; i < 120; i++) s = stepPlayer(s, { ...none, right: true, sprint: true }, 0, 1 / 60, flat, 100);
  expect(s.x).toBeLessThanOrEqual(100);
});
