import { describe, expect, it } from 'vitest';
import { carve, LAKE, riverNear } from './river';

describe('river', () => {
  it('keeps the village, the flower fields and the spawn dry', () => {
    for (const [x, z] of [[0, 0], [67, 33], [78, 40], [42, -76], [-72, 34], [-40, -82]]) expect(carve(x, z, 5)).toBe(5);
  });
  it('holds swimmable water along its course', () => {
    for (const [x, z] of [[60, -40], [44, 8], [6, 132], [-100, 150]]) {
      expect(riverNear(x, z).d).toBeLessThan(1);
      expect(carve(x, z, 5)).toBeLessThan(-2);
    }
  });
  it('has a deep lake bed', () => {
    expect(carve(LAKE.x, LAKE.z, 5)).toBeCloseTo(-LAKE.depth, 0);
  });
  it('only ever lowers the land', () => {
    for (let i = 0; i < 200; i++) {
      const x = Math.random() * 600 - 300;
      const z = Math.random() * 600 - 300;
      expect(carve(x, z, 7)).toBeLessThanOrEqual(7);
    }
  });
});
