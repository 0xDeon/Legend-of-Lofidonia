// Live check of the Store's transaction builders: a new wallet with no SUI claims Shards, buys two
// horses and breeds them, takes test LOFI and buys a premium skin, and crafts an item, with the game
// paying gas.
//   npx vite-node scripts/e2e-store.ts           everything
//   npx vite-node scripts/e2e-store.ts craft     only crafting
import { resolve } from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64, toHex } from '@mysten/sui/utils';
import { loadEconomy } from '../server/sui.ts';
import { CLAIM_KIND } from '../server/voucher.ts';
import { LOFI_DECIMALS, breedFee, breedTx, buyHorseTx, buyWithLofiTx, claimTx, craftTx, dripTx } from '../src/economy/chain.ts';
import { client, createEconomyClient } from '../src/economy/economy.ts';

const eco = loadEconomy(resolve(import.meta.dirname, '..'))!;
const sui = client();
const player = new Ed25519Keypair();
const address = player.toSuiAddress();
console.log(`new player ${address} (no SUI)`);

async function run(tx: Transaction) {
  tx.setSender(address);
  const kind = await tx.build({ client: sui, onlyTransactionKind: true });
  const s = await eco.sponsor(address, toBase64(kind));
  const bytes = fromBase64(s.bytes);
  const r = await sui.executeTransaction({ transaction: bytes, signatures: [(await player.signTransaction(bytes)).signature, s.signature], include: { effects: true } });
  if (!r.Transaction) throw new Error(`failed: ${JSON.stringify(r.FailedTransaction?.effects?.status)}`);
  await sui.waitForTransaction({ digest: r.Transaction.digest });
  return r.Transaction.digest;
}

const view = createEconomyClient({ net: { state: { user: null }, send() {}, on: () => () => {} } });
const inventory = () => view.inventory(address);

const only = process.argv[2];
if (!only) {
  const v = { kind: 0, amount: 750, nonce: Date.now(), expiresMs: Date.now() + 600_000 };
  const signature = toHex(eco.signer.sign({ issuer: eco.issuer, player: address, kind: CLAIM_KIND.shards, ...v }));
  console.log('claim', await run(claimTx({ t: 'voucher', issuer: eco.issuer, signature, ...v })));
  for (let i = 0; i < 2; i++) {
    const inv = await inventory();
    console.log('horse', await run(buyHorseTx(inv.tokens, 300)));
  }
  const inv = await inventory();
  const [a, b] = inv.horses;
  const fee = breedFee(150, a, b);
  console.log('breed', fee, await run(breedTx(inv.tokens, fee, a.id, b.id)));
  const after = await inventory();
  console.log(after.horses.map((h) => `${h.name} gen ${h.generation} foals ${h.foals}`), 'shards left', after.shards);

  const before = await view.vault();
  console.log('drip', await run(dripTx(address)));
  console.log('mystic skin', await run(buyWithLofiTx((await inventory()).lofiCoins, 100n * LOFI_DECIMALS, 'skin:lofi:mystic', address)));
  const end = await inventory();
  const vault = await view.vault();
  console.log('items', end.items, 'lofi left', Number(end.lofi / LOFI_DECIMALS));
  console.log(`pot ${before.pot} -> ${vault.pot}, burned ${before.burned} -> ${vault.burned}`);
}

const recipe = { kind: 2, amount: 1, nonce: Date.now(), expiresMs: Date.now() + 600_000 };
const craftSig = toHex(eco.signer.sign({ issuer: eco.issuer, player: address, kind: CLAIM_KIND.craft, ...recipe }));
console.log('craft', await run(craftTx({ t: 'voucher', issuer: eco.issuer, signature: craftSig, ...recipe }, address)));
console.log('items', (await inventory()).items);
