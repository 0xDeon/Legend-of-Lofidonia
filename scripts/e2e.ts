// Live check on the active Sui env: the server signs a Shard voucher for the active address,
// the address claims it, then spends the Shards on a horse (random coat and stats).
//   node scripts/e2e.ts
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CLAIM_KIND, createSigner } from '../server/voucher.ts';

const root = resolve(import.meta.dirname, '..');
const sui = process.env.SUI_BIN ?? 'sui';
const run = (args: string[]) => {
  const tx = JSON.parse(execFileSync(sui, [...args, '--gas-budget', '200000000', '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }));
  if (tx.effects.status.status !== 'success') throw new Error(JSON.stringify(tx.effects.status));
  return tx;
};
const env = execFileSync(sui, ['client', 'active-env'], { encoding: 'utf8' }).trim();
const player = execFileSync(sui, ['client', 'active-address'], { encoding: 'utf8' }).trim();
const dep = JSON.parse(readFileSync(join(root, 'deployments', `${env}.json`), 'utf8'));
const pkg: string = dep.lophidonia.packageId;
const { Shards, Shop } = dep.lophidonia.objects;
const { Issuer } = dep.setup.objects;
const signer = createSigner(Buffer.from(readFileSync(join(root, '.secrets', 'signer.key'), 'utf8').trim(), 'hex'));

const price = 300;
const claim = { issuer: Issuer, player, kind: CLAIM_KIND.shards, amount: price, nonce: Date.now(), expiresMs: Date.now() + 10 * 60_000 };
const sig = `vector[${[...signer.sign(claim)].map((b) => `${b}u8`).join(',')}]`;

const claimed = run([
  'client', 'ptb', '--move-call', `${pkg}::shard::claim`, `@${Shards}`, `@${Issuer}`, `${claim.amount}`, `${claim.nonce}`, `${claim.expiresMs}`, sig, '@0x6',
]);
const token = claimed.objectChanges.find((c: { type: string; objectType?: string }) => c.type === 'created' && c.objectType?.includes('Token<'));
console.log(`claimed ${price} shards: ${token.objectId} (${claimed.digest})`);

const bought = run(['client', 'ptb', '--move-call', `${pkg}::shop::buy_horse`, `@${Shop}`, `@${Shards}`, `@${token.objectId}`, '@0x8']);
const horse = bought.objectChanges.find((c: { type: string; objectType?: string }) => c.type === 'created' && c.objectType?.endsWith('::horse::Horse'));
console.log(`bought horse: ${horse.objectId} (${bought.digest})`);
console.log(JSON.parse(execFileSync(sui, ['client', 'object', horse.objectId, '--json'], { encoding: 'utf8' })).content);
