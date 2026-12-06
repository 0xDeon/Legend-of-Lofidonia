import * as THREE from 'three/webgpu';
import { audio } from '../engine/audio';

const S = { bus: 'sfx' as const, near: 5, far: 60 };
audio.register('elk_bugle', { ...S, variants: 2, volume: 0.8, rate: [0.95, 1.05], near: 20, far: 220, antiSpam: 8 });
audio.register('elk_bark', { ...S, variants: 2, volume: 0.8, rate: [0.92, 1.08], far: 90, antiSpam: 1.5 });
audio.register('elk_bolt', { ...S, variants: 1, volume: 0.7, rate: [0.9, 1.1], far: 60, antiSpam: 1 });
audio.register('elk_hurt', { ...S, variants: 1, volume: 0.85, rate: [0.95, 1.05], far: 70, antiSpam: 0.4 });
audio.register('critter_squeak', { ...S, variants: 3, volume: 0.5, rate: [0.9, 1.15], near: 3, far: 25, antiSpam: 0.25 });
audio.register('chipmunk_chirp', { ...S, variants: 2, volume: 0.5, rate: [0.95, 1.1], near: 3, far: 35, antiSpam: 0.5 });
audio.register('rustle', { ...S, variants: 2, volume: 0.45, rate: [0.9, 1.15], near: 3, far: 25, antiSpam: 0.2 });
audio.register('wing_flap', { ...S, variants: 2, volume: 0.6, rate: [0.9, 1.12], near: 4, far: 35, antiSpam: 0.15 });
audio.register('pigeon_coo', { ...S, variants: 2, volume: 0.45, rate: [0.94, 1.06], near: 3, far: 30, antiSpam: 1.5 });
audio.register('dove_coo', { ...S, variants: 1, volume: 0.45, rate: [0.95, 1.05], near: 4, far: 45, antiSpam: 3 });
audio.register('wolf_growl', { ...S, variants: 2, volume: 0.85, rate: [0.92, 1.05], far: 45, antiSpam: 1.2 });
audio.register('hawk_cry', { bus: 'ambient', variants: 2, volume: 0.55, rate: [0.95, 1.05], near: 40, far: 220, antiSpam: 6 });
audio.register('owl_hoot', { bus: 'ambient', variants: 2, volume: 0.5, rate: [0.95, 1.03], near: 15, far: 120, antiSpam: 6 });
audio.register('crow_caw', { bus: 'ambient', variants: 2, volume: 0.5, rate: [0.92, 1.08], near: 15, far: 120, antiSpam: 2 });

/** Every animal the game has a voice for. deer = elk, rabbit = hare, squirrel = chipmunk; bird is a flock bird. */
export type AnimalKind = 'deer' | 'elk' | 'rabbit' | 'hare' | 'squirrel' | 'chipmunk' | 'rat' | 'pigeon' | 'dove' | 'bird' | 'wolf' | 'hawk' | 'owl' | 'crow';

type Cue = { name: string; volume?: number; rate?: number };
type Voice = { call?: Cue; flee: Cue[]; hurt?: Cue; die?: Cue; idle?: [number, number] };

