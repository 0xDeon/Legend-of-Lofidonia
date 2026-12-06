// Live check of gas sponsoring: a brand-new wallet with no SUI claims Shards and buys a horse,
// with the game's sponsor paying gas, through the same code the server uses.
//   node scripts/e2e-sponsored.ts
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import { loadEconomy, TESTNET_FULLNODE } from '../server/sui.ts';
import { CLAIM_KIND } from '../server/voucher.ts';

const root = resolve(import.meta.dirname, '..');
const eco = loadEconomy(root)!;
const dep = JSON.parse(readFileSync(join(root, 'deployments', 'testnet.json'), 'utf8'));
const pkg: string = dep.lophidonia.packageId;
const { Shards, Shop } = dep.lophidonia.objects;
const client = new SuiGrpcClient({ network: 'testnet', baseUrl: TESTNET_FULLNODE });
const player = new Ed25519Keypair();
const address = player.toSuiAddress();
console.log(`new player ${address} (no SUI)`);

async function sponsored(build: (tx: Transaction) => void) {
  const tx = new Transaction();
  build(tx);
  const kind = await tx.build({ client, onlyTransactionKind: true });
  const { bytes, signature } = await eco.sponsor(address, toBase64(kind));
  const txBytes = fromBase64(bytes);
  const mine = await player.signTransaction(txBytes);
  const r = await client.executeTransaction({ transaction: txBytes, signatures: [mine.signature, signature], include: { effects: true, objectTypes: true } });
  const t = r.Transaction ?? r.FailedTransaction;
  if (!r.Transaction) throw new Error(`failed: ${JSON.stringify(t?.effects?.status)}`);
  await client.waitForTransaction({ digest: t!.digest });
  return t!;
}

const price = 300;
const claim = { issuer: eco.issuer, player: address, kind: CLAIM_KIND.shards, amount: price, nonce: Date.now(), expiresMs: Date.now() + 600_000 };
const claimed = await sponsored((tx) =>
  tx.moveCall({
    target: `${pkg}::shard::claim`,
    arguments: [tx.object(Shards), tx.object(eco.issuer), tx.pure.u64(claim.amount), tx.pure.u64(claim.nonce), tx.pure.u64(claim.expiresMs), tx.pure.vector('u8', [...eco.signer.sign(claim)]), tx.object.clock()],
  }),
);
console.log(`claimed ${price} shards, gas paid by the game: ${claimed.digest}`);

const owned = await client.listOwnedObjects({ owner: address, type: `0x2::token::Token<${pkg}::shard::SHARD>` });
const token = owned.objects[0].objectId;
const bought = await sponsored((tx) => tx.moveCall({ target: `${pkg}::shop::buy_horse`, arguments: [tx.object(Shop), tx.object(Shards), tx.object(token), tx.object.random()] }));
console.log(`bought a horse, gas paid by the game: ${bought.digest}`);
const balance = await client.getBalance({ owner: address });
console.log(`player SUI balance: ${balance.balance.balance}`);
