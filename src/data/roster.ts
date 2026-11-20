import type { Species } from './types';

export const ROSTER: Species[] = [
  {
    id: 'lofi',
    name: 'Lofi',
    lore: 'Last heir of the Lofi line. The shards hum when it is near.',
    body: 'round',
    stats: { hp: 7, atk: 6, def: 6, spd: 6 },
    ability: { name: 'Resonance Pulse', description: 'Releases a wave of shard energy that knocks back nearby foes.' },
    skins: [
      { id: 'classic', name: 'Classic', accessory: 'headphones', palette: { body: '#b9a7e8', belly: '#f4e6f7', accent: '#ff9fb5', eye: '#2e2645' } },
      { id: 'dusk', name: 'Dusk', accessory: 'scarf', palette: { body: '#7f8fd6', belly: '#e3e8fb', accent: '#ffc58f', eye: '#232540' } },
      { id: 'royal', name: 'Royal', accessory: 'crown', palette: { body: '#f2b8cf', belly: '#fff1f5', accent: '#f6d77c', eye: '#3a2440' } },
    ],
  },
  {
    id: 'mossling',
    name: 'Mossling',
    lore: 'Forest keepers who remember every root. They trust no one since the fall.',
    body: 'tiny',
    stats: { hp: 5, atk: 4, def: 7, spd: 8 },
    ability: { name: 'Root Bind', description: 'Vines burst from the ground and hold an enemy in place.' },
    skins: [
      { id: 'fern', name: 'Fern', accessory: 'leaf', palette: { body: '#9fd8a8', belly: '#eaf7e2', accent: '#6fbf87', eye: '#24382b' } },
      { id: 'autumn', name: 'Autumn', accessory: 'leaf', palette: { body: '#e8b88a', belly: '#fbeee0', accent: '#d9805f', eye: '#3a2a20' } },
    ],
  },
  {
    id: 'embertail',
    name: 'Embertail',
    lore: 'Swift fire-runners of the ash dunes. Their elders were first to be blamed.',
    body: 'long',
    stats: { hp: 6, atk: 8, def: 4, spd: 7 },
    ability: { name: 'Flare Dash', description: 'Dashes forward in a trail of embers, scorching anything in the path.' },
    skins: [
      { id: 'cinder', name: 'Cinder', accessory: 'scarf', palette: { body: '#f6a58c', belly: '#fde7d8', accent: '#ffd36e', eye: '#3b2222' } },
      { id: 'ash', name: 'Ash', accessory: 'none', palette: { body: '#a9a2b8', belly: '#ece8f0', accent: '#f08a7a', eye: '#2a2530' } },
    ],
  },
  {
    id: 'glimmerhorn',
    name: 'Glimmerhorn',
    lore: 'Tall stargazers of the moon cliffs. They saw something the night the princess fell.',
    body: 'tall',
    stats: { hp: 8, atk: 5, def: 8, spd: 4 },
    ability: { name: 'Starlight Ward', description: 'Raises a shimmering shield that protects the whole team.' },
    skins: [
      { id: 'moon', name: 'Moon', accessory: 'horns', palette: { body: '#c9d6f2', belly: '#f5f8ff', accent: '#9fb4f0', eye: '#252a45' } },
      { id: 'dawn', name: 'Dawn', accessory: 'horns', palette: { body: '#f7d3b0', belly: '#fff6ec', accent: '#f4a3a8', eye: '#3d2b2b' } },
    ],
  },
];
