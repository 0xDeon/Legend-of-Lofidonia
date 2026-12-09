import * as THREE from 'three/webgpu';
import { audio } from '../engine/audio';
import { surfaceAt } from './gameAudio';
import { gaitMix, WALK_SPEED, GALLOP_SPEED } from './horseRig';
import type { Horse } from './stables';

const S = { bus: 'sfx' as const, near: 4, far: 45 };
audio.register('hoof_dirt', { ...S, variants: 4, volume: 0.55, rate: [0.9, 1.1] });
audio.register('hoof_stone', { ...S, variants: 2, volume: 0.45, rate: [0.85, 1.15] });
audio.register('hoof_snow', { ...S, variants: 3, volume: 0.5, rate: [0.9, 1.1] });
audio.register('horse_snort', { ...S, variants: 3, volume: 0.6, rate: [0.92, 1.08], antiSpam: 2 });
audio.register('horse_neigh', { ...S, variants: 2, volume: 0.75, rate: [0.95, 1.05], far: 120, antiSpam: 6 });
audio.register('horse_nicker', { ...S, variants: 2, volume: 0.6, antiSpam: 3 });
audio.register('horse_chew', { ...S, variants: 2, volume: 0.45, far: 18, antiSpam: 1.5 });
audio.register('horse_blow', { ...S, variants: 1, volume: 0.55, antiSpam: 8 });
audio.register('saddle_creak', { ...S, variants: 3, volume: 0.4, rate: [0.9, 1.1], far: 20, antiSpam: 0.8 });
audio.register('whistle_call', { bus: 'sfx', variants: 2, volume: 0.6, antiSpam: 1 });

/** Where each footfall lands in one stride (0..1), and how loud, per gait. */
const BEATS = {
  // four-beat walk, two-beat trot (diagonal pairs), three-beat gallop then the flight
  walk: [0, 0.25, 0.5, 0.75],
  trot: [0, 0.5],
  gallop: [0, 0.11, 0.22],
} as const;
/** Strides per second at a ground speed, for each gait. */
const strideHz = (gait: keyof typeof BEATS, speed: number) =>
  gait === 'walk' ? 0.9 * THREE.MathUtils.clamp(speed / WALK_SPEED, 0.6, 2) : gait === 'trot' ? 1.35 * THREE.MathUtils.clamp(speed / 4.5, 0.75, 1.4) : 1.9 * THREE.MathUtils.clamp(speed / GALLOP_SPEED, 0.75, 1.3);

type Voice = { px: number; pz: number; phase: number; beat: number; next: number; galloped: number; called: boolean; ridden: boolean };

/**
 * The horses' sounds: hooves paced to each gait on the ground underfoot, snorts, nickers and grazing
 * while they stand, a neigh when whistled for, the saddle creaking and hard breathing after a gallop.
 */
export function createHorseAudio(heightAt: (x: number, z: number) => number) {
  const voices = new Map<Horse, Voice>();
  const at = new THREE.Vector3();

  return {
    /** The rider's whistle. */
    whistle() {
      audio.play('whistle_call');
    },
    update(horses: Horse[], dt: number, t: number) {
      if (dt <= 0) return;
      for (const h of horses) {
        let v = voices.get(h);
        if (!v) voices.set(h, (v = { px: h.x, pz: h.z, phase: 0, beat: 0, next: t + 3 + Math.random() * 10, galloped: 0, called: false, ridden: false }));
        const speed = Math.hypot(h.x - v.px, h.z - v.pz) / dt;
        v.px = h.x;
        v.pz = h.z;
        at.set(h.x, heightAt(h.x, h.z) + 0.3, h.z);

        if (h.called && !v.called) audio.play('horse_neigh', { at, volume: 0.9 });
        if (h.ridden !== v.ridden) audio.play('saddle_creak', { at, volume: 0.8 });
        v.called = h.called;
        v.ridden = h.ridden;

        // hooves
        if (speed > 0.35 && speed < 30) {
          const m = gaitMix(speed);
          const gait: keyof typeof BEATS = m.gallop > 0.5 ? 'gallop' : m.trot > 0.5 ? 'trot' : 'walk';
          const beats = BEATS[gait];
          const prev = v.phase;
          v.phase = (v.phase + strideHz(gait, speed) * dt) % 1;
          for (const b of beats) {
            const crossed = prev <= v.phase ? prev < b && b <= v.phase : prev < b || b <= v.phase;
            if (!crossed) continue;
            const surf = surfaceAt(h.x, h.z);
            const loud = gait === 'gallop' ? 1 : gait === 'trot' ? 0.8 : 0.55;
            audio.play(surf === 'stone' ? 'hoof_stone' : surf === 'snow' ? 'hoof_snow' : 'hoof_dirt', { at, volume: loud });
          }
          if (gait === 'gallop') v.galloped += dt;
          if (h.ridden && gait !== 'gallop' && Math.random() < dt * 0.25) audio.play('saddle_creak', { at, volume: 0.5 });
        } else {
          // pulled up after a long run: blowing hard
          if (v.galloped > 6) audio.play('horse_blow', { at });
          v.galloped = 0;
          v.phase = 0;
        }

        // standing about: snort, nicker, graze
        if (t > v.next) {
          v.next = t + 6 + Math.random() * 14;
          if (speed > 3) continue;
          const r = Math.random();
          if (!h.ridden && r < 0.45) audio.play('horse_chew', { at });
          else if (r < 0.8) audio.play('horse_snort', { at });
          else if (r < 0.95) audio.play('horse_nicker', { at });
          else audio.play('horse_neigh', { at, volume: 0.6 });
        }
      }
    },
  };
}
