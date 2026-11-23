import { WEAPONS, WEAPON_INFO, comboNext, nextWeapon } from './weapons';

test('weapon cycle visits every weapon and wraps', () => {
  let w: (typeof WEAPONS)[number] = WEAPONS[0];
  const seen = new Set<string>([w]);
  for (let i = 0; i < WEAPONS.length; i++) {
    w = nextWeapon(w);
    seen.add(w);
  }
  expect(seen.size).toBe(WEAPONS.length);
  expect(nextWeapon(WEAPONS[WEAPONS.length - 1])).toBe(WEAPONS[0]);
});

test('every weapon has a stance and three attacks from the moves library', () => {
  for (const w of WEAPONS) {
    const info = WEAPON_INFO[w];
    expect(info.attacks).toHaveLength(3);
    for (const a of info.attacks) expect(a.startsWith(info.stance + '_')).toBe(true);
  }
  expect(WEAPON_INFO.fists.parts).toHaveLength(0);
  expect(WEAPON_INFO.sword.parts.map((p) => p.hand).sort()).toEqual(['l', 'r']);
});

test('combo advances within the window and resets after it', () => {
  let c = { step: -1, lastAt: -10 };
  c = comboNext(c, 0, 3);
  expect(c.step).toBe(0);
  c = comboNext(c, 0.5, 3);
  expect(c.step).toBe(1);
  c = comboNext(c, 1.0, 3);
  expect(c.step).toBe(2);
  c = comboNext(c, 1.5, 3);
  expect(c.step).toBe(0);
  c = comboNext(c, 5, 3);
  expect(c.step).toBe(0);
});
