import { describe, expect, it } from 'vitest';
import { blendSky, createSchedule, PHASES } from './daycycle';

const kindOf = (i: number) => (PHASES[i].rain > 0 ? 'rain' : PHASES[i].mood);

describe('createSchedule', () => {
  it('shows night, golden hour, day and rain within 30 minutes from any starting phase', () => {
    for (let start = 0; start < PHASES.length; start++)
      for (let seed = 1; seed <= 20; seed++) {
        const s = createSchedule(start, seed);
        const seen = new Set<string>();
        for (let t = 0; t <= 1800; t += 2) {
          const p = s.at(t);
          seen.add(kindOf(p.k < 0.5 ? p.a : p.b));
        }
        expect([...seen].sort()).toEqual(['day', 'golden', 'night', 'rain']);
      }
  });

  it('holds each clear phase 4 to 5 minutes and each shower 2 to 3, then blends into the next', () => {
    const s = createSchedule(0, 7);
    let holds = 0;
    let blends = 0;
    let last = s.at(0);
    let runStart = 0;
    let blendStart = -1;
    for (let t = 0; t <= 3600; t += 0.5) {
      const p = s.at(t);
      if (p.k > 0 && blendStart < 0) blendStart = t;
      if (p.a !== last.a) {
        const shower = PHASES[last.a].rain > 0;
        expect(t - runStart).toBeGreaterThanOrEqual((shower ? 130 : 240) - 1);
        expect(t - runStart).toBeLessThanOrEqual((shower ? 160 : 300) + 1);
        expect(t - blendStart).toBeGreaterThanOrEqual((shower ? 40 : 60) - 1);
        expect(t - blendStart).toBeLessThanOrEqual((shower ? 55 : 90) + 1);
        holds++;
        blends++;
        runStart = t;
        blendStart = -1;
      }
      expect(p.b).toBe((p.a + 1) % PHASES.length);
      expect(p.k).toBeGreaterThanOrEqual(0);
      expect(p.k).toBeLessThanOrEqual(1);
      last = p;
    }
    expect(holds).toBeGreaterThan(10);
    expect(blends).toBe(holds);
  });

  it('frozen stays on its starting phase', () => {
    const s = createSchedule(2, 1, true);
    for (const t of [0, 500, 5000]) expect(s.at(t)).toEqual({ a: 2, b: 3, k: 0 });
  });
});

describe('blendSky', () => {
  it('mixes two skies by k and pulls toward grey by overcast', () => {
    const a = new Float32Array([1, 0, 0, 1]);
    const b = new Float32Array([0, 0, 1, 1]);
    const out = new Float32Array(4);
    blendSky(out, a, b, 0.25, 0);
    expect(Array.from(out)).toEqual([0.75, 0, 0.25, 1]);
    blendSky(out, a, a, 0, 1);
    const grey = out[0];
    expect(out[1]).toBeCloseTo(grey);
    expect(out[2]).toBeCloseTo(grey);
    expect(grey).toBeLessThan(1);
  });
});
