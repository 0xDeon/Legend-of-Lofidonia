import { rubbleGeometry } from './rubble';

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
