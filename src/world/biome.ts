import { HUB_RADIUS } from './terrain';

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Regional climate, 0..1 each: snow in the north and on high ground (Frozen Peaks), rain in the
 * grove south of the village, sun everywhere else (Ember Flats). The village stays mild.
 * Mirrored in GLSL by SNOW_GLSL below, keep the two in sync.
 */
export function biomeAt(x: number, z: number, h: number) {
  const r = Math.hypot(x, z);
  const away = smooth(HUB_RADIUS, HUB_RADIUS + 30, r);
  const snow = Math.max(smooth(-80, -130, z), smooth(24, 32, h)) * away;
  const rain = smooth(15, -25, z) * (1 - smooth(-70, -110, z)) * away * (1 - snow);
  return { snow, rain, sun: Math.max(0, 1 - snow - rain) };
}

/** GLSL twin of biomeAt().snow for a world position (used to frost foliage and props). */
export const SNOW_GLSL = `
float biomeSnow(vec3 p) {
  float away = smoothstep(${HUB_RADIUS.toFixed(1)}, ${(HUB_RADIUS + 30).toFixed(1)}, length(p.xz));
  return max(smoothstep(-80.0, -130.0, p.z), smoothstep(24.0, 32.0, p.y)) * away;
}`;

/** Weather over time for a biome mix: showers come and go, the north snows most of the time. */
export function weatherAt(b: { snow: number; rain: number }, t: number) {
  const wave = (a: number, f: number, p: number) => a * Math.sin(t * f + p);
  const showers = Math.min(1, Math.max(0, 0.45 + wave(0.35, 0.011, 1) + wave(0.25, 0.027, 4) + wave(0.15, 0.063, 2)));
  const flurries = Math.min(1, Math.max(0, 0.65 + wave(0.25, 0.009, 3) + wave(0.15, 0.031, 0.5)));
  const rain = b.rain * showers;
  const snow = b.snow * flurries;
  const storm = Math.max(0, rain - 0.55) / 0.45;
  return { rain, snow, storm, wind: 0.25 + snow * 0.6 + rain * 0.5 };
}

/** Day cycle: phase 0 midnight, .25 sunrise, .5 noon, .75 sunset. Returns sun height in [-1, 1]. */
export const DAY_SECONDS = 720;
export function dayPhase(t: number, offset = 0.33) {
  return (((t / DAY_SECONDS + offset) % 1) + 1) % 1;
}
export function sunHeight(phase: number) {
  return Math.sin((phase - 0.25) * Math.PI * 2);
}
