export type Stats = { hp: number; atk: number; def: number; spd: number };
/** `item` marks a Store skin: the Sui shop item id, sold for `shards`, or for `lofi` (whole $LOFI) when premium. */
export type Skin = { id: string; name: string; tint: string; swatch: [string, string]; item?: string; shards?: number; lofi?: number };
export type Species = {
  id: string;
  name: string;
  lore: string;
  theme: string;
  height: number;
  model?: string;
  family?: string;
  emote?: string;
  /** Voice for grunts and hurt sounds. */
  voice?: 'm' | 'f';
  /** Clip-name overrides for this species, e.g. creature locomotion for yetis. */
  clips?: Partial<Record<string, string>>;
  /** Metres the model stands into the ground, for soles with spikes or cleats under them. */
  sink?: number;
  /** A soft dark blob on the ground under the feet (cheap on every quality tier). */
  contactShadow?: boolean;
  /** Size of the head against the rest of the body (1 = as modelled). */
  headScale?: number;
  /** Outfit kit (public/models/outfits/<kit>/outfit.json): the model is its base body, dressed in its default outfit. */
  outfit?: string;
  stats: Stats;
  ability: { name: string; description: string };
  skins: Skin[];
};
export type Selection = { speciesId: string; skinId: string; companions: string[]; weapon?: 'fists' | 'sword' | 'great' | 'axe' | 'bow' };
