import { SuiGrpcClient } from '@mysten/sui/grpc';
import type { Transaction } from '@mysten/sui/transactions';
import { fromBase64, toBase64 } from '@mysten/sui/utils';
import type { ClientMsg, Perk, ServerMsg } from '../net/protocol';
import { COSMETIC_TYPE, HORSE_TYPE, IDS, LOFI_DECIMALS, LOFI_TYPE, RELIC_TYPE, TOKEN_TYPE, breedTx, buyHorseTx, buyWithLofiTx, buyWithShardsTx, claimTx, craftTx, dripTx } from './chain';
import type { Wallet } from './wallet';

type NetLike = {
  state: { user: string | null };
  send(m: ClientMsg): void;
  on(fn: (m: ServerMsg) => void): () => void;
};

export type Horse = { id: string; name: string; coat: number; speed: number; stamina: number; generation: number; foals: number };
export type Inventory = { shards: number; tokens: string[]; lofi: bigint; lofiCoins: string[]; items: string[]; horses: Horse[]; relics: number[] };

export const client = () => new SuiGrpcClient({ network: 'testnet', baseUrl: 'https://fullnode.testnet.sui.io:443' });

/**
 * The player's side of the economy: link a wallet, claim vouchers, buy from the shop. Every transaction
 * is gas-sponsored by the game server, so the wallet never needs SUI.
 */
export function createEconomyClient(o: { net: NetLike; run?: (tx: Transaction, wallet: Wallet) => Promise<string> }) {
  let wallet: Wallet | null = null;

  /** Send `m` and wait for the reply of type `t`; a server error rejects with its message. */
  function request<T extends ServerMsg['t']>(m: ClientMsg, t: T, timeoutMs = 30_000): Promise<Extract<ServerMsg, { t: T }>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => (off(), reject(new Error('The server did not answer.'))), timeoutMs);
      const off = o.net.on((r) => {
        if (r.t === t) (clearTimeout(timer), off(), resolve(r as Extract<ServerMsg, { t: T }>));
        else if (r.t === 'err' && r.msg) (clearTimeout(timer), off(), reject(new Error(r.msg)));
      });
      o.net.send(m);
    });
  }

  /** Build for the wallet, have the server pay gas, sign, execute; returns the digest. */
  async function sponsored(tx: Transaction, w: Wallet): Promise<string> {
    const sui = client();
    const kind = await tx.build({ client: sui, onlyTransactionKind: true });
    const s = await request({ t: 'sponsor', kind: toBase64(kind) }, 'sponsored');
    const bytes = fromBase64(s.bytes);
    const mine = await w.signTransaction(bytes);
    const r = await sui.executeTransaction({ transaction: bytes, signatures: [mine, s.signature], include: { effects: true } });
    if (!r.Transaction) throw new Error('The transaction failed on chain.');
    await sui.waitForTransaction({ digest: r.Transaction.digest });
    return r.Transaction.digest;
  }
  const run = (tx: Transaction) => {
    if (!wallet) throw new Error('Link a wallet first.');
    return (o.run ?? sponsored)(tx, wallet);
  };

  return {
    get wallet() {
      return wallet;
    },
    async link(w: Wallet): Promise<Perk> {
      const message = `Link ${w.address} to Lophidonia account ${o.net.state.user}`;
      const signature = await w.signMessage(new TextEncoder().encode(message));
      const r = await request({ t: 'wallet.link', address: w.address, message, signature }, 'wallet');
      wallet = w;
      return r.perk;
    },
    async claimShards() {
      const v = await request({ t: 'claim.shards' }, 'voucher');
      return { amount: v.amount, digest: await run(claimTx(v)) };
    },
    async claimRelic(relic: number) {
      const v = await request({ t: 'claim.relic', relic }, 'voucher');
      return { digest: await run(claimTx(v)) };
    },
    buy: (inv: Inventory, item: string, price: number) => run(buyWithShardsTx(inv.tokens, price, item, wallet!.address)),
    buyHorse: (inv: Inventory, price: number) => run(buyHorseTx(inv.tokens, price)),
    breed: (inv: Inventory, fee: number, a: string, b: string) => run(breedTx(inv.tokens, fee, a, b)),
    buyWithLofi: (inv: Inventory, item: string, lofi: number) => run(buyWithLofiTx(inv.lofiCoins, BigInt(lofi) * LOFI_DECIMALS, item, wallet!.address)),
    drip: () => run(dripTx(wallet!.address)),
    /** Spend materials on the server for a signed recipe, then make the item on chain. */
    async craft(recipe: number) {
      const v = await request({ t: 'craft', recipe }, 'voucher');
      return run(craftTx(v, wallet!.address));
    },
    /** The season prize pot and how much $LOFI it has burned, in whole LOFI. */
    async vault(): Promise<{ pot: number; burned: number; season: number }> {
      const { object } = await client().getObject({ objectId: IDS.vault, include: { json: true } });
      const j = (object as { json?: Record<string, string> }).json ?? {};
      const whole = (v: string | undefined) => Number(BigInt(v ?? '0') / (LOFI_DECIMALS / 100n)) / 100;
      return { pot: whole(j.balance), burned: whole(j.burned), season: Number(j.season ?? 1) };
    },
    /** What the linked wallet (or `owner`) owns of the game, read from chain. */
    async inventory(owner = wallet?.address): Promise<Inventory> {
      if (!owner) return { shards: 0, tokens: [], lofi: 0n, lofiCoins: [], items: [], horses: [], relics: [] };
      const sui = client();
      const list = async (type: string) =>
        (await sui.listOwnedObjects({ owner, type, include: { json: true } })).objects.map(
          (x) => ({ id: x.objectId, json: (x as { json?: Record<string, any> }).json ?? {} }),
        );
      const [tokens, coins, items, horses, relics] = await Promise.all([
        list(TOKEN_TYPE),
        list(`0x2::coin::Coin<${LOFI_TYPE}>`),
        list(COSMETIC_TYPE),
        list(HORSE_TYPE),
        list(RELIC_TYPE),
      ]);
      return {
        shards: tokens.reduce((n, t) => n + Number(t.json.balance ?? 0), 0),
        tokens: tokens.map((t) => t.id),
        lofi: coins.reduce((n, c) => n + BigInt(c.json.balance ?? 0), 0n),
        lofiCoins: coins.map((c) => c.id),
        items: items.map((c) => String(c.json.item)),
        horses: horses.map((h) => ({
          id: h.id,
          name: String(h.json.name),
          coat: Number(h.json.coat),
          speed: Number(h.json.speed),
          stamina: Number(h.json.stamina),
          generation: Number(h.json.generation),
          foals: Number(h.json.foals),
        })),
        relics: relics.map((r) => Number(r.json.kind)),
      };
    },
  };
}

export type EconomyClient = ReturnType<typeof createEconomyClient>;
