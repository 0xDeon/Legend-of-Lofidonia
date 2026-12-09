import { expect, test } from 'vitest';
import { createHolderCheck, perkFor } from './holders.ts';

const yeti = (tier: number) => ({
  __typename: 'MoveObject',
  contents: {
    type: { repr: '0xb07b09b016d28f989b6adda8069096da0c0a0ff6490f6e0866858c023b061bee::mystic_yeti::MysticYeti' },
    json: { attributes: { map: { contents: [{ key: 'Rarity Tier', value: `Tier ${tier}` }] } } },
  },
});

test('counts Mystic Yetis held directly and in normal and personal kiosks, and reads $LOFI', async () => {
  const queries: string[] = [];
  const check = createHolderCheck(async (query) => {
    queries.push(query);
    if (queries.length === 1)
      return {
        address: {
          yetis: { nodes: [{ contents: yeti(4).contents }] },
          balance: { totalBalance: '2500000000' },
          caps: { nodes: [{ contents: { json: { for: '0xk1' } } }] },
          personal: { nodes: [{ contents: { json: { cap: { for: '0xk2' } } } }] },
        },
      };
    return {
      k0: { dynamicFields: { nodes: [{ value: yeti(3) }, { value: { __typename: 'MoveValue' } }] } },
      k1: { dynamicFields: { nodes: [{ value: yeti(1) }] } },
    };
  });
  const h = await check('0xabc');
  expect(h).toEqual({ yetis: 3, bestTier: 1, lofi: 2_500_000_000n });
  expect(queries[1]).toContain('0xk1');
  expect(queries[1]).toContain('0xk2');
});

test('an address with nothing holds nothing, in one query', async () => {
  let calls = 0;
  const check = createHolderCheck(async () => {
    calls++;
    return { address: { yetis: { nodes: [] }, balance: null, caps: { nodes: [] }, personal: { nodes: [] } } };
  });
  expect(await check('0xabc')).toEqual({ yetis: 0, bestTier: null, lofi: 0n });
  expect(calls).toBe(1);
});

test('perks: $LOFI unlocks the Flurry tint, a Yeti unlocks the Yeti companion and a bigger daily cap by rarity', () => {
  expect(perkFor({ yetis: 0, bestTier: null, lofi: 0n })).toEqual({ flurryTint: false, yetiCompanion: false, dailyCapBonus: 0 });
  expect(perkFor({ yetis: 0, bestTier: null, lofi: 1n })).toEqual({ flurryTint: true, yetiCompanion: false, dailyCapBonus: 0 });
  expect(perkFor({ yetis: 2, bestTier: 4, lofi: 0n }).dailyCapBonus).toBe(100);
  expect(perkFor({ yetis: 1, bestTier: 1, lofi: 0n })).toEqual({ flurryTint: false, yetiCompanion: true, dailyCapBonus: 500 });
});
