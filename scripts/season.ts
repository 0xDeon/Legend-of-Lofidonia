// The season prize vault, run by the team.
//   node scripts/season.ts fund 500   seed the pot with 500 mock LOFI from the faucet
//   node scripts/season.ts pay        pay the season's top players from the pot and open the next season
// DB defaults to server/data/lophidonia.db, as for the server.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { openDb } from '../server/db.ts';
import { seasonPayouts } from '../server/economy.ts';

const root = resolve(import.meta.dirname, '..');
const sui = process.env.SUI_BIN ?? 'sui';
const env = execFileSync(sui, ['client', 'active-env'], { encoding: 'utf8' }).trim();
const dep = JSON.parse(readFileSync(join(root, 'deployments', `${env}.json`), 'utf8'));
const pkg: string = dep.lophidonia.packageId;
const o = dep.lophidonia.objects;
const lofi = `${dep.mock_lofi.packageId}::lofi::LOFI`;
const vault: string = dep.setup.objects['Vault<LOFI>'];
const DECIMALS = 1_000_000_000n;

function ptb(args: string[]) {
  const out = execFileSync(sui, ['client', 'ptb', ...args, '--gas-budget', process.env.GAS_BUDGET ?? '100000000', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const tx = JSON.parse(out);
  if (tx.effects.status.status !== 'success') throw new Error(JSON.stringify(tx.effects.status));
  return tx.digest as string;
}

const pot = () => BigInt(JSON.parse(execFileSync(sui, ['client', 'object', vault, '--json'], { encoding: 'utf8' })).content.balance);
const show = (n: bigint) => `${Number(n) / Number(DECIMALS)} LOFI`;

const [cmd, arg] = process.argv.slice(2);
if (cmd === 'fund') {
  const amount = BigInt(arg ?? '500') * DECIMALS;
  const digest = ptb([
    '--move-call', `${dep.mock_lofi.packageId}::lofi::drip`, `@${dep.mock_lofi.objects.Faucet}`,
    '--assign', 'coin',
    '--split-coins', 'coin', `[${amount}]`,
    '--assign', 'part',
    '--move-call', `${pkg}::vault::fund`, `<${lofi}>`, `@${vault}`, 'part.0',
    '--transfer-objects', '[coin]', '@' + execFileSync(sui, ['client', 'active-address'], { encoding: 'utf8' }).trim(),
  ]);
  console.log(`funded ${show(amount)}; pot is ${show(pot())}: ${digest}`);
} else if (cmd === 'pay') {
  const db = openDb(process.env.DB ?? join(root, 'server', 'data', 'lophidonia.db'));
  const { id } = db.season();
  const paid = seasonPayouts(pot(), db.leaderboard(50));
  if (!paid.length) throw new Error('No player with a linked wallet scored this season; nothing to pay.');
  const calls = paid.flatMap((p) => ['--move-call', `${pkg}::vault::pay`, `<${lofi}>`, `@${vault}`, `@${o.AdminCap}`, `@${p.address}`, String(p.amount)]);
  const digest = ptb([...calls, '--move-call', `${pkg}::vault::next_season`, `<${lofi}>`, `@${vault}`, `@${o.AdminCap}`]);
  db.endSeason(Date.now(), digest);
  db.close();
  for (const p of paid) console.log(`${p.user} ${p.address}: ${show(p.amount)}`);
  console.log(`season ${id} closed and paid: ${digest}; ${show(pot())} carries over`);
} else {
  console.log('usage: node scripts/season.ts fund <LOFI> | pay');
}
