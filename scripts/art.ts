// Item art for Sui Display, stored on Walrus testnet as one quilt.
//   node scripts/art.ts            render to build/art and store on Walrus; records the quilt in deployments/testnet.json
//   node scripts/art.ts --local    render only
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { TESTNET_WALRUS_PACKAGE_CONFIG, walrus } from '@mysten/walrus';
import { RECIPES } from '../src/data/crafting.ts';
import { HEROES } from '../src/data/roster.ts';

const root = resolve(import.meta.dirname, '..');
const out = join(root, 'build', 'art');
const AGGREGATOR = 'https://aggregator.walrus-testnet.walrus.space';
const WAL_EXCHANGE = '0x82593828ed3fcb8c6a235eac9abd0adbe9c5f9bbffa9b1e7a45cdd884481ef9f';
/** Walrus testnet storage epochs (a day each): past the judging window. */
const EPOCHS = 53;
const S = 512;

const svg = (body: string, defs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}"><defs>${defs}</defs>${body}</svg>`;
const backdrop = (a: string, b: string, id = 'bg') =>
  `<radialGradient id="${id}" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></radialGradient>`;
const frame = (color: string) =>
  `<rect x="10" y="10" width="${S - 20}" height="${S - 20}" rx="28" fill="none" stroke="${color}" stroke-width="8"/>`;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

const TIER = { frost: '#bcd6ff', ember: '#ff9a66', mystic: '#b48cff' } as Record<string, string>;

function skin(heroId: string, s: { id: string; tint: string; swatch: [string, string] }) {
  const png = readFileSync(join(root, 'public', 'portraits', `${heroId}.png`)).toString('base64');
  const [r, g, b] = rgb(s.tint);
  const ring = TIER[s.id] ?? '#f2cf3a';
  const defs =
    backdrop(s.swatch[0], s.swatch[1]) +
    `<filter id="tint"><feColorMatrix type="matrix" values="${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0"/></filter>` +
    `<radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0.55" stop-color="${ring}" stop-opacity="0"/><stop offset="1" stop-color="${ring}" stop-opacity="0.55"/></radialGradient>`;
  return svg(
    `<rect width="${S}" height="${S}" rx="36" fill="url(#bg)"/>
     <path d="M0 ${S * 0.72} L${S} ${S * 0.52} L${S} ${S} L0 ${S} Z" fill="#0d1230" opacity="0.28"/>
     <image x="56" y="40" width="400" height="430" preserveAspectRatio="xMidYMax meet" xlink:href="data:image/png;base64,${png}" filter="url(#tint)"/>
     <rect width="${S}" height="${S}" rx="36" fill="url(#glow)"/>${frame(ring)}`,
    defs,
  );
}

const ICON_BG = backdrop('#2b3566', '#0d1230');

const CRAFT: Record<string, string> = {
  saddle: `<path d="M120 300 C150 200 230 190 260 230 C300 180 370 190 400 250 C410 300 380 330 330 330 L170 335 C130 335 110 320 120 300 Z" fill="#8a5a34" stroke="#3d2614" stroke-width="10"/>
    <path d="M180 250 C220 230 300 230 340 250" stroke="#c9915c" stroke-width="10" fill="none"/>
    <path d="M250 330 L250 400" stroke="#3d2614" stroke-width="10"/><path d="M225 400 h50 v26 h-50 z" fill="none" stroke="#c9c9d6" stroke-width="10"/>`,
  bridle: `<ellipse cx="256" cy="250" rx="110" ry="130" fill="none" stroke="#7a4d2b" stroke-width="22"/>
    <path d="M146 250 H366" stroke="#7a4d2b" stroke-width="18"/>
    <circle cx="146" cy="250" r="20" fill="#d9d2c0"/><circle cx="366" cy="250" r="20" fill="#d9d2c0"/>
    <path d="M200 120 C180 80 150 70 130 90 M190 108 C175 90 160 90 150 100 M312 120 C332 80 362 70 382 90 M322 108 C337 90 352 90 362 100" stroke="#e8dcc0" stroke-width="12" fill="none" stroke-linecap="round"/>`,
  mantle: `<path d="M170 140 L342 140 L410 410 C330 440 182 440 102 410 Z" fill="#5b4a8a" stroke="#2a1f45" stroke-width="10"/>
    <path d="M150 150 C200 110 312 110 362 150 C340 190 172 190 150 150 Z" fill="#e9e1d2" stroke="#b8ad98" stroke-width="8"/>
    <circle cx="256" cy="190" r="16" fill="#f2cf3a"/>`,
  charm: `<path d="M256 90 L256 170" stroke="#c9c9d6" stroke-width="6"/>
    <g stroke="#e9e1d2" stroke-width="26" stroke-linecap="round"><path d="M180 200 L332 370"/><path d="M332 200 L180 370"/></g>
    <g fill="#e9e1d2"><circle cx="170" cy="188" r="20"/><circle cx="342" cy="188" r="20"/><circle cx="170" cy="382" r="20"/><circle cx="342" cy="382" r="20"/></g>
    <circle cx="256" cy="285" r="26" fill="#7ad0ff" stroke="#1d3a66" stroke-width="6"/>`,
};

