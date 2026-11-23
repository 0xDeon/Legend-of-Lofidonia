import { WATER_LEVEL } from './terrain';

/** Material layers, in the order the terrain shader samples them. */
export const LAYERS = ['grass', 'forest', 'rock', 'snow', 'sand'] as const;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Blend weights [grass, forest, rock, snow, sand] for a terrain point.
 * h: height (m), slope: |gradient| (rise per metre), n: low-frequency noise in [-1, 1].
 */
export function splatWeights(h: number, slope: number, n: number, snowBiome = 0): number[] {
  const sand = 1 - smooth(WATER_LEVEL + 0.6, WATER_LEVEL + 1.8, h);
  const rock = smooth(0.55, 0.95, slope);
  const snow = Math.max(smooth(28, 36, h + n * 3), snowBiome * (0.75 + n * 0.25)) * (1 - rock * 0.7) * (1 - sand * 0.6);
  const meadow = Math.max(0, 1 - sand - rock - snow);
  const forestShare = smooth(-0.35, 0.35, -n);
  const w = [meadow * (1 - forestShare), meadow * forestShare, rock, snow, sand].map((x) => Math.max(0, x));
  const total = w.reduce((a, b) => a + b, 0) || 1;
  return w.map((x) => x / total);
}

/** 0..1 chance a grass blade grows here. */
export function grassDensity(w: number[], h: number): number {
  if (h < WATER_LEVEL + 0.4) return 0;
  return Math.min(1, w[0] + w[1] * 0.55);
}
