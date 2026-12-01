import { dayPhase, sunHeight, weatherAt } from './biome';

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

test('the desert whips up sandstorms that come and go; nowhere else does', () => {
  const sand = Array.from({ length: 300 }, (_, i) => weatherAt({ snow: 0, rain: 0, desert: 1 }, i * 11).sand);
  expect(Math.max(...sand)).toBeGreaterThan(0.6);
  expect(Math.min(...sand)).toBe(0);
  expect(weatherAt({ snow: 0, rain: 1 }, 50).sand).toBe(0);
});
