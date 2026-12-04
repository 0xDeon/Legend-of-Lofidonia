import { MARSH_WATER, biomeAt } from '../realism/regions';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Depth (m) of the snow lying at a point, 0..0.6: deep only high on the alpine mountains. */
export function snowDepth(x: number, z: number, ground: number) {
  return 0.6 * smooth(0.3, 0.8, biomeAt(x, z).alpine) * smooth(12, 35, ground);
}

/** Depth (m) of the marsh's open water over ground of height `ground`; 0 outside the marsh. */
export function waterDepth(x: number, z: number, ground: number) {
  if (ground >= MARSH_WATER || biomeAt(x, z).marsh <= 0.25) return 0;
  return MARSH_WATER - ground;
}

/** Share of full speed (0.35..1) left wading through `snow` and `water` metres deep. */
export function dragFactor(snow: number, water: number) {
  return Math.max(0.35, 1 - Math.min(0.45, snow * 0.9) - Math.min(0.55, water * 0.6));
}
