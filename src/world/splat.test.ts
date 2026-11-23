import { grassDensity, splatWeights } from './splat';

const sum = (w: number[]) => w.reduce((a, b) => a + b, 0);

test('weights always sum to 1 and are non-negative', () => {
  for (const [h, s, n] of [[0.5, 0.1, 0], [10, 0.2, 0.5], [40, 0.9, -0.3], [-2, 0, 0.2], [25, 0.6, 1]]) {
    const w = splatWeights(h, s, n);
    expect(w).toHaveLength(5);
    expect(sum(w)).toBeCloseTo(1, 5);
    for (const x of w) expect(x).toBeGreaterThanOrEqual(0);
  }
});

test('low shores are sand, high peaks are snow, steep slopes are rock', () => {
  const [, , , , sandShore] = splatWeights(0.3, 0.05, 0);
  expect(sandShore).toBeGreaterThan(0.6);
  const [, , , snowPeak] = splatWeights(45, 0.1, 0);
  expect(snowPeak).toBeGreaterThan(0.6);
  const [, , rockCliff] = splatWeights(15, 1.4, 0);
  expect(rockCliff).toBeGreaterThan(0.6);
});

test('meadows are mostly grass or forest floor depending on noise', () => {
  const [g1, f1] = splatWeights(8, 0.1, 0.8);
  const [g2, f2] = splatWeights(8, 0.1, -0.8);
  expect(g1 + f1).toBeGreaterThan(0.9);
  expect(g1).toBeGreaterThan(f1);
  expect(f2).toBeGreaterThan(g2);
});

test('grass grows on meadows, not on rock, snow, sand or under water', () => {
  expect(grassDensity(splatWeights(8, 0.1, 0.5), 8)).toBeGreaterThan(0.7);
  expect(grassDensity(splatWeights(15, 1.4, 0), 15)).toBeLessThan(0.2);
  expect(grassDensity(splatWeights(45, 0.1, 0), 45)).toBeLessThan(0.2);
  expect(grassDensity(splatWeights(0.3, 0.05, 0), 0.3)).toBeLessThan(0.3);
  expect(grassDensity(splatWeights(-1, 0, 0), -1)).toBe(0);
});
