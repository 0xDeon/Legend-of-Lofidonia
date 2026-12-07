/** Hunting materials, kept by the server for each account. */
export type Material = 'fur' | 'hide' | 'bone' | 'antler';
export const MATERIALS: Record<Material, string> = { fur: 'Fur', hide: 'Hide', bone: 'Bone', antler: 'Antler' };

/** What gathering each kind of game yields (keys are the names the hunt reports). */
export const YIELDS: Record<string, Partial<Record<Material, number>>> = {
  Hare: { fur: 1 },
  Chipmunk: { fur: 1 },
  Rat: { bone: 1 },
  Elk: { hide: 2, antler: 1, bone: 1 },
};

/** Gear and horse tack, crafted on Sui as tradable items. `id` is the on-chain recipe number. */
export type Recipe = { id: number; item: string; name: string; kind: 'gear' | 'tack'; cost: Partial<Record<Material, number>> };
export const RECIPES: Recipe[] = [
  { id: 1, item: 'craft:saddle', name: 'Elk-hide Saddle', kind: 'tack', cost: { hide: 4, fur: 2 } },
  { id: 2, item: 'craft:bridle', name: 'Antler Bridle', kind: 'tack', cost: { antler: 2, hide: 2 } },
  { id: 3, item: 'craft:mantle', name: 'Fur Mantle', kind: 'gear', cost: { fur: 6, bone: 2 } },
  { id: 4, item: 'craft:charm', name: 'Bone Charm', kind: 'gear', cost: { bone: 4 } },
];
