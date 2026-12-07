import { rubbleGeometry, rubbleSize } from './rubble';

const radii = (seed: number) => {
  const p = rubbleGeometry(seed).getAttribute('position');
  const out: number[] = [];
  for (let i = 0; i < p.count; i++) out.push(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)));
  return out;
};

describe('rubble', () => {
  it('is lumpy, not a regular solid', () => {
    const r = radii(3);
    expect(Math.max(...r) - Math.min(...r)).toBeGreaterThan(0.25);
  });
  it('is not the same shape for every seed', () => {
    expect(radii(1)).not.toEqual(radii(2));
  });
  it('fits roughly in a unit ball so sizes still mean what they say', () => {
    expect(Math.max(...radii(5))).toBeLessThan(1.5);
  });
});

describe('rubble sizes', () => {
  const sizes = Array.from({ length: 4000 }, () => rubbleSize(0.2, 0.5));
  const sorted = [...sizes].sort((a, b) => a - b);
  it('runs from grit to boulders, not one size', () => {
    expect(sorted[sorted.length - 1] / sorted[0]).toBeGreaterThan(15);
  });
  it('is mostly small bits with a few huge chunks', () => {
    expect(sorted[2000]).toBeLessThan(0.35);
    expect(sizes.filter((s) => s > 0.9).length).toBeGreaterThan(40);
    expect(sizes.filter((s) => s > 0.9).length).toBeLessThan(600);
  });
});
