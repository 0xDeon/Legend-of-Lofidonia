import { expect, test } from 'vitest';
import { claimMessage, createSigner } from './voucher.ts';

const ISSUER = '0x' + '11'.repeat(32);
const PLAYER = '0x' + '0b'.padStart(64, '0');

test('the claim message is the BCS of the Move Claim struct', () => {
  const msg = claimMessage({ issuer: ISSUER, player: PLAYER, kind: 0, amount: 100, nonce: 1, expiresMs: 2000 });
  const hex = Buffer.from(msg).toString('hex');
  const domain = Buffer.from('LOPHIDONIA_CLAIM_V1').toString('hex');
  expect(hex).toBe(
    '13' + domain + '11'.repeat(32) + '0b'.padStart(64, '0') + '00' + '6400000000000000' + '0100000000000000' + 'd007000000000000',
  );
});

test('signatures verify against the signer public key and are deterministic', () => {
  const signer = createSigner(Buffer.alloc(32, 7));
  expect(signer.publicKey).toHaveLength(32);
  const claim = { issuer: ISSUER, player: PLAYER, kind: 1, amount: 1, nonce: 3, expiresMs: 2000 };
  const sig = signer.sign(claim);
  expect(sig).toHaveLength(64);
  expect(signer.verify(claim, sig)).toBe(true);
  expect(signer.verify({ ...claim, amount: 2 }, sig)).toBe(false);
  expect(Buffer.from(signer.sign(claim))).toEqual(Buffer.from(sig));
});
