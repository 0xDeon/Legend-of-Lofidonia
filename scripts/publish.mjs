// Publish a Move package to the active Sui env and record its objects in deployments/<env>.json.
//   node scripts/publish.mjs <lophidonia|mock_lofi> [publish-output.json]
// With a saved `sui client publish --json` output, only records it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const sui = process.env.SUI_BIN ?? 'sui';
const [pkg, saved] = process.argv.slice(2);
if (!pkg) throw new Error('usage: node scripts/publish.mjs <package> [publish-output.json]');

const env = execFileSync(sui, ['client', 'active-env'], { encoding: 'utf8' }).trim();
const out = saved
  ? readFileSync(saved, 'utf8')
  : execFileSync(sui, ['client', 'publish', '--gas-budget', process.env.GAS_BUDGET ?? '2500000000', '--json'], {
      cwd: join(root, 'move', pkg),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
const tx = JSON.parse(out);
if (tx.effects.status.status !== 'success') throw new Error(`publish failed: ${JSON.stringify(tx.effects.status)}`);

const objects = {};
let packageId = '';
for (const c of tx.objectChanges) {
  if (c.type === 'published') packageId = c.packageId;
  if (c.type !== 'created' || c.objectType.includes('dynamic_field::Field')) continue;
  // "0x2::transfer_policy::TransferPolicy<0x..::horse::Horse>" -> "TransferPolicy<Horse>"
  const name = c.objectType.replace(/0x[0-9a-f]+::\w+::/g, '');
  (objects[name] ??= []).push(c.objectId);
}

mkdirSync(join(root, 'deployments'), { recursive: true });
const file = join(root, 'deployments', `${env}.json`);
const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
const flat = Object.fromEntries(Object.entries(objects).map(([k, ids]) => [k, ids.length === 1 ? ids[0] : ids]));
all[pkg] = { packageId, digest: tx.digest, objects: flat };
writeFileSync(file, JSON.stringify(all, null, 2) + '\n');
console.log(`${pkg} ${packageId} -> ${file}`);
