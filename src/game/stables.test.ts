import { CALL_STOP, callSpot, stepCalledHorse } from './stables';

test('a called horse stops beside the player, on the side it came from', () => {
  const s = callSpot({ x: 50, z: 0 }, { x: 0, z: 0, yaw: 0 });
  expect(s.x).toBeCloseTo(CALL_STOP);
  expect(s.z).toBeCloseTo(0);
});

test('a called horse gallops in, eases down and stops at the spot facing its way of travel', () => {
  let h = { x: 0, z: 0, yaw: Math.PI, speed: 0 };
  const target = { x: 0, z: 80 };
  let top = 0;
  let arrived = false;
  let steps = 0;
  while (!arrived && steps++ < 2000) {
    const s = stepCalledHorse(h, target, 1 / 60);
    arrived = s.arrived;
    h = s;
    top = Math.max(top, h.speed);
    if (h.z > 70 && !arrived) expect(h.speed).toBeLessThan(top);
  }
  expect(arrived).toBe(true);
  expect(top).toBeGreaterThan(10);
  expect(top).toBeLessThanOrEqual(11);
  expect(h.speed).toBe(0);
  expect(h.z).toBeCloseTo(80);
  expect(Math.abs(h.yaw)).toBeLessThan(0.05);
});

test('a called horse never overshoots the spot', () => {
  let h = { x: 0, z: 0, yaw: 0, speed: 11, arrived: false };
  for (let i = 0; i < 10 && !h.arrived; i++) {
    h = stepCalledHorse(h, { x: 0, z: 0.1 }, 0.1);
    expect(h.z).toBeLessThanOrEqual(0.1);
  }
  expect(h.arrived).toBe(true);
});
