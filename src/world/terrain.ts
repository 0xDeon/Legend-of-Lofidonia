import { valleyHeight } from '../realism/valley';

export const HUB_RADIUS = 28;
export const HUB_HEIGHT = 4;
export const WATER_LEVEL = 0;

let height: ((x: number, z: number) => number) | null = null;

/** Height of the valley's ground (the plaza round the crystal sits at HUB_HEIGHT). */
export function heightAt(x: number, z: number): number {
  height ??= valleyHeight(HUB_HEIGHT);
  return height(x, z);
}

export function slopeAt(x: number, z: number): number {
  const e = 1;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}
