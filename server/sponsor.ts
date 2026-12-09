import type { ClientWithCoreApi } from '@mysten/sui/client';
import type { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { normalizeStructTag, normalizeSuiAddress, toBase64 } from '@mysten/sui/utils';

type TxData = ReturnType<Transaction['getData']>;

/** Player actions the game pays gas for: module::function in our package. */
const OURS = new Set(['shard::claim', 'relic::claim', 'shop::buy_with_shards', 'shop::buy_with_lofi', 'shop::buy_horse', 'shop::breed', 'shop::claim_crafted', 'horse::rename']);
/** Framework calls a purchase needs to make exact change from a Shards token. */
const FRAMEWORK = new Set([
  'token::split', 'token::join', 'token::keep',
  // selling in a Kiosk: open one, list, take back, collect proceeds
  'kiosk::new', 'kiosk::place_and_list', 'kiosk::delist', 'kiosk::take', 'kiosk::withdraw',
]);
const SAFE = new Set(['SplitCoins', 'MergeCoins', 'TransferObjects', 'MakeMoveVec']);
const SUI_FRAMEWORK = normalizeSuiAddress('0x2');
const KIOSK = normalizeStructTag('0x2::kiosk::Kiosk');

const usesGas = (v: unknown): boolean =>
  v !== null && typeof v === 'object' && ('GasCoin' in v || Object.values(v).some(usesGas));

/** Why the game will not pay gas for this transaction, or null if it will. */
/** `pkg` is our package, or every version of it after upgrades. */
export function checkSponsorable(data: TxData, pkg: string | string[], faucetPkg?: string): string | null {
  const ours = new Set([pkg].flat().map((p) => normalizeSuiAddress(p)));
  const faucet = faucetPkg && normalizeSuiAddress(faucetPkg);
  for (const c of data.commands) {
    if (usesGas(c)) return 'Sponsored transactions cannot use the gas coin.';
    if (c.$kind === 'MoveCall') {
      const { package: p, module, function: fn } = c.MoveCall!;
      const name = `${module}::${fn}`;
      const pkgId = normalizeSuiAddress(p);
      if ((ours.has(pkgId) && OURS.has(name)) || (pkgId === SUI_FRAMEWORK && FRAMEWORK.has(name))) continue;
      // sharing is allowed only for a new Kiosk
      if (pkgId === SUI_FRAMEWORK && name === 'transfer::public_share_object' && c.MoveCall!.typeArguments.map((t) => normalizeStructTag(t)).join() === KIOSK) continue;
      if (pkgId === faucet && name === 'lofi::drip') continue;
      return `${name} is not sponsored.`;
    }
    if (!SAFE.has(c.$kind)) return `${c.$kind} is not sponsored.`;
  }
  return null;
}

/** Most gas the game pays for one transaction (MIST). */
export const SPONSOR_BUDGET = 100_000_000;

/** Wrap a player's transaction kind with the game as gas owner, and co-sign it. */
export function createSponsor(o: { client: ClientWithCoreApi; keypair: Ed25519Keypair; pkg: string | string[]; faucetPkg?: string; budget?: number }) {
  return async (sender: string, kind: string) => {
    const tx = Transaction.fromKind(kind);
    const why = checkSponsorable(tx.getData(), o.pkg, o.faucetPkg);
    if (why) throw new Error(why);
    tx.setSender(sender);
    tx.setGasOwner(o.keypair.toSuiAddress());
    tx.setGasBudget(o.budget ?? SPONSOR_BUDGET);
    const bytes = await tx.build({ client: o.client });
    const { signature } = await o.keypair.signTransaction(bytes);
    return { bytes: toBase64(bytes), signature };
  };
}
