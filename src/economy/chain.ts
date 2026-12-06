import { Transaction, type TransactionObjectArgument } from '@mysten/sui/transactions';
import { fromHex } from '@mysten/sui/utils';
import dep from '../../deployments/testnet.json';
import type { ServerMsg } from '../net/protocol';

/** Where the game lives on Sui testnet (deployments/testnet.json). */
export const IDS = {
  /** the package as first published: its types keep this ID */
  pkg: dep.lophidonia.packageId,
  /** the newest upgrade: call functions here */
  call: dep.lophidonia.latestId ?? dep.lophidonia.packageId,
  shards: dep.lophidonia.objects.Shards,
  shop: dep.lophidonia.objects.Shop,
  relics: dep.lophidonia.objects.Relics,
  issuer: dep.setup.objects.Issuer,
  vault: dep.setup.objects['Vault<LOFI>'],
  faucet: dep.mock_lofi.objects.Faucet,
};
/** Item art stored on Walrus: append an identifier such as `horse-3`. */
export const ART: string = dep.art.base;
export const LOFI_TYPE = `${dep.mock_lofi.packageId}::lofi::LOFI`;
export const LOFI_DECIMALS = 1_000_000_000n;
export const SHARD_TYPE = `${IDS.pkg}::shard::SHARD`;
export const TOKEN_TYPE = `0x2::token::Token<${SHARD_TYPE}>`;
export const COSMETIC_TYPE = `${IDS.pkg}::cosmetic::Cosmetic`;
export const HORSE_TYPE = `${IDS.pkg}::horse::Horse`;
export const RELIC_TYPE = `${IDS.pkg}::relic::Relic`;

type Voucher = Extract<ServerMsg, { t: 'voucher' }>;

/** Redeem a server voucher: shards (kind 0), a relic (kind 1) or a crafted item (kind 2, see `craftTx`). */
export function claimTx(v: Voucher) {
  const tx = new Transaction();
  const target = v.kind === 0 ? `${IDS.call}::shard::claim` : `${IDS.call}::relic::claim`;
  tx.moveCall({
    target,
    arguments: [
      tx.object(v.kind === 0 ? IDS.shards : IDS.relics),
      tx.object(IDS.issuer),
      tx.pure.u64(v.amount),
      tx.pure.u64(v.nonce),
      tx.pure.u64(v.expiresMs),
      tx.pure.vector('u8', [...fromHex(v.signature)]),
      tx.object.clock(),
    ],
  });
  return tx;
}

/** Gather the player's shard tokens into the first and split off exactly `price`. */
function pay(tx: Transaction, tokens: string[], price: number): TransactionObjectArgument {
  const [first, ...rest] = tokens;
  for (const t of rest) tx.moveCall({ target: '0x2::token::join', typeArguments: [SHARD_TYPE], arguments: [tx.object(first), tx.object(t)] });
  const [part] = tx.moveCall({ target: '0x2::token::split', typeArguments: [SHARD_TYPE], arguments: [tx.object(first), tx.pure.u64(price)] });
  return part;
}

export function buyWithShardsTx(tokens: string[], price: number, item: string, owner: string) {
  const tx = new Transaction();
  const [cosmetic] = tx.moveCall({
    target: `${IDS.call}::shop::buy_with_shards`,
    arguments: [tx.object(IDS.shop), tx.object(IDS.shards), pay(tx, tokens, price), tx.pure.string(item)],
  });
  tx.transferObjects([cosmetic], owner);
  return tx;
}

export function buyHorseTx(tokens: string[], price: number) {
  const tx = new Transaction();
  tx.moveCall({ target: `${IDS.call}::shop::buy_horse`, arguments: [tx.object(IDS.shop), tx.object(IDS.shards), pay(tx, tokens, price), tx.object.random()] });
  return tx;
}

/** Breed two of the player's horses; `fee` is `horse::breed_fee` for the pair. */
export function breedTx(tokens: string[], fee: number, a: string, b: string) {
  const tx = new Transaction();
  tx.moveCall({
    target: `${IDS.call}::shop::breed`,
    arguments: [tx.object(IDS.shop), tx.object(IDS.shards), tx.object(a), tx.object(b), pay(tx, tokens, fee), tx.object.random()],
  });
  return tx;
}

/** `horse::breed_fee`: the base doubles with each foal the busier parent already has, up to ten times. */
export const breedFee = (base: number, a: { foals: number }, b: { foals: number }) => base * 2 ** Math.min(Math.max(a.foals, b.foals), 10);

/** Take 1,000 mock LOFI from the testnet faucet. */
export function dripTx(owner: string) {
  const tx = new Transaction();
  const [coin] = tx.moveCall({ target: `${dep.mock_lofi.packageId}::lofi::drip`, arguments: [tx.object(IDS.faucet)] });
  tx.transferObjects([coin], owner);
  return tx;
}

/** Buy a premium item with exactly `price` LOFI (in its smallest unit); a share is burned, the rest funds the season. */
export function buyWithLofiTx(coins: string[], price: bigint, item: string, owner: string) {
  const tx = new Transaction();
  const [first, ...rest] = coins;
  if (rest.length) tx.mergeCoins(first, rest);
  const [part] = tx.splitCoins(first, [price]);
  const [cosmetic] = tx.moveCall({
    target: `${IDS.call}::shop::buy_with_lofi`,
    typeArguments: [LOFI_TYPE],
    arguments: [tx.object(IDS.shop), tx.object(IDS.vault), part, tx.pure.string(item)],
  });
  tx.transferObjects([cosmetic], owner);
  return tx;
}

/** Redeem a crafting voucher for the item its recipe (the voucher's amount) makes. */
export function craftTx(v: Voucher, owner: string) {
  const tx = new Transaction();
  const [item] = tx.moveCall({
    target: `${IDS.call}::shop::claim_crafted`,
    arguments: [
      tx.object(IDS.shop),
      tx.object(IDS.issuer),
      tx.pure.u64(v.amount),
      tx.pure.u64(v.nonce),
      tx.pure.u64(v.expiresMs),
      tx.pure.vector('u8', [...fromHex(v.signature)]),
      tx.object.clock(),
    ],
  });
  tx.transferObjects([item], owner);
  return tx;
}
