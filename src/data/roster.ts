import type { Species } from './types';

export const MAX_COMPANIONS = 2;

export const EMOTES = [
  'GangnamStyle', 'HipHop', 'RobotDance', 'ChickenDance', 'Salsa', 'Maraschino', 'Thriller', 'Breakdance',
  'Uprock', 'Victory', 'Taunt', 'Shrug', 'Battlecry', 'Flex',
];

/** Each hero moves differently: idle, walk and run clips per character. */
const STYLE = {
  brute: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run', attack: 'Mutant_Swipe', jump: 'Mutant_Jump' },
  gentleGiant: { idle: 'Idle_Loop', walk: 'Mutant_Walk', run: 'Loco_RunB', attack: 'Mutant_Swipe' },
  tracker: { idle: 'Loco_IdleD', walk: 'Loco_WalkB', run: 'Loco_RunC' },
  knight: { idle: 'Loco_IdleB', walk: 'Loco_WalkA', run: 'Loco_RunA' },
  rogue: { idle: 'Idle_Talking_Loop', walk: 'Walk_Loop', run: 'Loco_RunD' },
  warden: { idle: 'Great_Idle', walk: 'Loco_WalkA', run: 'Great_Run' },
  stalker: { idle: 'Spell_Simple_Idle_Loop', walk: 'Loco_WalkB', run: 'Sprint_Loop' },
};


// Heroes are CC-BY Sketchfab characters rigged to the shared animation library (credits in docs/models.md).
const hero = (
  id: string,
  family: string,
  name: string,
  model: string,
  height: number,
  theme: string,
  lore: string,
  stats: [number, number, number, number],
  ability: string,
  description: string,
  emote: string,
  clips?: Species['clips'],
): Species => ({
  id,
  family,
  name,
  model: `chars/${model}`,
  height,
  theme,
  lore,
  emote,
  clips,
  stats: { hp: stats[0], atk: stats[1], def: stats[2], spd: stats[3] },
  ability: { name: ability, description },
  skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: [theme, '#ffffff'] }],
});

export const HEROES: Species[] = [
  hero('yeti-warlord', 'yetis', 'Tundra Warlord', 'yeti_warrior', 2.35, '#8b6cff',
    'Horned chieftain of the high glaciers. Swore to find whoever killed the princess.', [9, 9, 7, 4],
    'Glacier Slam', 'Smashes both fists down, cracking the ground and freezing nearby foes.', 'Battlecry', STYLE.brute),
  hero('frosty', 'yetis', 'Frosty', 'frosty_yeti', 2.35, '#7aa2e3',
    'Gentle giant of the snow caves. Hugs friends, hurls boulders at everyone else.', [10, 7, 8, 5],
    'Avalanche Roar', 'A roar that sends a wall of snow rolling over enemies.', 'Flex', STYLE.gentleGiant),
  hero('kelvin', 'frostfolk', 'Kelvin', 'kelvin', 2.35, '#5aa0e6',
    'Arctic tracker who has crossed every ice field in Lophidonia. Hunts yeti poachers for a living.', [8, 8, 7, 6],
    'Frost Lance', 'Throws a spear of ice that pins the first enemy it hits.', 'GangnamStyle', STYLE.tracker),
  hero('paladin', 'knights', 'Sir Bastion', 'paladin', 2.3, '#e6c35a',
    'Last knight of the princess guard. Blames himself for the night she fell.', [8, 7, 10, 5],
    'Shield of Dawn', 'Raises a radiant barrier that blocks attacks for the whole party.', 'Victory', STYLE.knight),
  hero('iron-warden', 'knights', 'Iron Warden', 'bulky_knight', 2.35, '#9aa3b5',
    'Horned sentinel of the old citadel. Has not taken off his armour since the princess fell.', [10, 8, 10, 3],
    'Bulwark Charge', 'Lowers his shoulder and barrels forward, scattering everything in his path.', 'Taunt', STYLE.warden),
  hero('goblin-tinker', 'goblins', 'Grix', 'goblin', 2.35, '#5ad2ff',
    'Sly goblin tinkerer. Knows every tunnel in Lophidonia and sells maps to all sides.', [6, 7, 5, 10],
    'Bomb Toss', 'Lobs a sputtering bomb that knocks enemies off their feet.', 'Breakdance', STYLE.rogue),
  { ...hero('vessra', 'drakes', 'Vessra', 'draconic_sorceress', 2.3, '#c0582f',
    'Draconic sorceress from the ember wastes. Hunts the entity that wore the princess’s face.', [6, 10, 5, 8],
    'Cinder Veil', 'Wraps herself in embers, then bursts them outward in a ring of fire.', 'Salsa', STYLE.stalker), voice: 'f' },
];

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
