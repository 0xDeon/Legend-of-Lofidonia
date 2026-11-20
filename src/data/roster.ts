import type { Species } from './types';

export const ROSTER: Species[] = [
  {
    id: 'lofi',
    name: 'Lofi',
    lore: 'Last heir of the yeti line. The mystic shards hum when it is near.',
    theme: '#8b6cff',
    height: 1.9,
    stats: { hp: 9, atk: 7, def: 7, spd: 6 },
    ability: { name: 'Resonance Pulse', description: 'A wave of shard energy that knocks back every foe nearby.' },
    skins: [
      { id: 'classic', name: 'Classic', tint: '#ffffff', swatch: ['#f4f6ff', '#6f9bea'] },
      { id: 'midnight', name: 'Midnight', tint: '#9aa6ff', swatch: ['#8f9be8', '#3d4aa8'] },
      { id: 'sakura', name: 'Sakura', tint: '#ffc9dc', swatch: ['#ffd0e0', '#e86f9a'] },
    ],
  },
  {
    id: 'mossling',
    name: 'Mossling',
    lore: 'Forest keepers who remember every root. They trust no one since the fall.',
    theme: '#4fc77a',
    height: 1.1,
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
    height: 1.0,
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
    height: 2.1,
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
    height: 1.7,
    stats: { hp: 7, atk: 8, def: 8, spd: 3 },
    ability: { name: 'Gear Slam', description: 'A heavy overhead strike that stuns everything it lands on.' },
    skins: [
      { id: 'brass', name: 'Brass', tint: '#ffffff', swatch: ['#f5c242', '#8a8f9c'] },
      { id: 'steel', name: 'Steel', tint: '#b9c6e0', swatch: ['#b9c6e0', '#4c5670'] },
    ],
  },
];
