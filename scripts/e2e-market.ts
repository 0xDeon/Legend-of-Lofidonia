// Live check of the Kiosk market: a seller with no SUI crafts an item and lists it (gas paid by the
// game), a buyer with testnet SUI buys it paying the royalty, and the seller collects the sale.
//   npx vite-node scripts/e2e-market.ts
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64, toHex } from '@mysten/sui/utils';
import { loadEconomy } from '../server/sui.ts';
import { CLAIM_KIND } from '../server/voucher.ts';
import { COSMETIC_TYPE, craftTx } from '../src/economy/chain.ts';
import { client, createEconomyClient } from '../src/economy/economy.ts';
import { MIST, buyTx, listTx, withdrawTx } from '../src/economy/market.ts';
import dep from '../deployments/testnet.json';

const eco = loadEconomy(resolve(import.meta.dirname, '..'))!;
const sui = client();
const seller = new Ed25519Keypair();
const buyer = new Ed25519Keypair();
const view = createEconomyClient({ net: { state: { user: null }, send() {}, on: () => () => {} } });

async function sponsored(who: Ed25519Keypair, tx: Transaction) {
  const address = who.toSuiAddress();
  const kind = await tx.build({ client: sui, onlyTransactionKind: true });
  const s = await eco.sponsor(address, toBase64(kind));
  const bytes = fromBase64(s.bytes);
  return execute(bytes, [(await who.signTransaction(bytes)).signature, s.signature]);
}
async function selfPaid(who: Ed25519Keypair, tx: Transaction) {
  tx.setSender(who.toSuiAddress());
  const bytes = await tx.build({ client: sui });
  return execute(bytes, [(await who.signTransaction(bytes)).signature]);
}
async function execute(bytes: Uint8Array, signatures: string[]) {
  const r = await sui.executeTransaction({ transaction: bytes, signatures, include: { effects: true } });
  if (!r.Transaction) throw new Error(`failed: ${JSON.stringify(r.FailedTransaction?.effects?.status)}`);
  await sui.waitForTransaction({ digest: r.Transaction.digest });
  return r.Transaction.digest;
}
const policyBalance = async () => {
  const { object } = await sui.getObject({ objectId: dep.lophidonia.objects['TransferPolicy<Cosmetic>'], include: { json: true } });
  return BigInt(((object.json ?? {}) as { balance?: string }).balance ?? 0);
};

const s = seller.toSuiAddress();
const b = buyer.toSuiAddress();
console.log(`seller ${s} (no SUI), buyer ${b}`);
// the buyer gets 0.2 SUI from the CLI's active address
execFileSync(process.env.SUI_BIN ?? 'sui', ['client', 'ptb', '--split-coins', 'gas', '[200000000]', '--assign', 'c', '--transfer-objects', '[c]', `@${b}`, '--gas-budget', '10000000'], { stdio: 'ignore' });

const v = { kind: 2, amount: 4, nonce: Date.now(), expiresMs: Date.now() + 600_000 };
const sig = toHex(eco.signer.sign({ issuer: eco.issuer, player: s, kind: CLAIM_KIND.craft, ...v }));
console.log('craft', await sponsored(seller, craftTx({ t: 'voucher', issuer: eco.issuer, signature: sig, ...v }, s)));

let inv = await view.inventory(s);
const item = inv.cosmetics[0];
console.log('list', await sponsored(seller, listTx({ kiosk: inv.kiosk, item: item.id, type: COSMETIC_TYPE, price: MIST / 100n, owner: s })));
inv = await view.inventory(s);

let found = (await view.market()).find((l) => l.id === item.id);
for (let i = 0; !found && i < 10; i++) {
  await new Promise((r) => setTimeout(r, 3000));
  found = (await view.market()).find((l) => l.id === item.id);
}
if (!found) throw new Error('listing not visible in market');
console.log('market shows', found.name, `${Number(found.price) / Number(MIST)} SUI`);

const before = await policyBalance();
for (let i = 0; i < 20 && (await view.inventory(b)).sui === 0n; i++) await new Promise((r) => setTimeout(r, 3000));
console.log('buy', await selfPaid(buyer, buyTx(found, b)));
console.log('buyer owns', (await view.inventory(b)).items, 'royalty', (await policyBalance()) - before, 'MIST');

console.log('proceeds', await view.proceeds(inv), 'MIST');
console.log('collect', await sponsored(seller, withdrawTx({ kiosk: inv.kiosk!, owner: s })));
console.log('seller SUI', (await view.inventory(s)).sui, 'MIST');
