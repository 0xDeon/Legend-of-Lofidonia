import { FIELDS } from '../realism/flowers';
import { GROVE } from '../realism/cherry';
import { VALLEY_BOUND } from '../realism/valley';
import { MARSH_WATER, biomeNameAt } from '../realism/regions';
import { HUB_RADIUS, heightAt } from './terrain';

/** Half the side of the square the maps cover. */
export const MAP_HALF = VALLEY_BOUND + 50;

const FIELD_NAME = { lily: 'Lily Meadow', whiteRose: 'White Rose Garden', spiderLily: 'Spider Lily Field' } as Record<string, string>;
const BIOME_NAME = { alpine: 'Frostpeak', desert: 'Sunscar Dunes', marsh: 'Mirewater Marsh', deadwood: 'Greywood' } as Record<string, string>;
const BIOME_RGB = { alpine: [222, 226, 232], desert: [206, 182, 132], marsh: [70, 80, 52], deadwood: [112, 102, 90] } as Record<string, [number, number, number]>;
const FIELD_RGB = { lily: [214, 214, 196], whiteRose: [226, 222, 210], spiderLily: [168, 40, 34] } as Record<string, [number, number, number]>;

/** Name of the place at a world point. */
export function placeName(x: number, z: number): string {
  const d = Math.hypot(x, z);
  if (d < HUB_RADIUS + 12) return 'Frostfall Village';
  for (const f of FIELDS) if (Math.hypot(x - f.x, z - f.z) < f.r + 6) return FIELD_NAME[f.kind] ?? 'Blossom Fields';
  if (Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r + 6) return 'Cherry Grove';
  const b = biomeNameAt(x, z);
  if (b) return BIOME_NAME[b];
  return d > 110 ? 'Whispering Hills' : 'Blossom Valley';
}

/** Map colour of the ground at a world point. */
export function mapColor(x: number, z: number): [number, number, number] {
  const d = Math.hypot(x, z);
  if (d < HUB_RADIUS) return [150, 136, 110];
  for (const f of FIELDS) if (Math.hypot(x - f.x, z - f.z) < f.r) return FIELD_RGB[f.kind] ?? [200, 200, 200];
  if (Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r) return [222, 160, 182];
  const b = biomeNameAt(x, z);
  if (b === 'marsh' && heightAt(x, z) < MARSH_WATER) return [62, 98, 130];
  if (b) return BIOME_RGB[b];
  // meadow in the valley floor, darker woods and hills further out
  const k = Math.min(1, Math.max(0, (d - 60) / 80));
  return [86 - 24 * k, 120 - 30 * k, 56 - 14 * k];
}

/** Inside a flower field or the cherry grove (kept free of camps and fights). */
export function inGarden(x: number, z: number, margin = 0): boolean {
  return FIELDS.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + margin) || Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r + margin;
}
