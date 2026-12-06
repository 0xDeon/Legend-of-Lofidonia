import { expect, test } from 'vitest';
import type { ClientMsg, ServerMsg } from '../net/protocol';
import { createEconomyClient } from './economy';
import { gameWallet } from './wallet';

function fakeNet(reply: (m: ClientMsg) => ServerMsg | undefined) {
  const sent: ClientMsg[] = [];
  const listeners = new Set<(m: ServerMsg) => void>();
  return {
    sent,
    state: { user: 'Aria' as string | null },
    send(m: ClientMsg) {
      sent.push(m);
      const r = reply(m);
      if (r) queueMicrotask(() => listeners.forEach((l) => l(r)));
    },
    on(fn: (m: ServerMsg) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

test('the game wallet is created once and kept', () => {
  const store = memory();
  const a = gameWallet(store);
  expect(gameWallet(store).address).toBe(a.address);
  expect(a.address).toMatch(/^0x[0-9a-f]{64}$/);
});

test('linking signs a message naming the wallet and the account, and returns the perks', async () => {
  const perk = { flurryTint: false, yetiCompanion: true, dailyCapBonus: 300 };
  const net = fakeNet((m) => (m.t === 'wallet.link' ? { t: 'wallet', address: m.address, perk } : undefined));
  const eco = createEconomyClient({ net, run: async () => 'digest' });
  const w = gameWallet(memory());
  expect(await eco.link(w)).toEqual(perk);
  const sent = net.sent[0] as Extract<ClientMsg, { t: 'wallet.link' }>;
  expect(sent.message).toContain(w.address);
  expect(sent.message).toContain('Aria');
  expect(sent.signature).not.toBe('');
});

test('a server error rejects the request with its message', async () => {
  const net = fakeNet((m) => (m.t === 'claim.shards' ? { t: 'err', msg: 'No shards to claim yet.' } : undefined));
  const eco = createEconomyClient({ net, run: async () => 'digest' });
  await expect(eco.claimShards()).rejects.toThrow('No shards to claim yet.');
});

test('claiming shards runs the voucher as a transaction', async () => {
  const voucher: ServerMsg = { t: 'voucher', kind: 0, amount: 50, nonce: 1, expiresMs: 2, signature: '00'.repeat(64), issuer: '0x1' };
  const perk = { flurryTint: false, yetiCompanion: false, dailyCapBonus: 0 };
  const net = fakeNet((m) => (m.t === 'claim.shards' ? voucher : m.t === 'wallet.link' ? { t: 'wallet', address: m.address, perk } : undefined));
  const ran: string[] = [];
  const eco = createEconomyClient({
    net,
    run: async (tx) => {
      ran.push(tx.getData().commands.map((c) => c.MoveCall?.function).join());
      return 'digest-1';
    },
  });
  await eco.link(gameWallet(memory()));
  expect(await eco.claimShards()).toEqual({ amount: 50, digest: 'digest-1' });
  expect(ran).toEqual(['claim']);
});
