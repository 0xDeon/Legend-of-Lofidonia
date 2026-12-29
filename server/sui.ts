import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SuiGraphQLClient } from '@mysten/sui/graphql';
import { SuiGrpcClient } from '@mysten/sui/grpc';
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519';
import { isValidPersonalMessageSignature, type VerifyOptions } from '@mysten/sui/verify';
import type { Economy } from './hub.ts';
import { createHolderCheck, graphqlQuery } from './holders.ts';
import { createSponsor } from './sponsor.ts';
import { createSigner } from './voucher.ts';

export const TESTNET_GRAPHQL = 'https://graphql.testnet.sui.io/graphql';
export const TESTNET_FULLNODE = 'https://fullnode.testnet.sui.io:443';

const seed = (hex: string) => Buffer.from(hex.trim(), 'hex');

/** Checks a wallet's personal-message signature; online so zkLogin wallets verify too. */
export function createLinkVerifier(options: VerifyOptions = { client: new SuiGraphQLClient({ url: TESTNET_GRAPHQL, network: 'testnet' }) }) {
  return async (address: string, message: string, signature: string) =>
    isValidPersonalMessageSignature(message, signature, { ...options, address }).catch(() => false);
}

type Deployment = {
  setup?: { objects?: Record<string, unknown> };
  lophidonia: { packageId: string; upgrades?: { packageId: string }[] };
  mock_lofi?: { packageId: string };
};

/** The hub's on-chain side from a deployment record and hex key seeds; undefined without a voucher issuer. */
export function buildEconomy(dep: Deployment, signerSeed: string, sponsorSeed?: string): Economy | undefined {
  const issuer = dep.setup?.objects?.Issuer as string | undefined;
  if (!issuer) return undefined;
  const sponsor = sponsorSeed
    ? createSponsor({
        client: new SuiGrpcClient({ network: 'testnet', baseUrl: TESTNET_FULLNODE }),
        keypair: Ed25519Keypair.fromSecretKey(seed(sponsorSeed)),
        pkg: [dep.lophidonia.packageId, ...(dep.lophidonia.upgrades ?? []).map((u) => u.packageId)],
        faucetPkg: dep.mock_lofi?.packageId,
      })
    : async () => {
        throw new Error('Gas sponsoring is not set up on this server.');
      };
  return {
    issuer,
    signer: createSigner(seed(signerSeed)),
    verifyLink: createLinkVerifier(),
    holdings: createHolderCheck(graphqlQuery()),
    sponsor,
  };
}

/**
 * The hub's on-chain side, from deployments/<env>.json and .secrets/signer.key; undefined when either is missing.
 * Gas sponsoring also needs .secrets/sponsor.key (a funded address).
 */
export function loadEconomy(root: string, env = process.env.SUI_ENV ?? 'testnet'): Economy | undefined {
  const deployment = join(root, 'deployments', `${env}.json`);
  const key = join(root, '.secrets', 'signer.key');
  if (!existsSync(deployment) || !existsSync(key)) return undefined;
  const dep = JSON.parse(readFileSync(deployment, 'utf8'));
  const sponsorKey = join(root, '.secrets', 'sponsor.key');
  return buildEconomy(dep, readFileSync(key, 'utf8'), existsSync(sponsorKey) ? readFileSync(sponsorKey, 'utf8') : undefined);
}
