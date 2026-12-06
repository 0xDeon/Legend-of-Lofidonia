import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { Transaction } from '@mysten/sui/transactions';
import { toBase64 } from '@mysten/sui/utils';
import { getWallets, type Wallet as StandardWallet, type WalletAccount } from '@mysten/wallet-standard';

/** Anything that can sign for one Sui address. */
export type Wallet = {
  name: string;
  address: string;
  /** a key kept in this browser by the game, or a wallet extension */
  kind: 'game' | 'browser';
  signMessage(message: Uint8Array): Promise<string>;
  signTransaction(bytes: Uint8Array): Promise<string>;
};

type Storage = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const GAME_KEY = 'lophidonia.gamewallet';
const CHAIN = 'sui:testnet';

/** A wallet the game keeps in this browser, so anyone can play without installing anything. Gas is sponsored. */
export function gameWallet(storage: Storage = localStorage): Wallet {
  let secret = storage.getItem(GAME_KEY);
  if (!secret) {
    secret = new Ed25519Keypair().getSecretKey();
    storage.setItem(GAME_KEY, secret);
  }
  const kp = Ed25519Keypair.fromSecretKey(secret);
  return {
    name: 'Game wallet',
    address: kp.toSuiAddress(),
    kind: 'game',
    signMessage: async (m) => (await kp.signPersonalMessage(m)).signature,
    signTransaction: async (b) => (await kp.signTransaction(b)).signature,
  };
}

const usable = (w: StandardWallet) =>
  'standard:connect' in w.features && 'sui:signPersonalMessage' in w.features && 'sui:signTransaction' in w.features;

/** Sui wallet extensions in this browser that can sign for the game. */
export function browserWallets(): { name: string; icon: string; connect(): Promise<Wallet> }[] {
  return getWallets()
    .get()
    .filter(usable)
    .map((w) => ({
      name: w.name,
      icon: w.icon,
      async connect() {
        const f = w.features as Record<string, any>;
        const { accounts } = (await f['standard:connect'].connect()) as { accounts: readonly WalletAccount[] };
        const account = accounts[0];
        if (!account) throw new Error(`${w.name} did not share an account.`);
        return {
          name: w.name,
          address: account.address,
          kind: 'browser',
          signMessage: async (message) => (await f['sui:signPersonalMessage'].signPersonalMessage({ message, account })).signature,
          signTransaction: async (bytes) =>
            (
              await f['sui:signTransaction'].signTransaction({
                transaction: { toJSON: async () => Transaction.from(toBase64(bytes)).toJSON() },
                account,
                chain: CHAIN,
              })
            ).signature,
        } satisfies Wallet;
      },
    }));
}
