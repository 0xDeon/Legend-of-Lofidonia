import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { expect, test } from 'vitest';
import { createLinkVerifier, loadEconomy } from './sui.ts';

test('a wallet link verifies only for the wallet that signed that message', async () => {
  const verify = createLinkVerifier({ offline: true });
  const kp = new Ed25519Keypair();
  const address = kp.toSuiAddress();
  const message = `Link ${address} to Lophidonia account Aria`;
  const { signature } = await kp.signPersonalMessage(new TextEncoder().encode(message));
  expect(await verify(address, message, signature)).toBe(true);
  expect(await verify(new Ed25519Keypair().toSuiAddress(), message, signature)).toBe(false);
  expect(await verify(address, message + '!', signature)).toBe(false);
  expect(await verify(address, message, 'not a signature')).toBe(false);
});

test('the economy loads from the deployment file and the signer key, or not at all', () => {
  const root = mkdtempSync(join(tmpdir(), 'loph-'));
  expect(loadEconomy(root, 'testnet')).toBeUndefined();
  mkdirSync(join(root, 'deployments'));
  mkdirSync(join(root, '.secrets'));
  writeFileSync(join(root, 'deployments', 'testnet.json'), JSON.stringify({ lophidonia: { packageId: '0x' + 'b1'.repeat(32) }, setup: { objects: { Issuer: '0x' + '11'.repeat(32) } } }));
  writeFileSync(join(root, '.secrets', 'signer.key'), '07'.repeat(32));
  const eco = loadEconomy(root, 'testnet')!;
  expect(eco.issuer).toBe('0x' + '11'.repeat(32));
  expect(eco.signer.sign({ issuer: eco.issuer, player: '0x1', kind: 0, amount: 1, nonce: 1, expiresMs: 1 })).toHaveLength(64);
});
