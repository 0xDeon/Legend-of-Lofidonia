import { CLIMB_SPEED, CROUCH_SPEED, HANG_DRAIN, HORSE_GAIT, SWIM_SPEED, initActor, startRoll, stepActor, type ActorInput } from './actor';

const none: ActorInput = { forward: false, back: false, left: false, right: false, sprint: false, jump: false, crouch: false, dive: false };
const flat = (h: number) => () => h;
const run = (s: ReturnType<typeof initActor>, input: ActorInput, frames: number, hAt: (x: number, z: number) => number = flat(2), water = 0) => {
  for (let i = 0; i < frames; i++) s = stepActor(s, input, 0, 1 / 60, hAt, 100, water);
  return s;
};

test('deep water switches to swimming at the surface and moves at swim speed', () => {
  const s = run(initActor(0, -5, 0), { ...none, forward: true }, 90, flat(-5), 0);
  expect(s.mode).toBe('swim');
  expect(s.y).toBeCloseTo(-1.25, 1);
  expect(s.speed).toBeGreaterThan(SWIM_SPEED * 0.8);
  expect(s.speed).toBeLessThan(SWIM_SPEED * 1.2);
});

test('holding dive sinks toward the bottom, releasing floats back up', () => {
  let s = run(initActor(0, -6, 0), none, 30, flat(-6), 0);
  s = run(s, { ...none, dive: true }, 120, flat(-6), 0);
  expect(s.y).toBeLessThan(-3);
  expect(s.y).toBeGreaterThan(-6);
  s = run(s, none, 240, flat(-6), 0);
  expect(s.y).toBeCloseTo(-1.25, 1);
});

test('walking out of deep water onto land returns to the ground', () => {
  const slope = (x: number) => -4 + x * 0.6;
  const s = run(initActor(0, -4, 0), { ...none, right: true, sprint: true }, 600, slope, 0);
  expect(s.mode).not.toBe('swim');
  expect(s.y).toBeCloseTo(slope(s.x), 1);
});

test('crouching caps speed', () => {
  const s = run(initActor(0, 2, 0), { ...none, forward: true, crouch: true }, 120);
  expect(s.mode).toBe('crouch');
  expect(s.speed).toBeLessThanOrEqual(CROUCH_SPEED + 0.01);
});

test('crouching while sprinting starts a slide that keeps momentum then ends', () => {
  let s = run(initActor(0, 2, 0), { ...none, forward: true, sprint: true }, 90);
  s = run(s, { ...none, forward: true, sprint: true, crouch: true }, 1);
  expect(s.mode).toBe('slide');
  s = run(s, { ...none, forward: true, sprint: true, crouch: true }, 24);
  expect(s.speed).toBeGreaterThan(CROUCH_SPEED * 1.5);
  s = run(s, { ...none, forward: true, crouch: true }, 90);
  expect(s.mode).toBe('crouch');
});

test('a roll bursts forward and then ends; it is ignored while swimming', () => {
  let s = startRoll(run(initActor(0, 2, 0), none, 2));
  expect(s.mode).toBe('roll');
  const x0 = s.z;
  s = run(s, none, 20);
  expect(Math.abs(s.z - x0)).toBeGreaterThan(2.5);
  s = run(s, none, 40);
  expect(s.mode).toBe('ground');
  const wet = run(initActor(0, -5, 0), none, 30, flat(-5), 0);
  expect(startRoll(wet).mode).toBe('swim');
});

// a 56-degree rock face from x = 3 to x = 11, with flat ground below and a plateau on top
const cliff = (x: number) => (x < 3 ? 2 : x < 11 ? 2 + (x - 3) * 1.5 : 14);

test('walking into a face too steep to walk up starts a climb, and climbing reaches the top', () => {
  let s = run(initActor(0, 2, 0), { ...none, right: true }, 90, cliff);
  expect(s.mode).toBe('climb');
  s = run(s, { ...none, right: true }, 60 * 12, cliff);
  expect(s.mode).toBe('ground');
  expect(s.y).toBeCloseTo(14, 1);
  expect(s.x).toBeGreaterThan(11);
});

test('climbing moves at climbing pace and faces the rock', () => {
  let s = run(initActor(0, 2, 0), { ...none, right: true }, 90, cliff);
  s = run(s, { ...none, right: true }, 60, cliff);
  expect(s.mode).toBe('climb');
  expect(s.speed).toBeCloseTo(CLIMB_SPEED, 1);
  expect(Math.sin(s.yaw)).toBeCloseTo(1, 1);
});

