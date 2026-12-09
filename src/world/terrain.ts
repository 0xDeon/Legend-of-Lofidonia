import { valleyHeight } from '../realism/valley';
import { riverNear } from '../realism/river';
import { createDeform, type Deform } from './deform';

export const HUB_RADIUS = 28;
export const HUB_HEIGHT = 4;
export const WATER_LEVEL = 0;

let deform: Deform | null = null;

/** The valley's ground, which spells can tear up (craters, trenches) while you play. */
export function ground(): Deform {
  deform ??= createDeform(valleyHeight(HUB_HEIGHT), (x, z) => {
    const r = riverNear(x, z);
    return r.d - r.w;
  });
  return deform;
}

/** Height of the valley's ground (the plaza round the crystal sits at HUB_HEIGHT). */
export function heightAt(x: number, z: number): number {
  return ground().height(x, z);
}

export function slopeAt(x: number, z: number): number {
  const e = 1;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}