const RELIC: Record<string, string> = {
  hilt: `<rect x="236" y="250" width="40" height="150" rx="10" fill="#6b3f22"/>
    <path d="M236 270 h40 M236 300 h40 M236 330 h40 M236 360 h40" stroke="#3a2212" stroke-width="6"/>
    <path d="M120 230 Q256 200 392 230 L392 254 Q256 230 120 254 Z" fill="#f2cf3a" stroke="#8a6a12" stroke-width="6"/>
    <circle cx="256" cy="430" r="30" fill="#f2cf3a" stroke="#8a6a12" stroke-width="6"/><circle cx="256" cy="430" r="12" fill="#ff5a6e"/>`,
  blade: `<path d="M256 60 L296 150 L286 440 L226 440 L216 150 Z" fill="#dfe8f5" stroke="#7f93b3" stroke-width="6"/>
    <path d="M256 110 L256 420" stroke="#9fb4d6" stroke-width="10"/>
    <path d="M216 150 L226 440" stroke="#ffffff" stroke-width="4" opacity="0.7"/>`,
  heart: `<path d="M256 90 L360 200 L310 400 L202 400 L152 200 Z" fill="#ff5a6e" stroke="#7a1022" stroke-width="8"/>
    <path d="M256 90 L256 400 M152 200 L360 200 M256 90 L202 400 M256 90 L310 400" stroke="#ffd0d6" stroke-width="4" opacity="0.7"/>`,
};

const COATS = ['#f4efe6', '#7a4a2a', '#2b2522', '#d9c7a4', '#9a9a9e', '#b5652e', '#e8e2d4', '#5a3a2a'];
function horse(coat: string) {
  const dark = '#00000055';
  return `<g transform="translate(0 20)">
    <rect x="335" y="300" width="22" height="120" rx="9" fill="${coat}"/><rect x="335" y="300" width="22" height="120" rx="9" fill="${dark}"/>
    <rect x="175" y="300" width="22" height="120" rx="9" fill="${coat}"/><rect x="175" y="300" width="22" height="120" rx="9" fill="${dark}"/>
    <path d="M370 250 C420 250 440 300 430 360 C420 330 410 300 380 290 Z" fill="#2b2522"/>
    <ellipse cx="275" cy="270" rx="125" ry="62" fill="${coat}"/>
    <path d="M190 250 L150 140 L195 120 L250 230 Z" fill="${coat}"/>
    <ellipse cx="140" cy="150" rx="52" ry="25" transform="rotate(35 140 150)" fill="${coat}"/>
    <path d="M150 112 L158 86 L170 112 Z" fill="${coat}"/>
    <path d="M160 118 C190 120 220 170 245 225 L232 232 C210 185 185 140 158 128 Z" fill="#2b2522"/>
    <circle cx="140" cy="140" r="5" fill="#111"/>
    <rect x="355" y="300" width="22" height="125" rx="9" fill="${coat}"/>
    <rect x="195" y="300" width="22" height="125" rx="9" fill="${coat}"/>
    <g fill="#2b2522"><rect x="355" y="412" width="22" height="13" rx="4"/><rect x="195" y="412" width="22" height="13" rx="4"/></g>
  </g>`;
}

