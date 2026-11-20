import { fbm, noise2 } from './noise';

export const WORLD_HALF = 256;
export const HUB_RADIUS = 28;
export const HUB_HEIGHT = 4;
export const WATER_LEVEL = 0;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function raw(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const hills = fbm(x * 0.006, z * 0.006) * 14 + 5;
  const ridge = 1 - Math.abs(noise2(x * 0.012 + 40, z * 0.012 - 13));
  const peaks = ridge * ridge * 48 * smooth(70, 220, r);
  const north = smooth(-40, -200, z) * 12;
  return hills + peaks + north;
}

export function heightAt(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const t = smooth(HUB_RADIUS * 0.75, HUB_RADIUS + 40, r);
  return HUB_HEIGHT + (raw(x, z) - HUB_HEIGHT) * t;
}

export function slopeAt(x: number, z: number): number {
  const e = 1;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}
