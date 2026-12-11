/**
 * ?kits=1: characters built from outfit kits (a base body plus slot pieces) instead of their single models, until
 * approved. Flip KITS_DEFAULT to true to make kits the default; ?kits=0 then turns them off.
 */
export const KITS_DEFAULT = false;

const KITS: Record<string, { model: string; outfit: string }> = {
  eve: { model: 'chars/eve_base', outfit: '/models/outfits/wardrobe/female/outfit.json' },
  rhea: { model: 'chars/ubc_female_base', outfit: '/models/outfits/ubc/rhea/outfit.json' },
  odo: { model: 'chars/ubc_male_base', outfit: '/models/outfits/ubc/odo/outfit.json' },
};

export function kitsOn(search = typeof location === 'undefined' ? '' : location.search): boolean {
  const v = new URLSearchParams(search).get('kits');
  return v === null ? KITS_DEFAULT : v === '1';
}

export function withKit<T extends { model?: string }>(id: string, s: T, on = kitsOn()): T & { outfit?: string } {
  const k = KITS[id];
  return on && k ? { ...s, ...k } : s;
}
