import type { Species } from './types';
import { kitsOn, withKit } from './kitFlag';

export const MAX_COMPANIONS = 2;

export const EMOTES = [
  'GangnamStyle', 'HipHop', 'RobotDance', 'ChickenDance', 'Salsa', 'Maraschino', 'Thriller', 'Breakdance',
  'Uprock', 'Victory', 'Taunt', 'Shrug', 'Battlecry', 'Flex',
];

/** Each hero moves differently: idle, walk and run clips per character. */
const STYLE = {
  brute: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run', attack: 'Mutant_Swipe', jump: 'Mutant_Jump' },
  gentleGiant: { idle: 'Loco_IdleA', walk: 'Mutant_Walk', run: 'Jog_Fwd_Loop', attack: 'Mutant_Swipe' },
  tracker: { idle: 'Loco_IdleD', walk: 'Loco_WalkB', run: 'Sprint_Loop' },
  knight: { idle: 'Loco_IdleB', walk: 'Walk_Loop', run: 'Jog_Fwd_Loop' },
  lofi: { idle: 'Idle_Loop', walk: 'Walk_Loop', run: 'Sprint_Loop' },
  rogue: { idle: 'Idle_Talking_Loop', walk: 'Walk_Loop', run: 'Sprint_Loop' },
  warden: { idle: 'Great_Idle', walk: 'Walk_Loop', run: 'Great_Run' },
  stalker: { idle: 'Spell_Simple_Idle_Loop', walk: 'Loco_WalkB', run: 'Sprint_Loop' },
  // Mixamo clips inside eve.glb (tools/build_eve.sh); crouch, fall and swim come from the shared library, retargeted
  eve: { idle: 'Idle', walk: 'Walk', run: 'Run_Alt', jump: 'Jump', crawl: 'Sneak_Walk', crouch: 'Move_CrouchIdle', fall: 'Move_Fall', swim: 'Move_Swim', swimIdle: 'Move_Tread' },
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
  skins: [
    { id: 'original', name: 'Original', tint: '#ffffff', swatch: [theme, '#ffffff'] },
    { id: 'frost', name: 'Frostbound', tint: '#bcd6ff', swatch: ['#dfeaff', '#6f97e8'], item: `skin:${id}:frost`, shards: 400 },
    { id: 'ember', name: 'Emberforged', tint: '#ffb48c', swatch: ['#ffd2b0', '#d8542e'], item: `skin:${id}:ember`, shards: 600 },
    { id: 'mystic', name: 'Mystic', tint: '#c8b0ff', swatch: ['#e6dcff', '#7a52d6'], item: `skin:${id}:mystic`, lofi: 100 },
  ],
});

