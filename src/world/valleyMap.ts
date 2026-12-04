import { FIELDS } from '../realism/flowers';
import { GROVE } from '../realism/cherry';
import { VALLEY_BOUND } from '../realism/valley';
import { regionName } from './buildWorld';
import { HUB_RADIUS, WORLD_HALF, layersAt } from './terrain';

export { VALLEY } from './worldMode';
import { VALLEY } from './worldMode';

/** Half the side of the square the maps cover. */
export const MAP_HALF = VALLEY ? VALLEY_BOUND + 50 : WORLD_HALF;

const FIELD_NAME = { lily: 'Lily Meadow', whiteRose: 'White Rose Garden', spiderLily: 'Spider Lily Field' } as Record<string, string>;
const FIELD_RGB = { lily: [214, 214, 196], whiteRose: [226, 222, 210], spiderLily: [168, 40, 34] } as Record<string, [number, number, number]>;

/** Name of the place at a world point. */
export function placeName(x: number, z: number): string {
  if (!VALLEY) return regionName(x, z);
  const d = Math.hypot(x, z);
  if (d < HUB_RADIUS + 12) return 'Frostfall Village';
  for (const f of FIELDS) if (Math.hypot(x - f.x, z - f.z) < f.r + 6) return FIELD_NAME[f.kind] ?? 'Blossom Fields';
  if (Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r + 6) return 'Cherry Grove';
  return d > 110 ? 'Whispering Hills' : 'Blossom Valley';
}

const LAYER_RGB: [number, number, number][] = [
  [86, 120, 56], [124, 104, 78], [128, 124, 116], [232, 238, 244], [196, 182, 140], [222, 190, 128],
  [190, 116, 70], [182, 166, 136], [72, 66, 44], [92, 112, 50], [168, 210, 222], [140, 132, 122],
];

/** Map colour of the ground at a world point. */
export function mapColor(x: number, z: number): [number, number, number] {
  if (!VALLEY) {
    let rgb: [number, number, number] = [0, 0, 0];
    layersAt(x, z).forEach((v, l) => (rgb = [rgb[0] + LAYER_RGB[l][0] * v, rgb[1] + LAYER_RGB[l][1] * v, rgb[2] + LAYER_RGB[l][2] * v]));
    return rgb;
  }
  const d = Math.hypot(x, z);
  if (d < HUB_RADIUS) return [150, 136, 110];
  for (const f of FIELDS) if (Math.hypot(x - f.x, z - f.z) < f.r) return FIELD_RGB[f.kind] ?? [200, 200, 200];
  if (Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r) return [222, 160, 182];
  // meadow in the valley floor, darker woods and hills further out
  const k = Math.min(1, Math.max(0, (d - 60) / 80));
  return [86 - 24 * k, 120 - 30 * k, 56 - 14 * k];
}

/** Inside a flower field or the cherry grove (kept free of camps and fights). */
export function inGarden(x: number, z: number, margin = 0): boolean {
  if (!VALLEY) return false;
  return FIELDS.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + margin) || Math.hypot(x - GROVE.x, z - GROVE.z) < GROVE.r + margin;
}
