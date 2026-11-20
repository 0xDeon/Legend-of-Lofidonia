export type Stats = { hp: number; atk: number; def: number; spd: number };
export type Accessory = 'none' | 'headphones' | 'scarf' | 'crown' | 'leaf' | 'horns';
export type BodyShape = 'round' | 'tiny' | 'long' | 'tall';
export type Palette = { body: string; belly: string; accent: string; eye: string };
export type Skin = { id: string; name: string; palette: Palette; accessory: Accessory };
export type Species = {
  id: string;
  name: string;
  lore: string;
  body: BodyShape;
  stats: Stats;
  ability: { name: string; description: string };
  skins: Skin[];
};
export type Selection = { speciesId: string; skinId: string };