export const HEROES: Species[] = [
  { ...hero('lofi', 'yetis', 'Lofi', 'lofi_yeti', 1.95, '#4f7fd6',
    'The chillest yeti on the mountain. Claimed the mystic energy source the night the princess fell, and now carries the flag for every Lofi.', [8, 8, 8, 7],
    'Mystic Calm', 'Sits down, breathes out, and a ring of frost energy heals the party and freezes nearby foes.', 'HipHop', STYLE.lofi), voice: 'm', headScale: 0.9 },
  hero('yeti-warlord', 'yetis', 'Tundra Warlord', 'yeti_warrior', 2.05, '#8b6cff',
    'Horned chieftain of the high glaciers. Swore to find whoever killed the princess.', [9, 9, 7, 4],
    'Glacier Slam', 'Smashes both fists down, cracking the ground and freezing nearby foes.', 'Battlecry', STYLE.brute),
  hero('frosty', 'yetis', 'Frosty', 'frosty_yeti', 2.1, '#7aa2e3',
    'Gentle giant of the snow caves. Hugs friends, hurls boulders at everyone else.', [10, 7, 8, 5],
    'Avalanche Roar', 'A roar that sends a wall of snow rolling over enemies.', 'Flex', STYLE.gentleGiant),
  // crampon spikes bite into the ground so the boot soles stand on it
  { ...hero('kelvin', 'frostfolk', 'Kelvin', 'kelvin', 1.85, '#5aa0e6',
    'Arctic tracker who has crossed every ice field in Lophidonia. Hunts yeti poachers for a living.', [8, 8, 7, 6],
    'Frost Lance', 'Throws a spear of ice that pins the first enemy it hits.', 'GangnamStyle', STYLE.tracker), sink: 0.04 },
  hero('paladin', 'knights', 'Sir Bastion', 'paladin', 1.88, '#e6c35a',
    'Last knight of the princess guard. Blames himself for the night she fell.', [8, 7, 10, 5],
    'Shield of Dawn', 'Raises a radiant barrier that blocks attacks for the whole party.', 'Victory', STYLE.knight),
  // ?kits=1: an MPFB base body on Eve's Mixamo skeleton, dressed from the female wardrobe (kitFlag.ts)
  withKit('eve', { ...hero('eve', 'wanderers', 'Eve', 'eve', 1.7, '#c8643c',
    'A wanderer from beyond the mountains, light on her feet and quieter than any hunter in Frostfall.', [7, 7, 6, 9],
    'Shadow Step', 'Slips out of sight for a moment and reappears behind the nearest foe.', 'Salsa', STYLE.eve),
    voice: 'f', contactShadow: true, skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: ['#c8643c', '#ffffff'] }] }),
  hero('goblin-tinker', 'goblins', 'Grix', 'goblin', 1.55, '#5ad2ff',
    'Sly goblin tinkerer. Knows every tunnel in Lophidonia and sells maps to all sides.', [6, 7, 5, 10],
    'Bomb Toss', 'Lobs a sputtering bomb that knocks enemies off their feet.', 'Breakdance', STYLE.rogue),
  // ?kits=1 only: the male base body, dressed from the male wardrobe
  ...(kitsOn()
    ? [{ ...hero('drifter', 'wanderers', 'Drifter', 'exo_base', 1.8, '#5b7a99',
        'A drifter from the far passes who trades for whatever he can wear.', [7, 7, 7, 8],
        'Second Wind', 'Shrugs off the last blow and is back on his feet.', 'Shrug', STYLE.eve),
      voice: 'm' as const, contactShadow: true, outfit: '/models/outfits/wardrobe/male/outfit.json', skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: ['#5b7a99', '#ffffff'] as [string, string] }] }]
    : []),
];

export const COMPANIONS: Species[] = ([
  // story companions, built from scratch on the game skeleton (tools/blender/build_char.py)
  {
    id: 'rhea',
    name: 'Rhea Thornwood',
    model: 'chars/rhea',
    lore: 'Ranger of the Greenwood. She tracked the princess’s killer to the edge of the old forge and saw the face slip.',
    theme: '#3f6b3a',
    height: 1.75,
    clips: STYLE.knight,
    stats: { hp: 6, atk: 8, def: 5, spd: 9 },
    ability: { name: 'Thornshot', description: 'A volley of arrows that roots the first enemy it strikes.' },
    skins: [{ id: 'original', name: 'Greenwood', tint: '#ffffff', swatch: ['#3f6b3a', '#5a4330'] }],
  },
  {
    id: 'odo',
    name: 'Brother Odo',
    model: 'chars/odo',
    lore: 'Wandering monk of the ember shrines. Keeps the old song that tells where the sword was broken.',
    theme: '#c97a24',
    height: 1.8,
    clips: STYLE.lofi,
    stats: { hp: 8, atk: 5, def: 7, spd: 6 },
    ability: { name: 'Ember Chant', description: 'A slow chant that heals the party and burns demons standing close.' },
    skins: [{ id: 'original', name: 'Saffron', tint: '#ffffff', swatch: ['#c97a24', '#a8322a'] }],
  },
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
] as Species[]).map((c) => withKit(c.id, c));

/** Shown in the menu and the game for now; the rest are hidden, not deleted. */
const SHOWN = new Set(['lofi', 'eve', 'drifter']);
export const PLAYABLE_HEROES = HEROES.filter((h) => SHOWN.has(h.id));
export const PARTY_COMPANIONS = COMPANIONS.filter((c) => SHOWN.has(c.id));
