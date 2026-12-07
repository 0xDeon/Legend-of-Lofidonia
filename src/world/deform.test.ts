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
