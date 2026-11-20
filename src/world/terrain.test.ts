import { fbm, noise2 } from './noise';
import { HUB_HEIGHT, HUB_RADIUS, WORLD_HALF, WATER_LEVEL, heightAt, slopeAt } from './terrain';

test('noise is deterministic and within [-1, 1]', () => {
  for (let i = 0; i < 500; i++) {
    const x = i * 1.37 - 300;
    const z = i * 0.71 + 40;
    const v = noise2(x, z);
    expect(v).toBe(noise2(x, z));
    expect(v).toBeGreaterThanOrEqual(-1);
    expect(v).toBeLessThanOrEqual(1);
    expect(Math.abs(fbm(x * 0.01, z * 0.01))).toBeLessThanOrEqual(1);
  }
});

test('hub area is flat ground above water', () => {
  for (let a = 0; a < Math.PI * 2; a += 0.4) {
    for (const r of [0, 6, 12, HUB_RADIUS * 0.7]) {
      const h = heightAt(Math.cos(a) * r, Math.sin(a) * r);
      expect(Math.abs(h - HUB_HEIGHT)).toBeLessThan(0.6);
    }
  }
  expect(HUB_HEIGHT).toBeGreaterThan(WATER_LEVEL + 1);
});

test('world has water, lowlands and snowy peaks', () => {
  let min = Infinity;
  let max = -Infinity;
  for (let x = -WORLD_HALF; x <= WORLD_HALF; x += 8) {
    for (let z = -WORLD_HALF; z <= WORLD_HALF; z += 8) {
      const h = heightAt(x, z);
      expect(Number.isFinite(h)).toBe(true);
      min = Math.min(min, h);
      max = Math.max(max, h);
    }
  }
  expect(min).toBeLessThan(WATER_LEVEL);
  expect(max).toBeGreaterThan(35);
});

test('slope is ~0 in the hub and non-negative everywhere', () => {
  expect(slopeAt(0, 0)).toBeLessThan(0.05);
  for (let i = 0; i < 100; i++) expect(slopeAt(i * 4 - 200, i * 3 - 150)).toBeGreaterThanOrEqual(0);
});
