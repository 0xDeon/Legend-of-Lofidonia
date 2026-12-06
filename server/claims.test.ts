import { afterEach, expect, test } from 'vitest';
import { openDb } from './db.ts';
import { createHub, type Conn, type Economy } from './hub.ts';
import { createSigner } from './voucher.ts';
import type { ClientMsg, ServerMsg } from '../src/net/protocol.ts';

const ISSUER = '0x' + '11'.repeat(32);
const WALLET = '0x' + 'ab'.repeat(32);
const signer = createSigner(Buffer.alloc(32, 7));

let db: ReturnType<typeof openDb>;
afterEach(() => db?.close());

const sponsored: { sender: string; kind: string }[] = [];

function setup(holding = { yetis: 0, bestTier: null as number | null, lofi: 0n }) {
  db = openDb(':memory:');
  sponsored.length = 0;
  const clock = { t: Date.UTC(2026, 11, 5, 12) };
  const eco: Economy = {
    issuer: ISSUER,
    signer,
    verifyLink: async (_address, _message, signature) => signature === 'good',
    holdings: async () => holding,
    sponsor: async (sender, kind) => {
      if (kind === 'bad') throw new Error('shop::steal is not sponsored.');
      sponsored.push({ sender, kind });
      return { bytes: 'tx-bytes', signature: 'sponsor-sig' };
    },
  };
  const hub = createHub(db, () => clock.t, eco);
  const inbox: ServerMsg[] = [];
  const conn: Conn = { send: (m) => inbox.push(m) };
  const say = (m: ClientMsg) => hub.message(conn, JSON.stringify(m));
  const last = <T extends ServerMsg['t']>(t: T) => [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
  say({ t: 'register', user: 'Aria', pass: 'secret1' });
  return { say, last, clock, inbox };
}

const link = (say: (m: ClientMsg) => unknown, signature = 'good') =>
  say({ t: 'wallet.link', address: WALLET, message: `Link ${WALLET} to Lophidonia account Aria`, signature });

test('a wallet links only with a valid signature, and its holdings become perks', async () => {
  const { say, last } = setup({ yetis: 1, bestTier: 2, lofi: 5n });
  await link(say, 'bad');
  expect(last('err')?.msg).toMatch(/signature/);
  await link(say);
  expect(last('wallet')).toEqual({ t: 'wallet', address: WALLET, perk: { flurryTint: true, yetiCompanion: true, dailyCapBonus: 300 } });
});

test('the link message must name the wallet and the account', async () => {
  const { say, last } = setup();
  await say({ t: 'wallet.link', address: WALLET, message: 'Link something else', signature: 'good' });
  expect(last('err')?.msg).toMatch(/message/);
});

test('earned shards become one signed voucher for the linked wallet', async () => {
  const { say, last } = setup();
  db.credit('Aria', 140, 'ghoul', Date.UTC(2026, 11, 5));
  await say({ t: 'claim.shards' });
  expect(last('err')?.msg).toMatch(/wallet/);
  await link(say);
  await say({ t: 'claim.shards' });
  const v = last('voucher')!;
  expect(v).toMatchObject({ kind: 0, amount: 140, issuer: ISSUER });
  const claim = { issuer: ISSUER, player: WALLET, kind: 0, amount: 140, nonce: v.nonce, expiresMs: v.expiresMs };
  expect(signer.verify(claim, Buffer.from(v.signature, 'hex'))).toBe(true);
  expect(last('points')?.total).toBe(0);
  // asking again before it is used returns the same voucher, not a second one
  await say({ t: 'claim.shards' });
  expect(last('voucher')!.nonce).toBe(v.nonce);
});

test('a voucher never exceeds what the chain lets one player claim in a day', async () => {
  const { say, last } = setup();
  db.credit('Aria', 2600, 'deer', Date.UTC(2026, 11, 4));
  await link(say);
  await say({ t: 'claim.shards' });
  expect(last('voucher')!.amount).toBe(1500);
  expect(last('points')?.total).toBe(1100);
});

test('a relic is claimable once its story item was collected', async () => {
  const { say, last } = setup();
  await link(say);
  await say({ t: 'claim.relic', relic: 1 });
  expect(last('err')?.msg).toMatch(/not been found/);
  await say({ t: 'story.collect', item: 'Hilt of Dawnsplitter' });
  await say({ t: 'claim.relic', relic: 1 });
  expect(last('voucher')).toMatchObject({ kind: 1, amount: 1 });
});

test('a Yeti holder earns more shards per day', async () => {
  const { say, last, clock } = setup({ yetis: 1, bestTier: 1, lofi: 0n });
  await link(say);
  say({ t: 'party.start', mode: 'expedition' });
  for (let i = 0; i < 1000; i++) {
    say({ t: 'score', why: 'game', kind: 'deer' });
    clock.t += 1000;
  }
  expect(last('points')?.total).toBe(2000);
});

test('the game pays gas only for a linked wallet, only for allowed actions, and only so often', async () => {
  const { say, last, clock } = setup();
  await say({ t: 'sponsor', kind: 'k' });
  expect(last('err')?.msg).toMatch(/wallet/);
  await link(say);
  await say({ t: 'sponsor', kind: 'bad' });
  expect(last('err')?.msg).toMatch(/not sponsored/);
  await say({ t: 'sponsor', kind: 'k' });
  expect(last('sponsored')).toEqual({ t: 'sponsored', bytes: 'tx-bytes', signature: 'sponsor-sig' });
  expect(sponsored).toEqual([{ sender: WALLET, kind: 'k' }]);
  for (let i = 0; i < 40; i++) await say({ t: 'sponsor', kind: 'k' });
  expect(sponsored.length).toBe(30);
  expect(last('err')?.msg).toMatch(/too many/i);
  clock.t += 3_600_000;
  await say({ t: 'sponsor', kind: 'k' });
  expect(sponsored.length).toBe(31);
});

test('gathered game becomes materials, at a plausible pace', async () => {
  const { say, last, clock } = setup();
  say({ t: 'gather', kind: 'Elk' });
  expect(last('materials')?.have).toEqual({ hide: 2, antler: 1, bone: 1 });
  say({ t: 'gather', kind: 'Hare' }); // too soon after the last
  say({ t: 'gather', kind: 'Dragon' }); // not game
  clock.t += 5_000;
  say({ t: 'gather', kind: 'Hare' });
  expect(last('materials')?.have).toEqual({ hide: 2, antler: 1, bone: 1, fur: 1 });
});

test('crafting takes the materials and signs a voucher for the recipe', async () => {
  const { say, last, clock } = setup();
  await link(say);
  for (let i = 0; i < 2; i++) {
    say({ t: 'gather', kind: 'Elk' });
    clock.t += 5_000;
  }
  await say({ t: 'craft', recipe: 2 }); // Antler Bridle: 2 antler, 2 hide
  const v = last('voucher')!;
  expect(v).toMatchObject({ kind: 2, amount: 2, issuer: ISSUER });
  expect(signer.verify({ issuer: ISSUER, player: WALLET, kind: 2, amount: 2, nonce: v.nonce, expiresMs: v.expiresMs }, Buffer.from(v.signature, 'hex'))).toBe(true);
  expect(last('materials')?.have).toEqual({ hide: 2, bone: 2 });
  await say({ t: 'craft', recipe: 2 });
  expect(last('err')?.msg).toMatch(/Not enough materials/);
  await say({ t: 'craft', recipe: 99 });
  expect(last('err')?.msg).toMatch(/no such recipe/);
});