const ELK: Voice = {
  call: { name: 'elk_bugle' },
  flee: [{ name: 'elk_bark' }, { name: 'elk_bolt' }],
  hurt: { name: 'elk_hurt' },
  die: { name: 'elk_hurt', rate: 0.82, volume: 1 },
  idle: [45, 110],
};
const HARE: Voice = {
  flee: [{ name: 'critter_squeak', volume: 0.7 }, { name: 'rustle' }],
  hurt: { name: 'critter_squeak', rate: 0.85, volume: 1 },
  die: { name: 'critter_squeak', rate: 0.72, volume: 1 },
};
const CHIPMUNK: Voice = {
  call: { name: 'chipmunk_chirp', volume: 0.7 },
  flee: [{ name: 'chipmunk_chirp' }, { name: 'rustle', volume: 0.8 }],
  hurt: { name: 'critter_squeak', rate: 1.25, volume: 1 },
  die: { name: 'critter_squeak', rate: 1.05, volume: 1 },
  idle: [14, 40],
};
const VOICES: Record<AnimalKind, Voice> = {
  deer: ELK,
  elk: ELK,
  rabbit: HARE,
  hare: HARE,
  squirrel: CHIPMUNK,
  chipmunk: CHIPMUNK,
  rat: {
    call: { name: 'critter_squeak', rate: 1.3, volume: 0.45 },
    flee: [{ name: 'critter_squeak', rate: 1.2 }, { name: 'rustle', volume: 0.7 }],
    hurt: { name: 'critter_squeak', rate: 1.1, volume: 1 },
    die: { name: 'critter_squeak', rate: 0.95, volume: 1 },
    idle: [18, 50],
  },
  pigeon: { call: { name: 'pigeon_coo' }, flee: [{ name: 'wing_flap' }], idle: [8, 22] },
  dove: { call: { name: 'dove_coo' }, flee: [{ name: 'wing_flap', rate: 1.1 }], idle: [15, 40] },
  bird: { flee: [{ name: 'wing_flap', rate: 1.15, volume: 0.7 }] },
  wolf: { call: { name: 'wolf_growl', volume: 0.7 }, flee: [{ name: 'wolf_growl', rate: 1.1 }], hurt: { name: 'wolf_growl', rate: 1.3 }, die: { name: 'wolf_growl', rate: 0.75 }, idle: [10, 25] },
  hawk: { call: { name: 'hawk_cry' }, flee: [], idle: [30, 80] },
  owl: { call: { name: 'owl_hoot' }, flee: [{ name: 'wing_flap', rate: 0.8 }], idle: [20, 50] },
  crow: { call: { name: 'crow_caw' }, flee: [{ name: 'wing_flap', rate: 0.9 }, { name: 'crow_caw' }], idle: [12, 35] },
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const play = (c: Cue | undefined, at: THREE.Vector3, volume = 1) => {
  if (c) audio.play(c.name, { at: at.clone(), volume: (c.volume ?? 1) * volume, rate: c.rate });
};

/** What the wildlife reports about one animal each frame, for `track`. */
export type AnimalState = { id: number | object; kind: AnimalKind; x: number; y: number; z: number; mode: string; hp?: number };

/**
 * The wildlife's voices: calls, alarm cries and bolting hooves, squeaks and rustles, wing claps on
 * take-off, coos, growls, and the hurt and dying cries for hunting. Positions are world space.
 */
function createAnimalSounds() {
  const nextCall = new Map<number | object, number>();
  const last = new Map<number | object, { mode: string; hp: number }>();
  const at = new THREE.Vector3();

  const api = {
    /** The animal's own call (an elk's bugle, a chipmunk's chip, a coo, a growl, a hawk's cry). */
    call(kind: AnimalKind, where: THREE.Vector3, volume = 1) {
      play(VOICES[kind].call, where, volume);
    },
    /** Startled into flight: alarm call and the sound of it bolting (hooves, rustle, wings). */
    flee(kind: AnimalKind, where: THREE.Vector3) {
      for (const c of VOICES[kind].flee) play(c, where);
    },
    hurt(kind: AnimalKind, where: THREE.Vector3) {
      play(VOICES[kind].hurt, where);
    },
    die(kind: AnimalKind, where: THREE.Vector3) {
      play(VOICES[kind].die ?? VOICES[kind].hurt, where);
    },
    /** Birds bursting into the air. `count` > 1 layers a second clap for a flock. */
    takeoff(where: THREE.Vector3, count = 1) {
      audio.play('wing_flap', { at: where.clone() });
      if (count > 2) setTimeout(() => audio.play('wing_flap', { at: where.clone(), volume: 0.7, rate: 1.15 }), 90);
    },
    /** Something small diving into a bush. */
    rustle(where: THREE.Vector3, volume = 1) {
      audio.play('rustle', { at: where.clone(), volume });
    },
    /**
     * Idle-call scheduler: call each frame for an animal that is calm and in view. Plays its call now
     * and then (per-kind intervals), keyed by `id` so each animal keeps its own rhythm.
     */
    idle(id: number | object, kind: AnimalKind, where: THREE.Vector3, t: number) {
      const range = VOICES[kind].idle;
      if (!range) return;
      const next = nextCall.get(id);
      if (next === undefined) return void nextCall.set(id, t + rand(range[0] * 0.3, range[1]));
      if (t < next) return;
      nextCall.set(id, t + rand(range[0], range[1]));
      api.call(kind, where);
    },
    /** Drop an animal's idle timer and remembered state (despawned or gathered). */
    forget(id: number | object) {
      nextCall.delete(id);
      last.delete(id);
    },
    /**
     * One call per frame with every live animal: plays flee on entering 'flee', hurt when hp drops,
     * die on entering 'dead', and idle calls while it is idle, moving or grazing.
     */
    track(list: Iterable<AnimalState>, t: number) {
      for (const a of list) {
        at.set(a.x, a.y, a.z);
        const hp = a.hp ?? 0;
        const prev = last.get(a.id);
        last.set(a.id, { mode: a.mode, hp });
        if (a.mode === 'hidden') continue;
        if (prev && prev.mode !== 'hidden') {
          if (a.mode === 'dead' && prev.mode !== 'dead') api.die(a.kind, at);
          else if (a.mode !== 'dead' && hp < prev.hp) api.hurt(a.kind, at);
          else if (a.mode === 'flee' && prev.mode !== 'flee') api.flee(a.kind, at);
        }
        if (a.mode === 'idle' || a.mode === 'move' || a.mode === 'perch') api.idle(a.id, a.kind, at, t);
      }
    },
  };
  return api;
}

export const animalSounds = createAnimalSounds();
