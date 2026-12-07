import { rng } from '../world/noise';

/** Time of day the valley is shown at. */
export type Mood = 'day' | 'golden' | 'night';

/**
 * The day's round, repeating: night, dawn, day, an overcast spell with a shower, day again, dusk.
 * With each phase 4-5 minutes, a half-hour session sees all of night, golden hour, day and rain.
 */
export const PHASES: { mood: Mood; rain: number }[] = [
  { mood: 'night', rain: 0 },
  { mood: 'golden', rain: 0 },
  { mood: 'day', rain: 0 },
  { mood: 'day', rain: 1 },
  { mood: 'day', rain: 0 },
  { mood: 'golden', rain: 0 },
];

/** Index of a phase showing `mood`, picked at random where there are two (dawn or dusk, either day). */
export function phaseOf(mood: Mood, rand = Math.random) {
  const all = PHASES.flatMap((p, i) => (p.mood === mood && !p.rain ? [i] : []));
  return all[Math.floor(rand() * all.length)];
}

/**
 * When each phase holds and blends: phase `a` is shown, blending into `b` (the next) by `k` (0..1).
 * Each phase lasts 240-300 s, the last 60-90 s of it a smoothstepped blend into the next. `frozen`
 * keeps the starting phase for ever.
 */
export function createSchedule(start: number, seed: number, frozen = false) {
  const r = rng(seed);
  const spans: { a: number; len: number; blend: number }[] = [];
  let a = start;
  const grow = () => {
    // showers pass quicker than the clear spells, so most of the day is open sky and golden light
    spans.push(PHASES[a].rain ? { a, len: 130 + r() * 30, blend: 40 + r() * 15 } : { a, len: 240 + r() * 60, blend: 60 + r() * 30 });
    a = (a + 1) % PHASES.length;
  };
  return {
    at(t: number) {
      if (frozen) return { a: start, b: (start + 1) % PHASES.length, k: 0 };
      let i = 0;
      let t0 = 0;
      for (;;) {
        if (i >= spans.length) grow();
        const s = spans[i];
        if (t < t0 + s.len) {
          const x = Math.min(1, Math.max(0, (t - (t0 + s.len - s.blend)) / s.blend));
          return { a: s.a, b: (s.a + 1) % PHASES.length, k: x * x * (3 - 2 * x) };
        }
        t0 += s.len;
        i++;
      }
    },
  };
}

/**
 * The lighting sky between two skies: `out` = mix(a, b, k), pulled toward its own grey (and dimmed)
 * by `overcast`. RGBA float texels.
 */
export function blendSky(out: Float32Array, a: Float32Array, b: Float32Array, k: number, overcast: number) {
  const o = overcast;
  for (let i = 0; i < out.length; i += 4) {
    const r = a[i] + (b[i] - a[i]) * k;
    const g = a[i + 1] + (b[i + 1] - a[i + 1]) * k;
    const bl = a[i + 2] + (b[i + 2] - a[i + 2]) * k;
    // overcast: the sun's glare spread into an even, darker grey
    const grey = Math.min(r * 0.2126 + g * 0.7152 + bl * 0.0722, 4) * 0.55;
    out[i] = r + (grey - r) * o;
    out[i + 1] = g + (grey - g) * o;
    out[i + 2] = bl + (grey - bl) * o;
    out[i + 3] = 1;
  }
  return out;
}