const files: Record<string, string> = {};
for (const h of HEROES) for (const s of h.skins) if (s.item) files[`skin-${h.id}-${s.id}`] = skin(h.id, s);
for (const r of RECIPES) {
  const k = r.item.slice('craft:'.length);
  files[`craft-${k}`] = svg(`<rect width="${S}" height="${S}" rx="36" fill="url(#bg)"/>${CRAFT[k]}${frame('#c9915c')}`, ICON_BG);
}
for (const [k, body] of Object.entries(RELIC)) files[`relic-${k}`] = svg(`<rect width="${S}" height="${S}" rx="36" fill="url(#bg)"/>${body}${frame('#f2cf3a')}`, backdrop('#3b2f66', '#0d1230'));
COATS.forEach((c, i) => (files[`horse-${i}`] = svg(`<rect width="${S}" height="${S}" rx="36" fill="url(#bg)"/>${horse(c)}${frame('#9fc3ff')}`, backdrop('#4a6a9a', '#16224a'))));

mkdirSync(out, { recursive: true });
const pngs = Object.entries(files).map(([id, s]) => {
  const png = new Resvg(s, { fitTo: { mode: 'width', value: S } }).render().asPng();
  writeFileSync(join(out, `${id}.png`), png);
  return [id, png] as const;
});
console.log(`rendered ${pngs.length} images to build/art`);

if (!process.argv.includes('--local')) {
  // the uploader pays storage in WAL, swapped from faucet SUI: fund it with `sui client faucet --address <it>`
  const keyFile = join(root, '.secrets', 'walrus.key');
  if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(32).toString('hex'));
  const signer = Ed25519Keypair.fromSecretKey(Buffer.from(readFileSync(keyFile, 'utf8').trim(), 'hex'));
  const address = signer.toSuiAddress();
  const sui = new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' }).$extend(
    walrus({ uploadRelay: { host: 'https://upload-relay.testnet.walrus.space', sendTip: { max: 10_000_000 } } }),
  );

  const { balances } = await sui.listBalances({ owner: address });
  const wal = balances.find((b) => b.coinType.endsWith('::wal::WAL'));
  if (BigInt(wal?.balance ?? 0) < 200_000_000n) {
    const tx = new Transaction();
    const [pay] = tx.splitCoins(tx.gas, [500_000_000n]);
    const [got] = tx.moveCall({ target: `${WAL_EXCHANGE}::wal_exchange::exchange_all_for_wal`, arguments: [tx.object(TESTNET_WALRUS_PACKAGE_CONFIG.exchangeIds[0]), pay] });
    tx.transferObjects([got], address);
    const r = await sui.signAndExecuteTransaction({ transaction: tx, signer, include: { effects: true } });
    if (!r.Transaction) throw new Error(`WAL swap failed for ${address}: ${JSON.stringify(r.FailedTransaction?.effects?.status)}`);
    await sui.waitForTransaction({ digest: r.Transaction.digest });
    console.log(`swapped 0.5 SUI for WAL: ${r.Transaction.digest}`);
  }

  const { blobId } = await sui.walrus.writeQuilt({
    blobs: pngs.map(([identifier, contents]) => ({ identifier, contents })),
    epochs: EPOCHS,
    deletable: false,
    signer,
  });
  const file = join(root, 'deployments', 'testnet.json');
  const dep = JSON.parse(readFileSync(file, 'utf8'));
  dep.art = { quilt: blobId, base: `${AGGREGATOR}/v1/blobs/by-quilt-id/${blobId}/`, epochs: EPOCHS };
  writeFileSync(file, JSON.stringify(dep, null, 2) + '\n');
  console.log(`quilt ${blobId}: ${dep.art.base}horse-0`);
}
