import { flatDist, guidePoints } from './waypoint';

test('ground guides run from the player toward the target, evenly spaced, and stop short of it', () => {
  const pts = guidePoints({ x: 0, z: 0 }, { x: 0, z: 30 }, 7, 4, 3);
  expect(pts.map((p) => p.z)).toEqual([3, 7, 11, 15, 19, 23, 27]);
  expect(pts.every((p) => p.x === 0 && p.yaw === 0)).toBe(true);
  // close to the target: only the guides that fit before it
  expect(guidePoints({ x: 0, z: 0 }, { x: 10, z: 0 }, 7, 4, 3).map((p) => Math.round(p.x))).toEqual([3, 7]);
  expect(guidePoints({ x: 5, z: 5 }, { x: 5, z: 5 }, 7, 4, 3)).toEqual([]);
  expect(flatDist({ x: 0, z: 0 }, { x: 3, z: 4 })).toBe(5);
});
