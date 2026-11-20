import type { Species } from './types';

export const MAX_COMPANIONS = 2;

export const EMOTES = ['Flex', 'ChestBeat', 'Dab', 'Victory', 'Wave', 'Spin', 'Roar', 'Floss', 'Salute', 'Groove'];

const SIGNATURE_EMOTE: Record<string, string> = {
  'frost-1': 'Roar', 'frost-2': 'Wave', 'frost-3': 'Salute',
  'ember-1': 'ChestBeat', 'ember-2': 'Flex', 'ember-3': 'Victory',
  'grove-1': 'Groove', 'grove-2': 'Spin', 'grove-3': 'ChestBeat',
  'storm-1': 'Dab', 'storm-2': 'Floss', 'storm-3': 'Victory',
  'shard-1': 'Spin', 'shard-2': 'Wave', 'shard-3': 'Dab',
};

type HeroSpec = [n: number, name: string, lore: string, stats: [number, number, number, number], ability: string, desc: string];

const FAMILY: Record<string, { theme: string; swatch: [string, string] }> = {
  frost: { theme: '#7aa2e3', swatch: ['#f4f6ff', '#7aa2e3'] },
  ember: { theme: '#ff6b3d', swatch: ['#2e2a2a', '#ff6b3d'] },
  grove: { theme: '#5fbf6a', swatch: ['#6f8f4a', '#9fd29a'] },
  storm: { theme: '#5ad2ff', swatch: ['#8a90a0', '#5ad2ff'] },
  shard: { theme: '#b48cff', swatch: ['#c9b2f5', '#8b5cf6'] },
};

const SPECS: Record<string, HeroSpec[]> = {
  frost: [
    [1, 'Frost Herald', 'Sworn guard of the fallen princess. Its roar still carries the royal sigil.', [8, 7, 7, 6], 'Glacier Roar', 'A booming roar that freezes nearby foes in place.'],
    [2, 'Frost Elder', 'Keeper of the old yeti songs. Remembers every winter since the first shard fell.', [9, 5, 8, 4], 'Hymn of Ice', 'Heals the party and coats them in protective frost.'],
    [3, 'Frost Ranger', 'Tracker of the high passes. Never lost a trail, never lost a friend.', [7, 7, 6, 9], 'Snowblind Volley', 'Hurls a flurry of ice shards that blind and slow.'],
  ],
  ember: [
    [1, 'Ember Brawler', 'Fights with fists first and an axe second. Usually both.', [8, 9, 6, 6], 'Magma Slam', 'Smashes the ground, leaving a pool of burning lava.'],
    [2, 'Ember Reaver', 'Its chest burns hotter every time it is wronged. It has been wronged a lot.', [7, 10, 5, 6], 'Pyre Strike', 'A flaming overhead blow that ignites everything around it.'],
    [3, 'Ember Ashwalker', 'Walked out of the burning palace alive. Saw a shape in the smoke.', [8, 7, 7, 6], 'Cinder Ward', 'Wraps the party in embers that burn attackers.'],
  ],
  grove: [
    [1, 'Grove Wanderer', 'Drifts between meadows collecting stories. One of them is about the killer.', [7, 6, 7, 8], 'Pollen Drift', 'A cloud of spores that puts enemies to sleep.'],
    [2, 'Grove Shaman', 'Speaks for the old trees. The trees are very angry.', [8, 8, 7, 5], 'Thornwall', 'Raises a wall of roots that blocks attacks and traps enemies.'],
    [3, 'Grove Warden', 'Wears a bead for every promise kept. The necklace is long.', [10, 6, 9, 4], 'Ironbark', 'Hardens into living wood, shrugging off damage.'],
  ],
  storm: [
    [1, 'Storm Phantom', 'Seen only in lightning flashes. Some say it is not one yeti but many.', [6, 8, 5, 10], 'Thunder Dash', 'Blinks forward in a bolt of lightning, shocking everything it passes.'],
    [2, 'Storm Caller', 'Carries a lantern full of captured lightning. Do not ask how.', [7, 9, 5, 8], 'Chain Lightning', 'A bolt that leaps from enemy to enemy.'],
    [3, 'Storm Tinkerer', 'Builds gadgets from storm-struck scrap. Half of them work.', [7, 7, 7, 8], 'Static Trap', 'Drops a charged coil that stuns anything that steps on it.'],
  ],
  shard: [
    [1, 'Shard Seer', 'The shard in its heart glows brighter near the truth.', [6, 9, 5, 7], 'Crystal Storm', 'Fires a spray of crystal shards that seek out nearby enemies.'],
    [2, 'Shard Monarch', 'Claims the empty throne by right of crystal. Not everyone agrees.', [8, 8, 7, 5], 'Prism Crown', 'A crown of light that empowers the whole party.'],
    [3, 'Shard Oracle', 'Has foreseen how the war ends. Refuses to say.', [7, 8, 6, 7], 'Fate Mirror', 'Reflects the next attack back at its owner.'],
  ],
};

