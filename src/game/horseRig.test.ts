import { gaitMix, gaitClips, GALLOP_SPEED, labour, WALK_SPEED } from './horseRig';

test('gaits cross-fade with speed: walk, then trot, then gallop, always adding to one', () => {
  for (const v of [0, 1.5, 3, 5, 8, 12]) {
    const m = gaitMix(v);
    expect(m.walk + m.trot + m.gallop).toBeCloseTo(1);
  }
  expect(gaitMix(1).walk).toBe(1);
  expect(gaitMix(5).trot).toBe(1);
  expect(gaitMix(11).gallop).toBe(1);
});

test('clip weights always add to one, standing still is all idle', () => {
  for (const v of [0, 0.3, 1, 2, 3.5, 5, 7, 11, 14]) {
    const c = gaitClips(v);
    expect(c.idle + c.walk + c.gallop).toBeCloseTo(1);
  }
  expect(gaitClips(0)).toMatchObject({ idle: 1, walk: 0, gallop: 0 });
});

test('the walk clip plays at its own pace at walking speed, the gallop at galloping speed', () => {
  expect(gaitClips(WALK_SPEED)).toMatchObject({ walk: 1, walkRate: 1 });
  const g = gaitClips(GALLOP_SPEED);
  expect(g.gallop).toBe(1);
  expect(g.gallopRate).toBeCloseTo(1);
});

test('a trot is a quickened walk handing over to a slow gallop, and rates never run wild', () => {
  const t = gaitClips(4.5);
  expect(t.walk).toBeGreaterThan(0);
  expect(t.gallop).toBeGreaterThan(0);
  expect(t.walkRate).toBeGreaterThan(1);
  for (const v of [0, 0.2, 20]) {
    const c = gaitClips(v);
    expect(c.walkRate).toBeGreaterThanOrEqual(0.5);
    expect(c.walkRate).toBeLessThanOrEqual(2.2);
    expect(c.gallopRate).toBeGreaterThanOrEqual(0.6);
    expect(c.gallopRate).toBeLessThanOrEqual(1.4);
  }
});

test('in deep going the horse labours: shorter, higher, slower steps and a nodding head', () => {
  expect(labour(1)).toEqual({ stride: 1, lift: 1, rate: 1, bob: 1 });
  const l = labour(0.5);
  expect(l.stride).toBeCloseTo(0.5);
  expect(l.lift).toBeCloseTo(1.75);
  expect(l.rate).toBeCloseTo(0.8);
  expect(l.bob).toBeCloseTo(2);
});
