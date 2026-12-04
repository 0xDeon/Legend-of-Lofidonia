import * as THREE from 'three/webgpu';
import { audio, type LoopHandle } from '../engine/audio';
import type { Env } from '../world/env';
import { HUB_RADIUS, WATER_LEVEL, heightAt } from '../world/terrain';
import type { ActorState } from './actor';
import type { EnemyKind } from './combat';
import { bowSounds } from './bow';
import { biomeAt, type Biome } from '../realism/regions';
import { animalSounds, type AnimalKind } from './animalAudio';

const STRIDE_WALK = 1.25;
const STRIDE_RUN = 1.9;

/** Footstep surface under the player. */
export function surfaceAt(x: number, z: number): 'stone' | 'snow' | 'grass' {
  if (Math.hypot(x, z) < HUB_RADIUS * 0.55) return 'stone';
  if (biomeAt(x, z).alpine > 0.6 && heightAt(x, z) > 12) return 'snow';
  return 'grass';
}

/** How much open water is around a point, 0..1, sampled on a ring. */
function waterAround(x: number, z: number) {
  let n = 0;
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    for (const r of [8, 18]) if (heightAt(x + Math.cos(a) * r, z + Math.sin(a) * r) < WATER_LEVEL) n++;
  }
  return n / 24;
}

/** Each enemy kind's voice: the wind-up cry, the cry when struck, and the death. */
const VOICES: Record<EnemyKind, { windup: string; hurt: string | null; die: string; heavyRate: number }> = {
  ghoul: { windup: 'goblin_grunt', hurt: 'goblin_hurt', die: 'goblin_die', heavyRate: 0.75 },
  brute: { windup: 'golem_roar', hurt: null, die: 'golem_roar', heavyRate: 0.75 },
  vexra: { windup: 'vexra_attack', hurt: 'vexra_hurt', die: 'vexra_die', heavyRate: 0.9 },
  malvoryn: { windup: 'malvoryn_attack', hurt: 'malvoryn_hurt', die: 'malvoryn_die', heavyRate: 0.85 },
};

/**
 * Every gameplay sound for the hero and the world around them: footsteps by surface, jumps and
 * landings, swimming, weather and time-of-day ambience, the village campfire.
 */
