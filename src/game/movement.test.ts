import { moveDirection, stepPlayer, type Input, type PlayerState } from './movement';

const flat = () => 2;
const none: Input = { forward: false, back: false, left: false, right: false, sprint: false, jump: false };
const at = (over: Partial<PlayerState> = {}): PlayerState => ({
  x: 0, y: 2, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, speed: 0, grounded: true, airTime: 0, jumpBuffer: 0, ...over,
});
const run = (s: PlayerState, input: Input, frames: number, h: (x: number, z: number) => number = flat, yaw = 0) => {
  for (let i = 0; i < frames; i++) s = stepPlayer(s, input, yaw, 1 / 60, h, 100);
  return s;
};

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
  const s = run(at(), none, 1);
  expect(s.y).toBeCloseTo(2);
  expect(s.grounded).toBe(true);
  expect(s.x).toBeCloseTo(0);
});

test('sprinting is faster than walking', () => {
  const walk = run(at(), { ...none, forward: true }, 60);
  const sprint = run(at(), { ...none, forward: true, sprint: true }, 60);
  expect(-walk.z).toBeGreaterThan(2);
  expect(-sprint.z).toBeGreaterThan(-walk.z * 1.5);
});

test('accelerates instead of jumping to full speed', () => {
  const s = run(at(), { ...none, forward: true, sprint: true }, 3);
  expect(s.speed).toBeGreaterThan(0);
  expect(s.speed).toBeLessThan(6);
});

test('keeps momentum briefly after releasing the keys, then stops', () => {
  let s = run(at(), { ...none, forward: true }, 60);
  const z = s.z;
  s = run(s, none, 2);
  expect(s.z).toBeLessThan(z);
  s = run(s, none, 60);
  expect(s.speed).toBeLessThan(0.05);
});

test('jumping only works on the ground and gravity lands the player', () => {
  let s = run(at(), { ...none, jump: true }, 1);
  expect(s.vy).toBeGreaterThan(0);
  expect(s.grounded).toBe(false);
  const vy = s.vy;
  s = run(s, { ...none, jump: true }, 1);
  expect(s.vy).toBeLessThan(vy);
  s = run(s, none, 240);
  expect(s.grounded).toBe(true);
  expect(s.y).toBeCloseTo(2);
});

test('a jump pressed just before landing still fires', () => {
  let s = at({ grounded: false, y: 2.05, vy: -3, airTime: 0.5 });
  s = run(s, { ...none, jump: true }, 1);
  s = run(s, none, 10);
  expect(s.vy > 0 || s.y > 2.3).toBe(true);
});

test('can still jump a moment after walking off a ledge', () => {
  const s = run(at({ grounded: false, airTime: 0.05, y: 1.9 }), { ...none, jump: true }, 1, () => 0);
  expect(s.vy).toBeGreaterThan(0);
});

test('air control is weaker than ground control', () => {
  const ground = run(at(), { ...none, right: true }, 10);
  const air = run(at({ grounded: false, y: 50, airTime: 1 }), { ...none, right: true }, 10, () => 0);
  expect(Math.abs(air.vx)).toBeLessThan(Math.abs(ground.vx));
});

test('walls of steep terrain block uphill movement', () => {
  const cliff = (x: number) => (x > 1 ? 2 + (x - 1) * 3 : 2);
  const s = run(at(), { ...none, right: true, sprint: true }, 120, cliff);
  expect(s.x).toBeLessThan(1.6);
});

test('player follows gentle terrain and faces travel direction', () => {
  const slope = (x: number) => 2 + x * 0.1;
  const s = run(at(), { ...none, right: true }, 60, slope);
  expect(s.y).toBeCloseTo(slope(s.x), 1);
  expect(Math.cos(s.yaw - Math.PI / 2)).toBeGreaterThan(0.9);
});

test('player cannot leave the world bounds', () => {
  const s = run(at({ x: 99 }), { ...none, right: true, sprint: true }, 120);
  expect(s.x).toBeLessThanOrEqual(100);
});
