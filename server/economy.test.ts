import { afterEach, expect, test } from 'vitest';
import { openDb } from './db.ts';
import { EXPEDITION_FOES, FOE_RESPAWN_MS, createKillGate, dayStart, seasonPayouts } from './economy.ts';

let db: ReturnType<typeof openDb> | undefined;
afterEach(() => {
  db?.close();
  db = undefined;
});

test('a host can kill each camp foe once, then must wait for respawns', () => {
  const gate = createKillGate();
  const t0 = 1_000_000;
  for (let i = 0; i < EXPEDITION_FOES.brute; i++) expect(gate.allow('brute', t0 + i)).toBe(true);
  expect(gate.allow('brute', t0 + 10)).toBe(false);
  expect(gate.allow('ghoul', t0 + 10)).toBe(true);
  expect(gate.allow('brute', t0 + FOE_RESPAWN_MS)).toBe(true);
});

test('foes that never appear in an expedition cannot be killed there', () => {
  const gate = createKillGate();
  expect(gate.allow('vexra', 0)).toBe(false);
  expect(gate.allow('malvoryn', 0)).toBe(false);
  expect(gate.allow('dragon', 0)).toBe(false);
});

test('credits are written to the ledger and summed per UTC day', () => {
  db = openDb(':memory:');
  db.register('Aria', 'secret1');
  const day = Date.UTC(2026, 11, 4);
  expect(db.credit('Aria', 10, 'ghoul', day + 1000)).toBe(10);
  expect(db.credit('aria', 30, 'brute', day + 2000)).toBe(40);
  expect(db.earnedSince('Aria', day)).toBe(40);
  expect(db.earnedSince('Aria', day + 86_400_000)).toBe(0);
  expect(db.points('Aria')).toBe(40);
  expect(dayStart(day + 5000)).toBe(day);
});

test('a season pays half the pot to the top three linked players, 50/30/20, and skips players without a wallet', () => {
  const board = [
    { user: 'a', address: '0xa' },
    { user: 'nowallet', address: null },
    { user: 'b', address: '0xb' },
    { user: 'c', address: '0xc' },
    { user: 'd', address: '0xd' },
  ];
  expect(seasonPayouts(1_000n, board)).toEqual([
    { user: 'a', address: '0xa', amount: 250n },
    { user: 'b', address: '0xb', amount: 150n },
    { user: 'c', address: '0xc', amount: 100n },
  ]);
  expect(seasonPayouts(0n, board)).toEqual([]);
});
