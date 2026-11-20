import type { Species } from './types';

export const MAX_COMPANIONS = 2;

// Heroes share the Lofi yeti model (tinted) until each yeti's own model lands in public/models/<id>.glb.
export const HEROES: Species[] = [
  {
    id: 'frost',
    name: 'Frost',
    lore: 'Last heir of the yeti line. The mystic shards hum when it is near.',
    theme: '#7aa2e3',
    height: 1.9,
    stats: { hp: 8, atk: 7, def: 7, spd: 7 },
    ability: { name: 'Resonance Pulse', description: 'A wave of shard energy that knocks back every foe nearby.' },
    skins: [
      { id: 'classic', name: 'Classic', tint: '#ffffff', swatch: ['#f4f6ff', '#7aa2e3'] },
      { id: 'midnight', name: 'Midnight', tint: '#aab4ff', swatch: ['#8f9be8', '#3d4aa8'] },
    ],
  },
  {
    id: 'ember',
    name: 'Ember',
    lore: 'Born under the volcano. Its fur still smolders from the night the palace burned.',
    theme: '#ff6b3d',
    height: 2.05,
    model: 'lofi',
    stats: { hp: 7, atk: 10, def: 6, spd: 5 },
    ability: { name: 'Magma Slam', description: 'Smashes the ground, leaving a pool of burning lava.' },
    skins: [
      { id: 'molten', name: 'Molten', tint: '#5a4646', swatch: ['#3a3030', '#ff6b3d'] },
      { id: 'ashen', name: 'Ashen', tint: '#8a8a92', swatch: ['#6d6d75', '#ffb04a'] },
    ],
  },
  {
    id: 'grove',
    name: 'Grove',
    lore: 'Keeper of the old forest paths. The trees bend aside when it walks.',
    theme: '#5fbf6a',
    height: 1.95,
    model: 'lofi',
    stats: { hp: 10, atk: 6, def: 9, spd: 4 },
    ability: { name: 'Thornwall', description: 'Raises a wall of roots that blocks attacks and traps enemies.' },
    skins: [
      { id: 'moss', name: 'Moss', tint: '#a8d8a0', swatch: ['#9fd29a', '#4f8f4a'] },
      { id: 'autumn', name: 'Autumn', tint: '#e0c090', swatch: ['#d8b483', '#b5602e'] },
    ],
  },
  {
    id: 'storm',
    name: 'Storm',
    lore: 'Fastest runner of the high peaks. Thunder follows a heartbeat behind.',
    theme: '#5ad2ff',
    height: 1.85,
    model: 'lofi',
    stats: { hp: 6, atk: 7, def: 5, spd: 10 },
    ability: { name: 'Thunder Dash', description: 'Blinks forward in a bolt of lightning, shocking everything it passes.' },
    skins: [
      { id: 'silver', name: 'Silver', tint: '#c4cad6', swatch: ['#c0c6d2', '#5ad2ff'] },
      { id: 'tempest', name: 'Tempest', tint: '#8e9ab8', swatch: ['#7f8aa6', '#c8f0ff'] },
    ],
  },
  {
    id: 'shard',
    name: 'Shard',
    lore: 'A shard of the mystic source grew into its chest. It feels every other shard calling.',
    theme: '#b48cff',
    height: 1.9,
    model: 'lofi',
    stats: { hp: 7, atk: 8, def: 6, spd: 7 },
    ability: { name: 'Crystal Storm', description: 'Fires a spray of crystal shards that seek out nearby enemies.' },
    skins: [
      { id: 'amethyst', name: 'Amethyst', tint: '#d4bcff', swatch: ['#c9b2f5', '#8b5cf6'] },
      { id: 'prism', name: 'Prism', tint: '#bfe6ff', swatch: ['#bde3fa', '#ff9fd6'] },
    ],
  },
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
