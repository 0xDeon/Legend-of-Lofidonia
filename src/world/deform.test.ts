import { createDeform } from './deform';

const flat = () => 5;
const noRiver = () => 1e9;

test('untouched ground keeps its height', () => {
  const d = createDeform(flat, noRiver);
  expect(d.height(10, -20)).toBe(5);
});

test('a crater sinks the middle and throws up a rim', () => {
  const d = createDeform(flat, noRiver);
  d.crater(0, 0, 6, 2);
  expect(d.height(0, 0)).toBeCloseTo(3, 1);
  expect(d.height(6.5, 0)).toBeGreaterThan(5);
  expect(d.height(20, 0)).toBe(5);
});

test('craters stack: a second blast digs deeper', () => {
  const d = createDeform(flat, noRiver);
  d.crater(0, 0, 6, 1.5);
  const once = d.height(0, 0);
  d.crater(0, 0, 6, 1.5);
  expect(d.height(0, 0)).toBeLessThan(once);
});

test('dry land never drops below the floor, so no water appears in a dry hole', () => {
  const d = createDeform(() => 1, noRiver);
  d.crater(0, 0, 8, 10);
  expect(d.height(0, 0)).toBeGreaterThanOrEqual(0.6);
});

test('the river and lake are left alone', () => {
  const d = createDeform(flat, (x) => Math.abs(x));
  d.crater(0, 0, 4, 2);
  expect(d.height(0, 0)).toBe(5);
});

test('a trench runs between two points and nowhere else', () => {
  const d = createDeform(flat, noRiver);
  d.trench(0, 0, 30, 0, 2, 1.5);
  expect(d.height(15, 0)).toBeLessThan(4);
  expect(d.height(15, 8)).toBe(5);
  expect(d.height(-8, 0)).toBe(5);
});

test('a trench given a start line digs nothing behind it (the caster keeps their footing)', () => {
  const d = createDeform(flat, noRiver);
  d.trench(2, 0, 30, 0, 3.6, 3, { x: 2, z: 0 });
  expect(d.height(0, 0)).toBe(5);
  expect(d.height(0.5, 2)).toBe(5);
  expect(d.height(8, 0)).toBeLessThan(3);
  d.trench(3, 0, 6, 0, 3.6, 3, { x: 2, z: 0 });
  expect(d.height(0, 0)).toBe(5);
});

test('listeners hear the box that changed', () => {
  const d = createDeform(flat, noRiver);
  const boxes: number[][] = [];
  d.onChange((b) => boxes.push([b.x0, b.z0, b.x1, b.z1]));
  d.crater(10, 10, 4, 1);
  expect(boxes.length).toBe(1);
  const [x0, z0, x1, z1] = boxes[0];
  expect(x0).toBeLessThanOrEqual(6);
  expect(x1).toBeGreaterThanOrEqual(14);
  expect(z0).toBeLessThanOrEqual(6);
  expect(z1).toBeGreaterThanOrEqual(14);
});

test('a trench carved again along the same line stays the same depth (a moving blast digs it frame by frame)', () => {
  const d = createDeform(flat, noRiver);
  d.trench(0, 0, 10, 0, 2, 1.5);
  const once = d.height(5, 0);
  for (let x = 0; x < 10; x += 0.5) d.trench(x, 0, x + 0.5, 0, 2, 1.5);
  expect(d.height(5, 0)).toBeCloseTo(once, 5);
});

const healFor = (d: ReturnType<typeof createDeform>, from: number, secs: number) => {
  for (let t = from; t <= from + secs; t += 0.5) d.heal(t, 0.5);
};

test('torn ground mends itself once it has been left alone for five minutes', () => {
  const d = createDeform(flat, noRiver);
  d.heal(0, 0);
  d.crater(0, 0, 6, 2);
  healFor(d, 0, 290);
  expect(d.height(0, 0)).toBeLessThan(3.5);
  healFor(d, 290, 60);
  expect(d.height(0, 0)).toBeCloseTo(5, 2);
});

test('fresh damage waits its own five minutes even next to old damage that is mending', () => {
  const d = createDeform(flat, noRiver);
  d.heal(0, 0);
  d.crater(0, 0, 4, 2);
  healFor(d, 0, 200);
  d.crater(12, 0, 4, 2);
  healFor(d, 200, 150);
  expect(d.height(0, 0)).toBeCloseTo(5, 2);
  expect(d.height(12, 0)).toBeLessThan(3.5);
});

test('mending ground tells whoever draws it, and says which box mended', () => {
  const d = createDeform(flat, noRiver);
  const mended: number[] = [];
  d.onHeal((b, k) => mended.push(k + b.x0 * 0));
  d.heal(0, 0);
  d.crater(0, 0, 4, 2);
  healFor(d, 0, 340);
  expect(mended.length).toBeGreaterThan(0);
});

test('a shattered crater sinks the middle but heaves its floor unevenly, unlike a plain bowl', () => {
  let k = 7;
  const r = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
  const plain = createDeform(flat, noRiver);
  plain.crater(0, 0, 6, 2);
  const shat = createDeform(flat, noRiver);
  shat.shatter(0, 0, 6, 2, r);
  let mid = 0;
  let apart = 0;
  for (let z = -2; z <= 2; z++) for (let x = -2; x <= 2; x++) mid += shat.height(x, z) / 25;
  for (let z = -6; z <= 6; z++) for (let x = -6; x <= 6; x++) apart += Math.abs(shat.height(x, z) - plain.height(x, z)) / 169;
  expect(mid).toBeLessThan(4.2);
  expect(shat.height(20, 0)).toBe(5);
  expect(apart).toBeGreaterThan(0.05);
});

test('a huge shattered crater breaks into plates, not spikes', () => {
  let k = 11;
  const r = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
  const d = createDeform(flat, noRiver);
  d.shatter(0, 0, 14, 6, r);
  let top = -Infinity;
  for (let z = -18; z <= 18; z++) for (let x = -18; x <= 18; x++) top = Math.max(top, d.height(x, z));
  expect(top - 5).toBeLessThan(3);
  // no wall in it steeper than about 50 degrees
  let steep = 0;
  for (let z = -18; z <= 18; z += 2) for (let x = -18; x <= 18; x += 2) steep = Math.max(steep, Math.abs(d.height(x + 2, z) - d.height(x, z)) / 2, Math.abs(d.height(x, z + 2) - d.height(x, z)) / 2);
  expect(steep).toBeLessThan(1.2);
});

test('protected ground is never torn up, even by a crater right on it', () => {
  const d = createDeform(flat, noRiver);
  d.protect(0, 0, 4);
  d.shatter(0, 0, 10, 4);
  expect(d.height(0, 0)).toBe(5);
  expect(d.height(8, 0)).toBeLessThan(5);
});
