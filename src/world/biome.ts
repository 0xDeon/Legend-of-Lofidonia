import { climateAt } from './terrain';

/**
 * Regional climate at a point, 0..1 each: snow (Frozen Icelands and every high peak), rain (Murkmire
 * Swamp, the Greenwood), sun (everything else), plus how much of the point is desert, marsh and
 * forest. Read from the baked world (see worldgen.ts).
 */
export function biomeAt(x: number, z: number, _h?: number) {
  const c = climateAt(x, z);
  return { snow: c.snow, rain: c.rain, sun: c.sun, desert: c.desert, marsh: c.marsh, forest: c.forest };
}

/** 0..1 how sun-baked the ground is: straw and bare earth in the savanna, sand in the desert. */
export function drynessAt(x: number, z: number, _h?: number) {
  return climateAt(x, z).dry;
}

/**
 * Weather over time for a climate mix: showers come and go (heavier and more often in the swamp),
 * the north snows most of the time, and the desert whips up sandstorms.
 */
export function weatherAt(b: { snow: number; rain: number; desert?: number; marsh?: number }, t: number) {
  const wave = (a: number, f: number, p: number) => a * Math.sin(t * f + p);
  const showers = Math.min(1, Math.max(0, 0.45 + wave(0.35, 0.011, 1) + wave(0.25, 0.027, 4) + wave(0.15, 0.063, 2) + (b.marsh ?? 0) * 0.25));
  const flurries = Math.min(1, Math.max(0, 0.65 + wave(0.25, 0.009, 3) + wave(0.15, 0.031, 0.5)));
  const gusts = Math.min(1, Math.max(0, wave(0.9, 0.0085, 2.2) + wave(0.4, 0.023, 5) - 0.15));
  const rain = b.rain * showers;
  const snow = b.snow * flurries;
  const sand = (b.desert ?? 0) * gusts;
  const storm = Math.max(0, rain - 0.55) / 0.45;
  return { rain, snow, storm, sand, wind: 0.25 + snow * 0.6 + rain * 0.5 + sand * 1.2 };
}

/** Day cycle: phase 0 midnight, .25 sunrise, .5 noon, .75 sunset. Returns sun height in [-1, 1]. */
export const DAY_SECONDS = 720;
export function dayPhase(t: number, offset = 0.33) {
  return (((t / DAY_SECONDS + offset) % 1) + 1) % 1;
}
export function sunHeight(phase: number) {
  return Math.sin((phase - 0.25) * Math.PI * 2);
}
