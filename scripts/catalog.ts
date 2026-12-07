// Put every Store skin from the roster on sale in the on-chain shop, at its roster price, and register
// the crafting recipes and the relics.
//   node scripts/catalog.ts
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RECIPES } from '../src/data/crafting.ts';
import { HEROES } from '../src/data/roster.ts';

const root = resolve(import.meta.dirname, '..');
const sui = process.env.SUI_BIN ?? 'sui';
const env = execFileSync(sui, ['client', 'active-env'], { encoding: 'utf8' }).trim();
const dep = JSON.parse(readFileSync(join(root, 'deployments', `${env}.json`), 'utf8'));
const pkg: string = dep.lophidonia.latestId ?? dep.lophidonia.packageId;
const o = dep.lophidonia.objects;
/** item art on Walrus (scripts/art.ts) */
const art: string = dep.art.base;
const str = (s: string) => `"${s}"`;

const calls = HEROES.flatMap((h) =>
  h.skins
    .filter((s) => s.item)
    .flatMap((s) => [
      '--move-call', `${pkg}::shop::set_item`, `@${o.Shop}`, `@${o.AdminCap}`,
      str(s.item!), str(`${h.name} ${s.name}`), str(`${art}skin-${h.id}-${s.id}`), String(s.shards ?? 0), s.lofi ? `${s.lofi}000000000` : '0',
    ]),
);
// crafted gear and tack: in the catalog at no price, made only from a server-signed recipe
for (const r of RECIPES) {
  calls.push('--move-call', `${pkg}::shop::set_item`, `@${o.Shop}`, `@${o.AdminCap}`, str(r.item), str(r.name), str(`${art}craft-${r.item.slice(6)}`), '0', '0');
  calls.push('--move-call', `${pkg}::shop::set_recipe`, `@${o.Shop}`, `@${o.AdminCap}`, String(r.id), str(r.item));
}
const relics = { 1: ['Hilt of Dawnsplitter', 'hilt'], 2: ['Blade of Dawnsplitter', 'blade'], 3: ['Heart-stone of Dawnsplitter', 'heart'] };
for (const [kind, [name, file]] of Object.entries(relics)) {
  calls.push('--move-call', `${pkg}::relic::set_kind`, `@${o.Relics}`, `@${o.AdminCap}`, kind, str(name), str(`${art}relic-${file}`));
}
// horses show the picture for their coat
const horse = `${dep.lophidonia.packageId}::horse::Horse`;
const s2 = dep.setup.objects;
calls.push('--move-call', '0x2::display_registry::set', `<${horse}>`, `@${s2['Display<Horse>']}`, `@${s2['DisplayCap<Horse>']}`, str('image_url'), str(`${art}horse-{coat}`));
const out = execFileSync(sui, ['client', 'ptb', ...calls, '--gas-budget', process.env.GAS_BUDGET ?? '200000000', '--json'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
const tx = JSON.parse(out);
if (tx.effects.status.status !== 'success') throw new Error(`catalog failed: ${JSON.stringify(tx.effects.status)}`);
console.log(`${calls.filter((c) => c.endsWith('::shop::set_item')).length} items in the catalog, ${tx.digest}`);
