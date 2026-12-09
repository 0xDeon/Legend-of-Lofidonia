import { Transaction } from '@mysten/sui/transactions';
import dep from '../../deployments/testnet.json';
import { COSMETIC_TYPE, HORSE_TYPE } from './chain';

/** Player-to-player trading in Sui Kiosks. Every sale pays a royalty to the game, in SUI. */
export const POLICY: Record<string, string> = {
  [COSMETIC_TYPE]: dep.lophidonia.objects['TransferPolicy<Cosmetic>'],
  [HORSE_TYPE]: dep.lophidonia.objects['TransferPolicy<Horse>'],
};
/** `royalty::Config.bps` for both policies (`ROYALTY_BPS` in cosmetic.move and horse.move). */
export const ROYALTY_BPS = 500n;
export const MIST = 1_000_000_000n;
const KIOSK_TYPE = '0x2::kiosk::Kiosk';

export const royaltyFor = (price: bigint) => (price * ROYALTY_BPS) / 10_000n;

export type Listing = { kiosk: string; id: string; type: string; price: bigint; name: string; item: string; coat?: number };

/** Put `item` up for sale at `price` MIST, opening a kiosk first if the player has none. */
export function listTx(o: { kiosk: { id: string; cap: string } | null; item: string; type: string; price: bigint; owner: string }) {
  const tx = new Transaction();
  if (o.kiosk) {
    tx.moveCall({ target: '0x2::kiosk::place_and_list', typeArguments: [o.type], arguments: [tx.object(o.kiosk.id), tx.object(o.kiosk.cap), tx.object(o.item), tx.pure.u64(o.price)] });
  } else {
    const [kiosk, cap] = tx.moveCall({ target: '0x2::kiosk::new' });
    tx.moveCall({ target: '0x2::kiosk::place_and_list', typeArguments: [o.type], arguments: [kiosk, cap, tx.object(o.item), tx.pure.u64(o.price)] });
    tx.moveCall({ target: '0x2::transfer::public_share_object', typeArguments: [KIOSK_TYPE], arguments: [kiosk] });
    tx.transferObjects([cap], o.owner);
  }
  return tx;
}

/** Take a listed item back out of the player's kiosk. */
export function delistTx(o: { kiosk: { id: string; cap: string }; item: string; type: string; owner: string }) {
  const tx = new Transaction();
  const k = tx.object(o.kiosk.id);
  const cap = tx.object(o.kiosk.cap);
  tx.moveCall({ target: '0x2::kiosk::delist', typeArguments: [o.type], arguments: [k, cap, tx.pure.id(o.item)] });
  const [item] = tx.moveCall({ target: '0x2::kiosk::take', typeArguments: [o.type], arguments: [k, cap, tx.pure.id(o.item)] });
  tx.transferObjects([item], o.owner);
  return tx;
}

/** Move the kiosk's sale proceeds to the owner. */
export function withdrawTx(o: { kiosk: { id: string; cap: string }; owner: string }) {
  const tx = new Transaction();
  const [coin] = tx.moveCall({ target: '0x2::kiosk::withdraw', arguments: [tx.object(o.kiosk.id), tx.object(o.kiosk.cap), tx.pure.option('u64', null)] });
  tx.transferObjects([coin], o.owner);
  return tx;
}

/** Buy a listing: the price goes to the seller's kiosk, the royalty to the game's policy. The buyer pays gas too. */
export function buyTx(l: Listing, buyer: string) {
  const tx = new Transaction();
  const [pay, fee] = tx.splitCoins(tx.gas, [l.price, royaltyFor(l.price)]);
  const [item, request] = tx.moveCall({ target: '0x2::kiosk::purchase', typeArguments: [l.type], arguments: [tx.object(l.kiosk), tx.pure.id(l.id), pay] });
  const policy = tx.object(POLICY[l.type]);
  tx.moveCall({ target: `${dep.lophidonia.latestId ?? dep.lophidonia.packageId}::royalty::pay`, typeArguments: [l.type], arguments: [policy, request, fee] });
  tx.moveCall({ target: '0x2::transfer_policy::confirm_request', typeArguments: [l.type], arguments: [policy, request] });
  tx.transferObjects([item], buyer);
  return tx;
}

type Event = { kind: 'listed' | 'purchased' | 'delisted'; kiosk: string; id: string; price?: bigint; at: number };

/** Listings still open, from the kiosk events: the newest event per item wins. */
export function openListings(events: Event[]): { kiosk: string; id: string; price: bigint }[] {
  const latest = new Map<string, Event>();
  // in a tie, a sale or delisting is taken as coming after the listing
  for (const e of [...events].sort((a, b) => a.at - b.at || Number(a.kind !== 'listed') - Number(b.kind !== 'listed'))) latest.set(`${e.kiosk}/${e.id}`, e);
  return [...latest.values()].filter((e) => e.kind === 'listed').map((e) => ({ kiosk: e.kiosk, id: e.id, price: e.price! }));
}

const GRAPHQL = 'https://graphql.testnet.sui.io/graphql';
const KINDS = { listed: 'ItemListed', purchased: 'ItemPurchased', delisted: 'ItemDelisted' } as const;

/** The latest kiosk events for our item types, from Sui GraphQL. */
export async function kioskEvents(type: string, last = 50): Promise<Event[]> {
  const parts = Object.entries(KINDS).map(
    ([k, name]) => `${k}: events(last: ${last}, filter: { type: "0x2::kiosk::${name}<${type}>" }) { nodes { timestamp contents { json } } }`,
  );
  const res = await fetch(GRAPHQL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: `{ ${parts.join(' ')} }` }) });
  const { data } = (await res.json()) as { data: Record<string, { nodes: { timestamp: string; contents: { json: { kiosk: string; id: string; price?: string } } }[] }> };
  return (Object.keys(KINDS) as Event['kind'][]).flatMap((kind) =>
    data[kind].nodes.map((n) => ({
      kind,
      kiosk: n.contents.json.kiosk,
      id: n.contents.json.id,
      price: n.contents.json.price === undefined ? undefined : BigInt(n.contents.json.price),
      at: Date.parse(n.timestamp),
    })),
  );
}
