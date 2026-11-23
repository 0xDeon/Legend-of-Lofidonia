import { biomeAt, dayPhase, sunHeight, weatherAt } from './biome';

test('village is mild, the north snows, the grove rains, the flats are sunny', () => {
  expect(biomeAt(0, 0, 4).snow).toBe(0);
  expect(biomeAt(0, 0, 4).rain).toBe(0);
  expect(biomeAt(0, -180, 10).snow).toBeGreaterThan(0.9);
  expect(biomeAt(-20, -60, 6).rain).toBeGreaterThan(0.6);
  expect(biomeAt(40, 120, 6).sun).toBeGreaterThan(0.9);
  expect(biomeAt(100, 100, 40).snow).toBeGreaterThan(0.9);
});

test('biome weights stay in 0..1 and sum to at most 1', () => {
  for (let x = -250; x <= 250; x += 25)
    for (let z = -250; z <= 250; z += 25) {
      const b = biomeAt(x, z, 10);
      for (const v of [b.snow, b.rain, b.sun]) expect(v).toBeGreaterThanOrEqual(0);
      expect(b.snow + b.rain + b.sun).toBeLessThanOrEqual(1.0001);
    }
});

test('weather never rains in the sun and showers vary over time', () => {
  expect(weatherAt({ snow: 0, rain: 0 }, 100).rain).toBe(0);
  const samples = Array.from({ length: 200 }, (_, i) => weatherAt({ snow: 0, rain: 1 }, i * 13).rain);
  expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.4);
});

test('day cycle: sun peaks at noon and is below the horizon at midnight', () => {
  expect(sunHeight(0.5)).toBeCloseTo(1);
  expect(sunHeight(0)).toBeCloseTo(-1);
  expect(dayPhase(0, 0.33)).toBeCloseTo(0.33);
});