// Each hero has its own AI-generated model at public/models/<id>.glb (concepts in assets/concepts).
export const HEROES: Species[] = Object.entries(SPECS).flatMap(([family, list]) =>
  list.map(([n, name, lore, [hp, atk, def, spd], ability, description]) => ({
    id: `${family}-${n}`,
    family,
    emote: SIGNATURE_EMOTE[`${family}-${n}`],
    name,
    lore,
    theme: FAMILY[family].theme,
    height: 1.95,
    stats: { hp, atk, def, spd },
    ability: { name: ability, description },
    skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: FAMILY[family].swatch }],
  })),
);

export const COMPANIONS: Species[] = [
  {
    id: 'mossling',
    name: 'Mossling',
    lore: 'Forest keepers who remember every root. One of them saw the killer.',
    theme: '#4fc77a',
    height: 0.9,
    stats: { hp: 5, atk: 4, def: 8, spd: 8 },
    ability: { name: 'Root Bind', description: 'Vines burst from the ground and hold an enemy in place.' },
    skins: [
      { id: 'fern', name: 'Fern', tint: '#ffffff', swatch: ['#9fd8a8', '#3f9d5c'] },
      { id: 'autumn', name: 'Autumn', tint: '#ffc78f', swatch: ['#e8b88a', '#c4643e'] },
    ],
  },
  {
    id: 'embertail',
    name: 'Embertail',
    lore: 'Fire-runners of the ash dunes. Their elders were the first to be blamed.',
    theme: '#ff6b4a',
    height: 0.9,
    stats: { hp: 6, atk: 9, def: 4, spd: 8 },
    ability: { name: 'Flare Dash', description: 'Dash forward in a trail of embers, scorching anything in the path.' },
    skins: [
      { id: 'cinder', name: 'Cinder', tint: '#ffffff', swatch: ['#f6a58c', '#ff6b4a'] },
      { id: 'ash', name: 'Ash', tint: '#b8b2c8', swatch: ['#a9a2b8', '#5b5468'] },
    ],
  },
  {
    id: 'glimmerhorn',
    name: 'Glimmerhorn',
    lore: 'Stargazers of the moon cliffs. They saw something the night the princess fell.',
    theme: '#f5d76e',
    height: 1.5,
    stats: { hp: 8, atk: 5, def: 9, spd: 4 },
    ability: { name: 'Starlight Ward', description: 'A shimmering shield that protects the whole team.' },
    skins: [
      { id: 'moon', name: 'Moon', tint: '#ffffff', swatch: ['#c9d6f2', '#7f9cf0'] },
      { id: 'dawn', name: 'Dawn', tint: '#ffd9b8', swatch: ['#f7d3b0', '#f08a7a'] },
    ],
  },
  {
    id: 'cogling',
    name: 'Cogling',
    lore: 'Clockwork wanderers from the forgotten forge. Nobody knows who wound them up.',
    theme: '#f5b84a',
    height: 1.3,
    stats: { hp: 7, atk: 8, def: 8, spd: 3 },
    ability: { name: 'Gear Slam', description: 'A heavy overhead strike that stuns everything it lands on.' },
    skins: [
      { id: 'brass', name: 'Brass', tint: '#ffffff', swatch: ['#f5c242', '#8a8f9c'] },
      { id: 'steel', name: 'Steel', tint: '#b9c6e0', swatch: ['#b9c6e0', '#4c5670'] },
    ],
  },
];
