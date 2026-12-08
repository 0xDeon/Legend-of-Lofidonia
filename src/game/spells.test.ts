import {
  SPELLS,
  SPELL_ORDER,
  dropPoint,
  blastFalloff,
  fireRadius,
  chargeOf,
  formMods,
  inLine,
  lobVelocity,
  ready,
  severDamage,
  severCuts,
  SEVER_CUTS,
  shatterBonus,
  startCooldown,
  type Forms,
} from './spells';

test('a spell is ready until cast, then waits out its cooldown', () => {
  let cd = {};
  expect(ready(cd, 'fire', 0)).toBe(true);
  cd = startCooldown(cd, 'fire', 10);
  expect(ready(cd, 'fire', 10 + SPELLS.fire.cooldown - 0.1)).toBe(false);
  expect(ready(cd, 'fire', 10 + SPELLS.fire.cooldown)).toBe(true);
  expect(ready(cd, 'lance', 10)).toBe(true);
});

test('holding charges from 0 to 1 over the spell hold time, never past it', () => {
  const max = SPELLS.eclipse.hold!;
  expect(chargeOf(0, max)).toBe(0);
  expect(chargeOf(max / 2, max)).toBeCloseTo(0.5);
  expect(chargeOf(max * 3, max)).toBe(1);
});

test('holding fire longer makes a bigger firestorm', () => {
  expect(fireRadius(1)).toBeGreaterThan(fireRadius(0) * 2);
  expect(fireRadius(0)).toBeGreaterThan(3);
});

test('every spell has its own key', () => {
  const keys = Object.values(SPELLS).map((s) => s.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(Object.keys(SPELLS)).toEqual(expect.arrayContaining(['fire', 'explosion', 'singularity', 'tornado']));
});

test('spells that land somewhere are aimed: held to place a marker, let go to drop them there', () => {
  for (const id of ['fire', 'explosion', 'singularity', 'tornado', 'thunder'] as const) expect(SPELLS[id].aim).toBeGreaterThan(0);
  for (const id of ['sever', 'shear', 'ascend', 'stillmind'] as const) expect(SPELLS[id].aim).toBeUndefined();
  expect(SPELL_ORDER).toContain('thunder');
});

test('an aimed spell lands no closer than a few metres and no farther than its reach', () => {
  const me = { x: 0, z: 0 };
  expect(Math.hypot(...Object.values(dropPoint(me, { x: 1, z: 0 }, 6, 80)))).toBeCloseTo(6);
  expect(dropPoint(me, { x: 200, z: 0 }, 6, 80)).toEqual({ x: 80, z: 0 });
  expect(dropPoint(me, { x: 30, z: 40 }, 6, 80)).toEqual({ x: 30, z: 40 });
});

test('blast is full at the centre, weaker at the edge, nothing outside', () => {
  expect(blastFalloff(0, 5)).toBe(1);
  expect(blastFalloff(4.9, 5)).toBeLessThan(0.5);
  expect(blastFalloff(4.9, 5)).toBeGreaterThan(0);
  expect(blastFalloff(5.1, 5)).toBe(0);
});

test('a lobbed throw lands on its target after the flight time', () => {
  const from = { x: 0, y: 1.5, z: 0 };
  const to = { x: 12, y: 0, z: -5 };
  const T = 1.1;
  const v = lobVelocity(from, to, T);
  const g = 9.8;
  expect(from.x + v.x * T).toBeCloseTo(to.x);
  expect(from.z + v.z * T).toBeCloseTo(to.z);
  expect(from.y + v.y * T - 0.5 * g * T * T).toBeCloseTo(to.y);
});

test('inLine: inside a band ahead of the caster, not behind or off to the side', () => {
  const from = { x: 0, z: 0 };
  const dir = { x: 0, z: 1 };
  expect(inLine(from, dir, 20, 1.5, { x: 0.5, z: 10 })).toBe(true);
  expect(inLine(from, dir, 20, 1.5, { x: 3, z: 10 })).toBe(false);
  expect(inLine(from, dir, 20, 1.5, { x: 0, z: -2 })).toBe(false);
  expect(inLine(from, dir, 20, 1.5, { x: 0, z: 22 })).toBe(false);
});

test('Sever cuts deeper into tougher foes', () => {
  expect(severDamage(650)).toBeGreaterThan(severDamage(45));
  expect(severDamage(45)).toBeGreaterThan(20);
});

test('a frozen foe shatters for bonus damage; an unfrozen one does not', () => {
  const frozen = new Map([[3, 10]]);
  expect(shatterBonus(frozen, 3, 9)).toBeGreaterThan(0);
  expect(shatterBonus(frozen, 3, 11)).toBe(0);
  expect(shatterBonus(frozen, 4, 9)).toBe(0);
});

test('forms: Ascend hits harder and moves faster while it lasts; Stillmind dodges', () => {
  const none: Forms = {};
  expect(formMods(none, 0)).toEqual({ damage: 1, speed: 1, dodge: false });
  const up: Forms = { ascend: 5 + SPELLS.ascend.lasts! };
  const m = formMods(up, 6);
  expect(m.damage).toBeGreaterThan(1);
  expect(m.speed).toBeGreaterThan(1);
  expect(m.dodge).toBe(false);
  expect(formMods(up, 5 + SPELLS.ascend.lasts! + 0.1).damage).toBe(1);
  expect(formMods({ stillmind: 20 }, 10).dodge).toBe(true);
});

test('sever is held: the cuts gather one by one up to ten, never more', () => {
  const hold = SPELLS.sever.hold!;
  expect(SEVER_CUTS).toBe(10);
  expect(severCuts(0)).toBe(0);
  expect(severCuts(chargeOf(hold * 0.35, hold))).toBe(3);
  expect(severCuts(chargeOf(hold * 0.95, hold))).toBe(9);
  expect(severCuts(chargeOf(hold, hold))).toBe(10);
  expect(severCuts(chargeOf(hold * 5, hold))).toBe(10);
});
