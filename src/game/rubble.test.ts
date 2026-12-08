import { blockGeometry, plankGeometry, rubbleGeometry, rubbleSize, sodGeometry } from './rubble';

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

test('a sod block is grass on top and earth down its sides', () => {
  const geo = sodGeometry(3);
  const n = geo.getAttribute('normal');
  const c = geo.getAttribute('color');
  let tops = 0;
  let sides = 0;
  for (let i = 0; i < n.count; i++) {
    if (n.getY(i) > 0.7) {
      tops++;
      expect(c.getY(i)).toBeGreaterThan(c.getX(i));
    } else if (Math.abs(n.getY(i)) < 0.3) {
      sides++;
      expect(c.getX(i)).toBeGreaterThan(c.getY(i));
    }
  }
  expect(tops).toBeGreaterThan(0);
  expect(sides).toBeGreaterThan(0);
});

test('a block is a slab: flat faces, wider than it is tall', () => {
  const geo = blockGeometry(5);
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  expect(b.max.y - b.min.y).toBeLessThan(Math.min(b.max.x - b.min.x, b.max.z - b.min.z));
  expect(geo.getAttribute('uv')).toBeDefined();
});

test('a plank is long and thin', () => {
  const geo = plankGeometry(2);
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  expect(b.max.z - b.min.z).toBeGreaterThan(4 * (b.max.y - b.min.y));
});
