import { expect, test } from 'vitest';
import type { Relay } from '../net/protocol';
import { createRivals, rayToRival, spellDamage, type Rival } from './rivals';

const at = (user: string, x: number, z: number, more: Partial<Rival> = {}): Rival => ({ user, x, z, yaw: 0, hp: 100, open: true, ...more });

function setup(players: Rival[]) {
  const sent: Relay[] = [];
  const landed: string[] = [];
  const rivals = createRivals(() => players, { send: (m) => sent.push(m), landed: (r) => landed.push(r.user) });
  return { rivals, sent, landed };
}
const cam = null as never;

test('a blow reaches only the players it touches', () => {
  const { rivals, sent, landed } = setup([at('Bram', 1, 0), at('Cleo', 30, 0)]);
  expect(rivals.hit((p) => p.x < 5, 16, 2.5, { x: 0, z: 0 }, cam)).toBe(1);
  expect(sent).toEqual([{ k: 'hurt', user: 'Bram', dmg: 16, fx: 0, fz: 0, knock: 2.5, heavy: false }]);
  expect(landed).toEqual(['Bram']);
});

test('the fallen, the rolling and the newly risen cannot be hit', () => {
  const { rivals, sent } = setup([at('Bram', 1, 0, { hp: 0 }), at('Cleo', 1, 1, { open: false })]);
  expect(rivals.hit(() => true, 16, 1, { x: 0, z: 0 }, cam)).toBe(0);
  expect(sent).toEqual([]);
});

test('no single spell blow can take a full-health player down', () => {
  for (const raw of [3, 20, 75, 170, 260]) {
    expect(spellDamage(raw)).toBeGreaterThan(0);
    expect(spellDamage(raw)).toBeLessThanOrEqual(40);
  }
  expect(spellDamage(260)).toBeGreaterThan(spellDamage(75));
});

test('spells are scaled for players and go through a guard', () => {
  const { rivals, sent } = setup([at('Bram', 1, 0)]);
  rivals.spells.hit(() => true, 260, 22, { x: 0, z: 0 }, cam);
  expect(sent[0]).toMatchObject({ k: 'hurt', dmg: spellDamage(260), heavy: true });
});

test('a player keeps the same id as they move, so lock-on and once-only spells follow them', () => {
  const players = [at('Bram', 1, 0), at('Cleo', 9, 0)];
  const { rivals } = setup(players);
  const id = rivals.nearest(0, 0, 20)!.id;
  players[0] = at('Bram', 40, 0);
  expect(rivals.find(id)).toMatchObject({ x: 40 });
  expect(rivals.nearest(0, 0, 20)!.id).not.toBe(id);
  players.shift();
  expect(rivals.find(id)).toBeNull();
});

test('a pull is gathered up and sent a few times a second, not every frame', () => {
  const { rivals, sent } = setup([at('Bram', 10, 0)]);
  for (let i = 0; i < 12; i++) {
    rivals.spells.pull(0, 0, 26, 10, 0, 1 / 60);
    rivals.flush(1 / 60);
  }
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.length).toBeLessThanOrEqual(3);
  const s = sent[0] as Extract<Relay, { k: 'shove' }>;
  expect(s).toMatchObject({ k: 'shove', user: 'Bram' });
  expect(s.x).toBeLessThan(0);
});

test('the crosshair stops at the nearest player it rests on, not at the ground beyond', () => {
  const eye = { x: 0, y: 2, z: 0 };
  const ahead = { x: 0, y: 0, z: 1 };
  const players = [at('Bram', 0.2, 20), at('Cleo', 0, 40)];
  expect(rayToRival(eye, ahead, 100, players, () => 0.5)).toBeCloseTo(20, 0);
  expect(rayToRival(eye, { x: 1, y: 0, z: 0 }, 100, players, () => 0.5)).toBe(100);
  // over their heads
  expect(rayToRival(eye, ahead, 100, players, () => -5)).toBe(100);
  // the ground comes first
  expect(rayToRival(eye, ahead, 10, players, () => 0.5)).toBe(10);
});

test('a three-second storm of spell blows cannot take a player from full health to nothing', () => {
  const { rivals, sent } = setup([at('Bram', 1, 0)]);
  for (let t = 0; t < 3; t += 0.1) {
    rivals.spells.hit(() => true, 170, 0, { x: 0, z: 0 }, cam);
    rivals.flush(0.1);
  }
  const total = () => sent.reduce((sum, m) => sum + (m.k === 'hurt' ? m.dmg : 0), 0);
  expect(total()).toBeGreaterThan(50);
  expect(total()).toBeLessThan(100);
  // a sword is not held back by it
  rivals.hit(() => true, 16, 0, { x: 0, z: 0 }, cam);
  expect(sent.at(-1)).toMatchObject({ dmg: 16 });
});

test('a spell blow past the damage allowance is not counted as a hit', () => {
  const { rivals, sent } = setup([at('Bram', 1, 0)]);
  let counted = 0;
  for (let i = 0; i < 5; i++) counted += rivals.spells.hit(() => true, 260, 0, { x: 0, z: 0 }, cam);
  expect(sent.length).toBeLessThan(5);
  expect(counted).toBe(sent.length);
});
