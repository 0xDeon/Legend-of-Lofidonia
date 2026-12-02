import { gaitMix, legPose } from './horseRig';

test('gaits cross-fade with speed: walk, then trot, then gallop, always adding to one', () => {
  for (const v of [0, 1.5, 3, 5, 8, 12]) {
    const m = gaitMix(v);
    expect(m.walk + m.trot + m.gallop).toBeCloseTo(1);
  }
  expect(gaitMix(1).walk).toBe(1);
  expect(gaitMix(5).trot).toBe(1);
  expect(gaitMix(11).gallop).toBe(1);
});

test('a leg sweeps back while down and is lifted only while carried forward', () => {
  const g = { offset: { LH: 0, LF: 0.5, RH: 0.5, RF: 0 }, duty: 0.5, swing: 0.4, flex: 1, stride: 3, bob: 0, rock: 0 };
  expect(legPose(0, g)).toEqual({ angle: 0.4, lift: 0 });
  expect(legPose(0.25, g).angle).toBeCloseTo(0);
  expect(legPose(0.25, g).lift).toBe(0);
  expect(legPose(0.49, g).angle).toBeLessThan(-0.35);
  expect(legPose(0.75, g).lift).toBeCloseTo(1);
  expect(legPose(1.0, g)).toEqual(legPose(0, g));
});
