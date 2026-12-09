import { ENEMY_TYPES, applyDamage, inArc, newEnemy, stepAir, stepEnemy, weaponHit, type Enemy } from './combat';

const target = { x: 0, z: 0 };

test('inArc: in front within range hits, behind or too far misses', () => {
  const me = { x: 0, z: -1.5, yaw: 0 }; // facing +z toward target
  expect(inArc(me, target, 2, 100)).toBe(true);
  expect(inArc({ ...me, yaw: Math.PI }, target, 2, 100)).toBe(false);
  expect(inArc({ x: 0, z: -3, yaw: 0 }, target, 2, 100)).toBe(false);
});

test('applyDamage reduces hp, clamps at zero and reports death once', () => {
  let h = { hp: 30, max: 30, dead: false };
  let r = applyDamage(h, 12);
  expect(r.hp).toBe(18);
  expect(r.died).toBe(false);
  r = applyDamage(r, 50);
  expect(r.hp).toBe(0);
  expect(r.died).toBe(true);
  h = { ...r };
  expect(applyDamage(h, 5).died).toBe(false);
});

test('weapons hit harder as they get heavier', () => {
  expect(weaponHit('great').damage).toBeGreaterThan(weaponHit('sword').damage);
  expect(weaponHit('sword').damage).toBeGreaterThan(weaponHit('fists').damage);
  expect(weaponHit('great').range).toBeGreaterThan(weaponHit('fists').range);
});

test('enemy idles far away, chases when the player is near, and attacks in range', () => {
  let e = newEnemy('ghoul', 0, 0, 1);
  const far = stepEnemy(e, { x: 60, z: 0 }, 0.1, 0);
  expect(far.enemy.state).toBe('idle');
  e = stepEnemy(e, { x: 8, z: 0 }, 0.1, 0).enemy;
  expect(e.state).toBe('chase');
  const x0 = e.x;
  e = stepEnemy(e, { x: 8, z: 0 }, 0.5, 0.1).enemy;
  expect(e.x).toBeGreaterThan(x0);
  e = { ...e, x: 7, z: 0 };
  const r = stepEnemy(e, { x: 8, z: 0 }, 0.05, 2);
  expect(r.enemy.state).toBe('windup');
});

test('a wind-up strikes once after its delay, then cools down', () => {
  let e: Enemy = { ...newEnemy('ghoul', 7, 0, 1), state: 'chase' };
  let t = 2;
  let r = stepEnemy(e, { x: 8, z: 0 }, 0.05, t);
  e = r.enemy;
  let strikes = 0;
  for (let i = 0; i < 60; i++) {
    t += 0.05;
    r = stepEnemy(e, { x: 8, z: 0 }, 0.05, t);
    e = r.enemy;
    if (r.strike) strikes++;
  }
  expect(strikes).toBeGreaterThanOrEqual(1);
  expect(strikes).toBeLessThanOrEqual(2);
});

test('dead enemies do nothing; every enemy type has sane stats', () => {
  const dead = { ...newEnemy('brute', 0, 0, 1), dead: true, hp: 0 };
  const r = stepEnemy(dead, { x: 1, z: 0 }, 0.1, 5);
  expect(r.strike).toBe(false);
  expect(r.enemy.x).toBe(0);
  for (const t of Object.values(ENEMY_TYPES)) {
    expect(t.hp).toBeGreaterThan(0);
    expect(t.damage).toBeGreaterThan(0);
    expect(t.reach).toBeGreaterThan(0.8);
  }
});

test('every third swing of a brute or boss is heavy (unblockable); goblins never swing heavy', () => {
  const swings = (kind: 'ghoul' | 'brute' | 'vexra') => {
    let e: Enemy = { ...newEnemy(kind, 7, 0, 1), state: 'chase' };
    const heavy: boolean[] = [];
    for (let t = 0; heavy.length < 6 && t < 60; t += 0.05) {
      const was = e.state;
      e = stepEnemy(e, { x: 8, z: 0 }, 0.05, t).enemy;
      if (e.state === 'windup' && was !== 'windup') heavy.push(e.heavy);
    }
    return heavy;
  };
  expect(swings('ghoul')).toEqual([false, false, false, false, false, false]);
  expect(swings('brute')).toEqual([false, false, true, false, false, true]);
  expect(swings('vexra')).toEqual([false, false, true, false, false, true]);
});

test('a heavy swing winds up longer, so it can be read and dodged', () => {
  const windup = (heavy: boolean) => {
    let e: Enemy = { ...newEnemy('brute', 7, 0, 1), state: 'windup', stateAt: 0, heavy };
    let t = 0;
    while (e.state === 'windup' && t < 5) e = stepEnemy(e, { x: 8, z: 0 }, 0.01, (t += 0.01)).enemy;
    return t;
  };
  expect(windup(true)).toBeGreaterThan(windup(false) * 1.2);
});

test('a launched body rises, falls back and settles on the ground', () => {
  let a = { y: 0, vy: 8 };
  let peak = 0;
  for (let i = 0; i < 200; i++) {
    a = stepAir(a, 1 / 60);
    peak = Math.max(peak, a.y);
  }
  expect(peak).toBeGreaterThan(2);
  expect(a).toEqual({ y: 0, vy: 0 });
});
