import { Transaction } from '@mysten/sui/transactions';
import { expect, test } from 'vitest';
import { checkSponsorable } from './sponsor.ts';

const PKG = '0x' + 'b1'.repeat(32);
const OBJ = (n: number) => '0x' + n.toString(16).padStart(64, '0');

test('claims, purchases and breeding in our package are sponsored', () => {
  const tx = new Transaction();
  tx.moveCall({ target: `${PKG}::shard::claim`, arguments: [tx.object(OBJ(1)), tx.object(OBJ(2)), tx.pure.u64(1), tx.pure.u64(1), tx.pure.u64(1), tx.pure.vector('u8', [1]), tx.object.clock()] });
  const [pay] = tx.moveCall({ target: '0x2::token::split', typeArguments: [`${PKG}::shard::SHARD`], arguments: [tx.object(OBJ(3)), tx.pure.u64(300)] });
  tx.moveCall({ target: `${PKG}::shop::buy_horse`, arguments: [tx.object(OBJ(4)), tx.object(OBJ(1)), pay, tx.object.random()] });
  expect(checkSponsorable(tx.getData(), PKG)).toBeNull();
});

test('calls outside our package are refused', () => {
  const tx = new Transaction();
  tx.moveCall({ target: '0x2::coin::zero', typeArguments: ['0x2::sui::SUI'] });
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});

test('admin functions in our package are refused', () => {
  const tx = new Transaction();
  tx.moveCall({ target: `${PKG}::vault::pay`, arguments: [tx.object(OBJ(1)), tx.object(OBJ(2)), tx.pure.address(OBJ(3)), tx.pure.u64(1)] });
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});

test('nothing may touch the sponsor’s gas coin', () => {
  const tx = new Transaction();
  const [coin] = tx.splitCoins(tx.gas, [1000]);
  tx.transferObjects([coin], OBJ(9));
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/gas/);
});

test('publishing is refused', () => {
  const tx = new Transaction();
  tx.publish({ modules: [], dependencies: [] });
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});

test('the mock LOFI faucet is sponsored only from its own package', () => {
  const FAUCET = '0x' + 'f'.repeat(64);
  const tx = new Transaction();
  const [coin] = tx.moveCall({ target: `${FAUCET}::lofi::drip`, arguments: [tx.object('0x5')] });
  tx.transferObjects([coin], '0x1');
  expect(checkSponsorable(tx.getData(), PKG, FAUCET)).toBeNull();
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});

test('every version of our package is sponsored after an upgrade', () => {
  const V2 = '0x' + 'e'.repeat(64);
  const tx = new Transaction();
  tx.moveCall({ target: `${V2}::shop::claim_crafted`, arguments: [tx.object('0x5')] });
  expect(checkSponsorable(tx.getData(), [PKG, V2])).toBeNull();
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});

test('sharing is sponsored only for a Kiosk', () => {
  const tx = new Transaction();
  tx.moveCall({ target: '0x2::transfer::public_share_object', typeArguments: [`${PKG}::shop::Shop`], arguments: [tx.object('0x5')] });
  expect(checkSponsorable(tx.getData(), PKG)).toMatch(/not sponsored/);
});
