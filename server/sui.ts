import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { isValidPersonalMessageSignature, type VerifyOptions } from '@mysten/sui/verify';
import type { Economy } from './hub.ts';
import { createHolderCheck, graphqlQuery } from './holders.ts';
import { createSigner } from './voucher.ts';

export const TESTNET_GRAPHQL = 'https://graphql.testnet.sui.io/graphql';

/** Checks a wallet's personal-message signature; online so zkLogin wallets verify too. */
export function createLinkVerifier(options: VerifyOptions = { client: new SuiGraphQLClient({ url: TESTNET_GRAPHQL, network: 'testnet' }) }) {
  return async (address: string, message: string, signature: string) =>
    isValidPersonalMessageSignature(message, signature, { ...options, address }).catch(() => false);
}

/** The hub's on-chain side, from deployments/<env>.json and .secrets/signer.key; undefined when either is missing. */
export function loadEconomy(root: string, env = process.env.SUI_ENV ?? 'testnet'): Economy | undefined {
  const deployment = join(root, 'deployments', `${env}.json`);
  const key = join(root, '.secrets', 'signer.key');
  if (!existsSync(deployment) || !existsSync(key)) return undefined;
  const issuer: string | undefined = JSON.parse(readFileSync(deployment, 'utf8')).setup?.objects?.Issuer;
  if (!issuer) return undefined;
  return {
    issuer,
    signer: createSigner(Buffer.from(readFileSync(key, 'utf8').trim(), 'hex')),
    verifyLink: createLinkVerifier(),
    holdings: createHolderCheck(graphqlQuery()),
  };
}
