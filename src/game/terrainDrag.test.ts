import { MARSH_WATER } from '../realism/regions';
import { dragFactor, snowDepth, waterDepth } from './terrainDrag';

test('drag slows by snow and water depth, never below a third of full speed', () => {
  expect(dragFactor(0, 0)).toBe(1);
  expect(dragFactor(0.5, 0)).toBeCloseTo(0.55);
  expect(dragFactor(0, 0.9)).toBeCloseTo(0.46);
  expect(dragFactor(1, 2)).toBe(0.35);
});

test('marsh water is only deep in the marsh, below its water level', () => {
  expect(waterDepth(-230, 0, MARSH_WATER - 0.5)).toBeCloseTo(0.5);
  expect(waterDepth(-230, 0, MARSH_WATER + 0.2)).toBe(0);
  expect(waterDepth(0, 0, MARSH_WATER - 0.5)).toBe(0);
});

test('snow lies deep only high in the alpine north', () => {
  expect(snowDepth(0, -260, 50)).toBeGreaterThan(0.3);
  expect(snowDepth(0, -260, 50)).toBeLessThanOrEqual(0.6);
  expect(snowDepth(0, 0, 50)).toBe(0);
  expect(snowDepth(0, -260, 2)).toBe(0);
});
