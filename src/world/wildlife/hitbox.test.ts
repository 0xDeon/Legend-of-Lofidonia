import { enterBody, type Body } from './hitbox';

// an elk 2 m long facing +x (yaw pi/2), standing on ground at y = 5
const elk: Body = { x: 10, z: 0, ground: 5, yaw: Math.PI / 2, w: 0.7, h: 2, l: 2 };

test('an arrow through the rump of a long animal hits it, not just one near its middle', () => {
  // flying along +z, crossing the elk 0.9 m behind its centre at hip height
  const u = enterBody({ x: 9.1, y: 6, z: -5 }, { x: 9.1, y: 6, z: 5 }, elk);
  expect(u).toBeGreaterThan(0);
  expect(u).toBeCloseTo((5 - 0.35) / 10);
});

test('the same arrow misses in front of the nose and over the back', () => {
  expect(enterBody({ x: 11.2, y: 6, z: -5 }, { x: 11.2, y: 6, z: 5 }, elk)).toBe(-1);
  expect(enterBody({ x: 10, y: 7.2, z: -5 }, { x: 10, y: 7.2, z: 5 }, elk)).toBe(-1);
});

test('a segment that stops short or starts past the body misses; one starting inside hits at once', () => {
  expect(enterBody({ x: 10, y: 6, z: -5 }, { x: 10, y: 6, z: -1 }, elk)).toBe(-1);
  expect(enterBody({ x: 10, y: 6, z: 1 }, { x: 10, y: 6, z: 5 }, elk)).toBe(-1);
  expect(enterBody({ x: 10, y: 6, z: 0 }, { x: 10, y: 6, z: 5 }, elk)).toBe(0);
});

test('a falling arrow coming down onto a rabbit hits it', () => {
  const rabbit: Body = { x: 0, z: 0, ground: 0, yaw: 0.4, w: 0.3, h: 0.6, l: 0.55 };
  expect(enterBody({ x: -0.5, y: 1, z: 0 }, { x: 0.3, y: 0.1, z: 0 }, rabbit)).toBeGreaterThan(0);
});
