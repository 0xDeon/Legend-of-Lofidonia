import { logGeometry, plankGeometry, rubbleGeometry, rubbleSize, shardGeometry, sodGeometry, splinterGeometry } from './rubble';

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

test('no piece is a box or regular solid: its faces look every which way', () => {
  for (const geo of [rubbleGeometry(2), shardGeometry(3), sodGeometry(4), plankGeometry(5), logGeometry(6)]) {
    const n = geo.getAttribute('normal');
    const dirs = new Set<string>();
    let square = 0;
    for (let i = 0; i < n.count; i++) {
      dirs.add(`${n.getX(i).toFixed(1)},${n.getY(i).toFixed(1)},${n.getZ(i).toFixed(1)}`);
      if (Math.max(Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))) > 0.99) square++;
    }
    expect(dirs.size).toBeGreaterThan(8);
    expect(square / n.count).toBeLessThan(0.5);
  }
});

test('a plank is long and thin', () => {
  const geo = plankGeometry(2);
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  expect(b.max.z - b.min.z).toBeGreaterThan(4 * (b.max.y - b.min.y));
});

const extent = (geo: { computeBoundingBox(): void; boundingBox: { max: { x: number; y: number; z: number }; min: { x: number; y: number; z: number } } | null }) => {
  geo.computeBoundingBox();
  const b = geo.boundingBox!;
  return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z].sort((a, c) => a - c);
};

test('a shard of stone is long and pointed, not a block', () => {
  const [lo, , hi] = extent(shardGeometry(4));
  expect(hi).toBeGreaterThan(2.2 * lo);
  expect(shardGeometry(1).getAttribute('position').array).not.toEqual(shardGeometry(2).getAttribute('position').array);
});

test('a broken log is bark round its sides and bare wood at its torn ends', () => {
  const geo = logGeometry(3);
  const [lo, , hi] = extent(geo);
  expect(hi).toBeGreaterThan(2 * lo);
  const n = geo.getAttribute('normal');
  const c = geo.getAttribute('color');
  let ends = 0;
  let sides = 0;
  for (let i = 0; i < n.count; i++) {
    const lum = c.getX(i) + c.getY(i) + c.getZ(i);
    if (Math.abs(n.getZ(i)) > 0.8) {
      ends++;
      expect(lum).toBeGreaterThan(1.2);
    } else if (Math.abs(n.getZ(i)) < 0.3) {
      sides++;
      expect(lum).toBeLessThan(1.2);
    }
  }
  expect(ends).toBeGreaterThan(0);
  expect(sides).toBeGreaterThan(0);
});

test('a splinter is a thin spike', () => {
  const [lo, , hi] = extent(splinterGeometry(2));
  expect(hi).toBeGreaterThan(8 * lo);
});