export function createGameAudio(voice: 'm' | 'f') {
  audio.preload('step_grass', 'step_snow', 'step_stone', 'land', 'swing', 'punch', 'clang', 'splash', 'stroke', `grunt_${voice}`, `hurt_${voice}`, 'goblin_hurt', 'goblin_grunt', 'draw', 'cloth', 'bow_loose', 'arrow_flesh', 'arrow_wood', 'arrow_ground');
  const loops: Record<string, LoopHandle> = {
    birds: audio.loop('amb_birds'),
    forest: audio.loop('amb_forest'),
    crickets: audio.loop('amb_crickets'),
    river: audio.loop('amb_river'),
    rain: audio.loop('amb_rain'),
    storm: audio.loop('amb_storm'),
    wind: audio.loop('amb_wind'),
    swim: audio.loop('amb_water'),
    fire: audio.loop('amb_fire', new THREE.Vector3(7, heightAt(7, 5) + 0.5, 5)),
    marsh: audio.loop('amb_marsh'),
    marshNight: audio.loop('amb_marsh_night'),
    alpine: audio.loop('amb_alpine'),
    desert: audio.loop('amb_desert'),
    deadwood: audio.loop('amb_deadwood'),
    dawn: audio.loop('amb_dawn'),
  };
  loops.fire.setVolume(1, 2);
  let stride = 0;
  let prev: ActorState | null = null;
  let strokeT = 0;
  let waterT = 0;
  let water = 0;
  let nextHowl = 40;
  let biome: Biome = { alpine: 0, desert: 0, marsh: 0, deadwood: 0 };
  let lastNight = -1;
  let morning = 0;
  /** Distant wildlife calling now and then, each on its own clock. */
  const distant: Record<'owl' | 'hawk' | 'elk' | 'crow' | 'coo', number> = { owl: 20, hawk: 25, elk: 50, crow: 10, coo: 12 };
  const callFrom = (kind: AnimalKind, p: ActorState, r0: number, r1: number, up = 0) => {
    const a = Math.random() * Math.PI * 2;
    const r = r0 + Math.random() * (r1 - r0);
    const x = p.x + Math.cos(a) * r;
    const z = p.z + Math.sin(a) * r;
    animalSounds.call(kind, new THREE.Vector3(x, heightAt(x, z) + up, z));
  };
  const at = new THREE.Vector3();
  bowSounds.on = (e, where) => audio.play(e === 'loose' ? 'bow_loose' : `arrow_${e}`, { at: where.clone() });

  return {
    voice,
    /** `riding`: on horseback, where the horse's hooves stand in for the rider's own feet. */
    update(p: ActorState, env: Env, dt: number, t: number, riding = false) {
      at.set(p.x, p.y + 0.2, p.z);
      // footsteps paced by distance travelled, faster cadence when running
      if (!riding && (p.mode === 'ground' || p.mode === 'crouch')) {
        if (p.grounded && p.speed > 0.5) {
          stride += p.speed * dt;
          const len = p.speed > 4.5 ? STRIDE_RUN : STRIDE_WALK;
          if (stride > len) {
            stride = 0;
            const surf = surfaceAt(p.x, p.z);
            audio.play(`step_${surf}`, { at, volume: p.mode === 'crouch' ? 0.45 : p.speed > 4.5 ? 1 : 0.75 });
          }
        } else stride = STRIDE_WALK * 0.6;
      }
      if (prev && !riding) {
        // jump, land
        if (prev.grounded && !p.grounded && p.vy > 2 && p.mode !== 'swim') {
          audio.play(`grunt_${voice}`, { volume: 0.7 });
          audio.play('cloth', { volume: 0.5 });
        }
        if (!prev.grounded && p.grounded && prev.airTime > 0.35) {
          audio.play('land', { at, volume: Math.min(1, 0.4 + prev.airTime * 0.5) });
          audio.play(`step_${surfaceAt(p.x, p.z)}`, { at });
        }
        // water
        if (prev.mode !== 'swim' && p.mode === 'swim') audio.play('splash', { at, volume: Math.min(1, 0.5 + Math.abs(prev.vy) * 0.08) });
        if (prev.mode === 'swim' && p.mode !== 'swim') audio.play('splash', { at, volume: 0.4, rate: 1.2 });
        if (p.mode === 'roll' && prev.mode !== 'roll') audio.play('cloth', { at });
        if (p.mode === 'slide' && prev.mode !== 'slide') audio.play('cloth', { at, rate: 0.8 });
      }
      if (p.mode === 'swim') {
        strokeT += dt;
        if (p.speed > 0.6 && strokeT > (p.speed > 4 ? 0.55 : 0.85)) {
          strokeT = 0;
          audio.play('stroke', { at, volume: 0.6 + p.speed * 0.06 });
        }
        if (p.sink > 0.3 && Math.random() < dt * 2) audio.play('bubble', { at, volume: 0.5 });
      }
      loops.swim.setVolume(p.mode === 'swim' ? 0.45 + Math.min(0.4, p.speed * 0.08) : 0, 0.4);

      // ambience, re-evaluated a few times a second
      waterT -= dt;
      if (waterT <= 0) {
        waterT = 0.5;
        water = waterAround(p.x, p.z);
        biome = biomeAt(p.x, p.z);
      }
      const day = 1 - env.night;
      const h = heightAt(p.x, p.z);
      const calm = 1 - Math.min(1, env.rain * 1.4 + env.snow);
      const wild = Math.min(1, biome.alpine + biome.desert + biome.deadwood);
      const valley = 1 - Math.min(1, wild + biome.marsh * 0.5);
      // a real day cycle: night falling away is the morning
      if (lastNight >= 0 && dt > 0) morning = THREE.MathUtils.clamp(morning + Math.sign(lastNight - env.night) * dt * 0.5, 0, 1);
      lastNight = env.night;
      const dawn = day * calm * valley * Math.max(env.gold * 0.8, morning * Math.min(1, env.night * 4 + env.gold), 0.15);
      loops.birds.setVolume(day * calm * 0.8 * (1 - wild * 0.85) * (1 - dawn * 0.5), 2);
      loops.dawn.setVolume(dawn, 3);
      loops.marsh.setVolume(biome.marsh * day * 0.9, 2.5);
      loops.marshNight.setVolume(biome.marsh * Math.min(1, env.night * 1.2) * 0.95, 2.5);
      loops.alpine.setVolume(biome.alpine * (0.6 + env.wind * 0.4 + env.snow * 0.3), 2.5);
      loops.alpine.setRate(0.9 + env.wind * 0.15);
      loops.desert.setVolume(biome.desert * (0.75 + env.sand * 0.4) * (1 - env.rain * 0.6), 2.5);
      loops.deadwood.setVolume(biome.deadwood * (0.9 - env.night * 0.3), 2.5);
      loops.forest.setVolume(day * 0.35 * (1 - env.rain) * (1 - wild * 0.7), 2);
      loops.crickets.setVolume(env.night * calm * 0.8 * (1 - biome.alpine), 2);
      loops.river.setVolume(Math.min(1, water * 2.2) * 0.9, 1.5);
      loops.rain.setVolume(Math.min(1, env.rain * 1.6) * (1 - env.storm), 1);
      loops.storm.setVolume(env.storm, 2);
      loops.wind.setVolume(Math.min(1, env.snow * 1.1 + env.sand * 1.2 + Math.max(0, h - 22) / 25) * 0.9, 2);
      loops.wind.setRate(0.85 + env.wind * 0.25);

      // a wolf somewhere in the dark
      if (env.night > 0.7 && t > nextHowl) {
        nextHowl = t + 35 + Math.random() * 60;
        const a = Math.random() * Math.PI * 2;
        audio.play('wolf', { at: new THREE.Vector3(p.x + Math.cos(a) * 60, p.y, p.z + Math.sin(a) * 60) });
      }
      // owls in the woods at night, hawks crying overhead, an elk bugling across the valley,
      // crows in the dead woods and pigeons cooing round the village
      if (env.night > 0.6 && t > distant.owl) {
        distant.owl = t + 25 + Math.random() * 40;
        if (biome.desert < 0.5 && biome.alpine < 0.6) callFrom('owl', p, 25, 55, 8);
      }
      if (day > 0.5 && calm > 0.5 && t > distant.hawk) {
        distant.hawk = t + 35 + Math.random() * 60;
        callFrom('hawk', p, 20, 60, 45);
      }
      if (day > 0.3 && t > distant.elk) {
        distant.elk = t + 70 + Math.random() * 90;
        if (valley > 0.5) callFrom('elk', p, 70, 130);
      }
      if (t > distant.crow) {
        distant.crow = t + 6 + Math.random() * 14;
        if (biome.deadwood > 0.4 && day > 0.3) callFrom('crow', p, 15, 45, 6);
      }
      if (t > distant.coo) {
        distant.coo = t + 8 + Math.random() * 16;
        if (day > 0.5 && Math.hypot(p.x, p.z) < HUB_RADIUS * 1.2) callFrom(Math.random() < 0.6 ? 'pigeon' : 'dove', p, 6, 20, 4);
      }
      prev = p;
    },
    swing(heavy: boolean) {
      audio.play('swing', { rate: heavy ? 0.8 : 1.05 });
      if (Math.random() < 0.45) audio.play(`grunt_${voice}`, { volume: 0.6 });
    },
    hit(kind: EnemyKind, where: THREE.Vector3, died: boolean) {
      const v = VOICES[kind];
      audio.play(kind === 'brute' ? 'clang' : 'punch', { at: where });
      const cry = died ? v.die : v.hurt;
      if (cry) audio.play(cry, { at: where, rate: died && kind === 'brute' ? 0.5 : undefined });
    },
    enemyWindup(kind: EnemyKind, where: THREE.Vector3, heavy = false) {
      const v = VOICES[kind];
      audio.play(v.windup, { at: where, rate: heavy ? v.heavyRate : 1 });
      // a heavy swing rings out a low warning
      if (heavy) audio.play('clang', { at: where, rate: 0.45, volume: 0.8 });
    },
    hurt(dead: boolean) {
      audio.play('punch', { volume: 0.7 });
      audio.play(dead ? 'die_m' : `hurt_${voice}`);
    },
    draw() {
      audio.play('draw');
    },
    dispose() {
      bowSounds.on = null;
      for (const l of Object.values(loops)) l.stop(0.6);
    },
  };
}
