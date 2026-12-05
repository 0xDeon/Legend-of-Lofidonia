import type { Perk } from '../src/net/protocol.ts';

/** Read-only mainnet check of what Lofi the Yeti gear an address holds: Mystic Yetis and $LOFI. */

export const MYSTIC_YETI = '0xb07b09b016d28f989b6adda8069096da0c0a0ff6490f6e0866858c023b061bee::mystic_yeti::MysticYeti';
export const LOFI = '0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503::LOFI::LOFI';
const KIOSK_CAP = '0x2::kiosk::KioskOwnerCap';
/** Most Mystic Yetis sit in personal kiosks (Tradeport): the cap is wrapped in this. */
const PERSONAL_KIOSK_CAP = '0x0cb4bcc0560340eb1a1b929cabe56b33fc6449820ec8c1980d69bb98b649b802::personal_kiosk::PersonalKioskCap';
export const MAINNET_GRAPHQL = 'https://graphql.mainnet.sui.io/graphql';

export type Holding = { yetis: number; bestTier: number | null; lofi: bigint };
type Query = (query: string) => Promise<any>;

type YetiContents = { type?: { repr?: string }; json?: { attributes?: { map?: { contents?: { key: string; value: string }[] } } } };
const tierOf = (c: YetiContents) => {
  const v = c.json?.attributes?.map?.contents?.find((e) => e.key === 'Rarity Tier')?.value;
  const n = Number(v?.match(/\d+/)?.[0]);
  return Number.isFinite(n) ? n : null;
};
const isYeti = (c?: YetiContents) => c?.type?.repr === MYSTIC_YETI;
const lit = (s: string) => JSON.stringify(s);

export function graphqlQuery(url = MAINNET_GRAPHQL, fetchFn: typeof fetch = fetch): Query {
  return async (query) => {
    const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query }) });
    const body = (await res.json()) as { data?: unknown; errors?: unknown };
    if (body.errors) throw new Error(`graphql: ${JSON.stringify(body.errors)}`);
    return body.data;
  };
}

export function createHolderCheck(query: Query) {
  return async function check(address: string): Promise<Holding> {
    const first = await query(`{ address(address: ${lit(address)}) {
      yetis: objects(filter: { type: ${lit(MYSTIC_YETI)} }, first: 50) { nodes { contents { type { repr } json } } }
      balance(coinType: ${lit(LOFI)}) { totalBalance }
      caps: objects(filter: { type: ${lit(KIOSK_CAP)} }, first: 50) { nodes { contents { json } } }
      personal: objects(filter: { type: ${lit(PERSONAL_KIOSK_CAP)} }, first: 50) { nodes { contents { json } } }
    } }`);
    const a = first?.address;
    const found: YetiContents[] = (a?.yetis?.nodes ?? []).map((n: { contents: YetiContents }) => n.contents);
    const kiosks: string[] = [
      ...(a?.caps?.nodes ?? []).map((n: { contents: { json: { for: string } } }) => n.contents.json.for),
      ...(a?.personal?.nodes ?? []).map((n: { contents: { json: { cap: { for: string } } } }) => n.contents.json.cap.for),
    ];
    if (kiosks.length) {
      const fields = kiosks
        .map((id, i) => `k${i}: object(address: ${lit(id)}) { dynamicFields(first: 50) { nodes { value { __typename ... on MoveObject { contents { type { repr } json } } } } } }`)
        .join('\n');
      const inside = await query(`{ ${fields} }`);
      for (const k of Object.values(inside ?? {}) as { dynamicFields?: { nodes: { value?: { contents?: YetiContents } }[] } }[])
        for (const n of k?.dynamicFields?.nodes ?? []) if (isYeti(n.value?.contents)) found.push(n.value!.contents!);
    }
    const tiers = found.map(tierOf).filter((t): t is number => t !== null);
    return { yetis: found.length, bestTier: tiers.length ? Math.min(...tiers) : null, lofi: BigInt(a?.balance?.totalBalance ?? 0) };
  };
}

/** Tier 1 is the rarest Mystic Yeti. */
const TIER_BONUS: Record<number, number> = { 1: 500, 2: 300, 3: 200, 4: 100 };

export function perkFor(h: Holding): Perk {
  return {
    flurryTint: h.lofi > 0n,
    yetiCompanion: h.yetis > 0,
    dailyCapBonus: h.bestTier === null ? 0 : (TIER_BONUS[h.bestTier] ?? 100),
  };
}
