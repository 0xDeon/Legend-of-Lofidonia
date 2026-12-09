import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from 'node:crypto';

/** A claim the player redeems on chain; mirrors `lophidonia::voucher::Claim`. */
export type Claim = { issuer: string; player: string; kind: number; amount: number; nonce: number; expiresMs: number };

export const CLAIM_KIND = { shards: 0, relic: 1, craft: 2 } as const;
const DOMAIN = Buffer.from('LOPHIDONIA_CLAIM_V1');

const address = (hex: string) => {
  const b = Buffer.from(hex.replace(/^0x/, '').padStart(64, '0'), 'hex');
  if (b.length !== 32) throw new Error(`bad address ${hex}`);
  return b;
};
const u64 = (n: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

/** BCS bytes of the Move `Claim` struct: the exact message the server signs and Move verifies. */
export function claimMessage(c: Claim): Uint8Array {
  if (DOMAIN.length > 127) throw new Error('domain too long for a one-byte length');
  return Buffer.concat([Buffer.from([DOMAIN.length]), DOMAIN, address(c.issuer), address(c.player), Buffer.from([c.kind]), u64(c.amount), u64(c.nonce), u64(c.expiresMs)]);
}

/** An ed25519 signer from a 32-byte seed. */
export function createSigner(seed: Uint8Array) {
  const der = Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed)]);
  const key: KeyObject = createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(key);
  const publicKey = new Uint8Array(pub.export({ format: 'der', type: 'spki' }).subarray(-32));
  return {
    publicKey,
    sign: (c: Claim) => new Uint8Array(sign(null, claimMessage(c), key)),
    verify: (c: Claim, sig: Uint8Array) => verify(null, claimMessage(c), pub, sig),
  };
}
