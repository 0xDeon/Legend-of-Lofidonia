import { expect, test } from 'vitest';
import { checkSponsorable } from '../../server/sponsor.ts';
import { IDS, buyHorseTx, buyWithShardsTx, claimTx } from './chain';

const ME = '0x' + 'ab'.repeat(32);
const T1 = '0x' + '01'.repeat(32);
const T2 = '0x' + '02'.repeat(32);
const voucher = { t: 'voucher' as const, kind: 0, amount: 140, nonce: 7, expiresMs: 9, signature: '11'.repeat(64), issuer: IDS.issuer };

const calls = (tx: ReturnType<typeof claimTx>) =>
  tx.getData().commands.filter((c) => c.$kind === 'MoveCall').map((c) => `${c.MoveCall!.module}::${c.MoveCall!.function}`);

test('a shards voucher becomes a shard::claim the sponsor accepts', () => {
  const tx = claimTx(voucher);
  expect(calls(tx)).toEqual(['shard::claim']);
  expect(checkSponsorable(tx.getData(), [IDS.pkg, IDS.call])).toBeNull();
});

test('a relic voucher becomes a relic::claim', () => {
  expect(calls(claimTx({ ...voucher, kind: 1, amount: 1 }))).toEqual(['relic::claim']);
});

test('buying joins all shard tokens, splits off the exact price and keeps the item', () => {
  const tx = buyWithShardsTx([T1, T2], 200, 'skin.lofi.aurora', ME);
  expect(calls(tx)).toEqual(['token::join', 'token::split', 'shop::buy_with_shards']);
  expect(tx.getData().commands.at(-1)!.$kind).toBe('TransferObjects');
  expect(checkSponsorable(tx.getData(), [IDS.pkg, IDS.call])).toBeNull();
});

test('a horse is bought from one token without joining', () => {
  const tx = buyHorseTx([T1], 300);
  expect(calls(tx)).toEqual(['token::split', 'shop::buy_horse']);
  expect(checkSponsorable(tx.getData(), [IDS.pkg, IDS.call])).toBeNull();
});
