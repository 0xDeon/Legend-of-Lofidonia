import { MOVESETS, chooseAttack, comboStep, blocks } from './moveset';
import { WEAPONS } from './weapons';

test('every weapon has a 4+ hit combo, a run attack, an air attack, a heavy and a block', () => {
  for (const w of WEAPONS) {
    const m = MOVESETS[w];
    expect(m.combo.length).toBeGreaterThanOrEqual(4);
    expect(new Set(m.combo.map((c) => c.clip)).size).toBe(m.combo.length);
    for (const k of ['run', 'air', 'heavy', 'slide'] as const) expect(m[k].clip).toBeTruthy();
    expect(m.block.idle).toBeTruthy();
    expect(m.block.hit).toBeTruthy();
  }
});

test('combo advances when the next press comes soon after the swing, else restarts', () => {
  let c = { step: -1, endsAt: 0 };
  c = comboStep(c, 0, 1.0, 5);
  expect(c.step).toBe(0);
  c = comboStep(c, 1.1, 1.0, 5); // pressed 0.1s after the swing ended
  expect(c.step).toBe(1);
  c = comboStep(c, 2.4, 1.0, 5);
  expect(c.step).toBe(2);
  c = comboStep(c, 6, 1.0, 5); // long pause
  expect(c.step).toBe(0);
});

test('the situation picks the attack: sprinting, airborne, sliding, heavy or combo', () => {
  expect(chooseAttack('sword', { air: true, sprint: false, slide: false, heavy: false }, 0).clip).toBe(MOVESETS.sword.air.clip);
  expect(chooseAttack('sword', { air: false, sprint: true, slide: false, heavy: false }, 0).clip).toBe(MOVESETS.sword.run.clip);
  expect(chooseAttack('axe', { air: false, sprint: false, slide: true, heavy: false }, 0).clip).toBe(MOVESETS.axe.slide.clip);
  expect(chooseAttack('great', { air: false, sprint: false, slide: false, heavy: true }, 0).clip).toBe(MOVESETS.great.heavy.clip);
  expect(chooseAttack('fists', { air: false, sprint: false, slide: false, heavy: false }, 2).clip).toBe(MOVESETS.fists.combo[2].clip);
});

test('a block stops hits from the front, not from behind', () => {
  const me = { x: 0, z: 0, yaw: 0 }; // facing +z
  expect(blocks(me, { x: 0, z: 2 })).toBe(true);
  expect(blocks(me, { x: 1.5, z: 1.5 })).toBe(true);
  expect(blocks(me, { x: 0, z: -2 })).toBe(false);
});