test('jump kicks off the rock and C lets go', () => {
  let s = run(initActor(0, 2, 0), { ...none, right: true }, 90, cliff);
  s = run(s, { ...none, right: true }, 120, cliff);
  const leap = stepActor(s, { ...none, jump: true }, 0, 1 / 60, cliff, 100, 0);
  expect(leap.mode).toBe('ground');
  expect(leap.grounded).toBe(false);
  expect(leap.vx).toBeLessThan(0);
  const drop = stepActor(s, { ...none, crouch: true }, 0, 1 / 60, cliff, 100, 0);
  expect(drop.mode).toBe('ground');
});

test('climbing spends stamina, a spent climber drops off the face, and the ground refills it', () => {
  let s = run(initActor(0, 2, 0), { ...none, right: true }, 90, cliff);
  expect(s.mode).toBe('climb');
  const before = s.stamina;
  s = run(s, none, 60 * 2, cliff);
  expect(s.mode).toBe('climb');
  expect(s.stamina).toBeCloseTo(before - 2 * HANG_DRAIN, 2);
  s = run({ ...s, stamina: 0.0001 }, none, 2, cliff);
  expect(s.mode).toBe('ground');
  expect(s.grounded).toBe(false);
  s = run(s, none, 60 * 2, cliff);
  expect(s.grounded).toBe(true);
  expect(s.stamina).toBeGreaterThan(0.4);
});

test('a climber with no stamina left cannot grab the rock', () => {
  const s = run({ ...initActor(0, 2, 0), stamina: 0.1 }, { ...none, right: true }, 20, cliff);
  expect(s.mode).toBe('ground');
});

test('a tired climber moves slower than a fresh one', () => {
  const s = run(initActor(0, 2, 0), { ...none, right: true }, 90, cliff);
  const fresh = run(s, { ...none, right: true }, 10, cliff);
  const tired = run({ ...s, stamina: 0.05 }, { ...none, right: true }, 10, cliff);
  expect(tired.speed).toBeLessThan(fresh.speed * 0.8);
});

test('jump at the surface leaps clear of the water, then falls back into a swim', () => {
  let s = run(initActor(0, -5, 0), { ...none, forward: true }, 60, flat(-5), 0);
  expect(s.mode).toBe('swim');
  s = run(s, { ...none, forward: true, jump: true }, 1, flat(-5), 0);
  expect(s.mode).not.toBe('swim');
  expect(s.vy).toBeGreaterThan(3);
  let peak = s.y;
  let back = 0;
  for (let i = 0; i < 120 && !back; i++) {
    s = run(s, { ...none, forward: true, jump: true }, 1, flat(-5), 0);
    peak = Math.max(peak, s.y);
    if (s.mode === 'swim') back = i;
  }
  // the head and shoulders come right out of the water
  expect(peak).toBeGreaterThan(-0.2);
  expect(back).toBeGreaterThan(20);
  expect(s.y).toBeCloseTo(-1.25, 1);
});

test('holding jump in the water does not leap again and again', () => {
  let s = run(initActor(0, -5, 0), none, 60, flat(-5), 0);
  s = run(s, { ...none, jump: true }, 240, flat(-5), 0);
  expect(s.mode).toBe('swim');
});

test('drag slows walkers and riders to its share of full speed', () => {
  const go = { ...none, forward: true, sprint: true };
  const step = (drag: number, ride?: typeof HORSE_GAIT) => {
    let s = initActor(0, 2, 0);
    for (let i = 0; i < 120; i++) s = stepActor(s, go, 0, 1 / 60, flat(2), 100, 0, ride, () => drag);
    return s.speed;
  };
  expect(step(0.5)).toBeLessThanOrEqual(step(1) * 0.5 + 0.01);
  expect(step(0.5, HORSE_GAIT)).toBeLessThanOrEqual(step(1, HORSE_GAIT) * 0.5 + 0.01);
});

test('riding through deep water slows the horse but never swims', () => {
  let s = initActor(0, -3, 0);
  for (let i = 0; i < 120; i++) s = stepActor(s, { ...none, forward: true }, 0, 1 / 60, flat(-3), 100, 0, HORSE_GAIT, () => 0.4);
  expect(s.mode).not.toBe('swim');
  expect(s.speed).toBeGreaterThan(0);
});
