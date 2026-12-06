import { expect, test } from 'vitest';
import { checkSponsorable } from '../../server/sponsor.ts';
import { COSMETIC_TYPE, IDS } from './chain';
import { buyTx, listTx, openListings, royaltyFor } from './market';

const K = { id: '0x' + '1'.repeat(64), cap: '0x' + '2'.repeat(64) };
const ITEM = '0x' + '3'.repeat(64);
const ME = '0x' + '4'.repeat(64);

test('only the newest kiosk event per item counts, so sold and delisted items drop out', () => {
  const e = (kind: 'listed' | 'purchased' | 'delisted', id: string, at: number, price?: bigint) => ({ kind, kiosk: 'k', id, at, price });
  expect(
    openListings([e('listed', 'a', 1, 10n), e('purchased', 'a', 2), e('listed', 'b', 1, 5n), e('delisted', 'c', 3), e('listed', 'c', 2, 7n), e('listed', 'b', 4, 6n)]),
  ).toEqual([{ kiosk: 'k', id: 'b', price: 6n }]);
});

test('the royalty is 5% of the price', () => {
  expect(royaltyFor(2n * 1_000_000_000n)).toBe(100_000_000n);
});

test('listing is sponsored, opening a kiosk on the way if needed', () => {
  for (const kiosk of [null, K]) {
    const tx = listTx({ kiosk, item: ITEM, type: COSMETIC_TYPE, price: 1n, owner: ME });
    expect(checkSponsorable(tx.getData(), [IDS.pkg, IDS.call])).toBeNull();
  }
});

test('buying spends the gas coin, so the buyer pays and the game does not sponsor it', () => {
  const tx = buyTx({ kiosk: K.id, id: ITEM, type: COSMETIC_TYPE, price: 1n, name: '', item: '' }, ME);
  expect(checkSponsorable(tx.getData(), [IDS.pkg, IDS.call])).toMatch(/gas coin/);
});
