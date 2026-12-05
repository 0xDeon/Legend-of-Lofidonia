// One-time configuration after publishing: claim signer, season vault, displays, relics, prices.
//   node scripts/setup.ts
// Creates .secrets/signer.key (the server's claim-signing seed) if it is missing.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createSigner } from '../server/voucher.ts';

const root = resolve(import.meta.dirname, '..');
const sui = process.env.SUI_BIN ?? 'sui';
const env = execFileSync(sui, ['client', 'active-env'], { encoding: 'utf8' }).trim();
const file = join(root, 'deployments', `${env}.json`);
const dep = JSON.parse(readFileSync(file, 'utf8'));
const pkg: string = dep.lophidonia.packageId;
const o = dep.lophidonia.objects;
const lofiType = `${dep.mock_lofi.packageId}::lofi::LOFI`;
const art = 'https://raw.githubusercontent.com/0xDeon/Legend-of-Lofidonia/master/public/nft';

const keyFile = join(root, '.secrets', 'signer.key');
if (!existsSync(keyFile)) {
  mkdirSync(join(root, '.secrets'), { recursive: true });
  writeFileSync(keyFile, randomBytes(32).toString('hex'));
}
// the gas sponsor's key: fund its address from the faucet (`sui client faucet --address <it>`)
const sponsorFile = join(root, '.secrets', 'sponsor.key');
if (!existsSync(sponsorFile)) writeFileSync(sponsorFile, randomBytes(32).toString('hex'));
const signer = createSigner(Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex'));
const bytes = `vector[${[...signer.publicKey].map((b) => `${b}u8`).join(',')}]`;
const str = (s: string) => `"${s}"`;

const out = execFileSync(
  sui,
  [
    'client', 'ptb',
    '--move-call', `${pkg}::voucher::create`, `@${o.AdminCap}`, bytes,
    '--move-call', `${pkg}::vault::create`, `<${lofiType}>`, `@${o.AdminCap}`, '2000',
    '--move-call', `${pkg}::relic::create_display`, '@0xd', `@${o.AdminCap}`,
    '--move-call', `${pkg}::cosmetic::create_display`, '@0xd', `@${o.AdminCap}`,
    '--move-call', `${pkg}::horse::create_display`, '@0xd', `@${o.AdminCap}`, str(`${art}/horse/{coat}.png`),
    '--move-call', `${pkg}::relic::set_kind`, `@${o.Relics}`, `@${o.AdminCap}`, '1', str('Hilt of Dawnsplitter'), str(`${art}/relic/hilt.png`),
    '--move-call', `${pkg}::shop::set_horse_prices`, `@${o.Shop}`, `@${o.AdminCap}`, '300', '150',
    '--gas-budget', process.env.GAS_BUDGET ?? '1500000000',
    '--json',
  ],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
);
const tx = JSON.parse(out);
if (tx.effects.status.status !== 'success') throw new Error(`setup failed: ${JSON.stringify(tx.effects.status)}`);

const created: Record<string, string> = {};
for (const c of tx.objectChanges) {
  if (c.type === 'created' && !c.objectType.includes('dynamic_field::Field')) created[c.objectType.replace(/0x[0-9a-f]+::\w+::/g, '')] = c.objectId;
}
dep.setup = { digest: tx.digest, signerPublicKey: Buffer.from(signer.publicKey).toString('hex'), objects: created };
writeFileSync(file, JSON.stringify(dep, null, 2) + '\n');
console.log(created);
