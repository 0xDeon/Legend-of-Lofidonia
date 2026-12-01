import type { Weapon } from './weapons';

/** One attack: clip, playback speed, damage multiplier, reach bonus, hit arc, and when it lands (0..1 of the clip). */
export type Move = { clip: string; rate: number; dmg: number; reach: number; arc: number; hitAt: number };
export type Moveset = {
  combo: Move[];
  /** Sprinting attack. */
  run: Move;
  /** Mid-air attack. */
  air: Move;
  /** Attack out of a slide. */
  slide: Move;
  /** Heavy attack (E): big, slow, wide. */
  heavy: Move;
  block: { idle: string; hit: string };
};

/** Every attack clip plays this much faster than authored, so swings feel snappy. */
export const ATTACK_SPEED = 1.25;

const m = (clip: string, rate = 1.2, dmg = 1, hitAt = 0.4, arc = 130, reach = 0): Move => ({ clip, rate, dmg, reach, arc, hitAt });

export const MOVESETS: Record<Weapon, Moveset> = {
  fists: {
    combo: [m('Fight_Jab', 1.3, 0.8, 0.35), m('Fight_Hook', 1.25, 1, 0.4), m('Punch_Cross', 1.2, 1.1, 0.4), m('Fight_Kick', 1.15, 1.4, 0.45, 140, 0.4)],
    run: m('Sword_Kick', 1.2, 1.4, 0.4, 140, 0.6),
    air: m('Fight_Kick', 1.3, 1.5, 0.4, 160, 0.4),
    slide: m('Axe_Kick', 1.3, 1.3, 0.35, 160, 0.4),
    heavy: m('Great_Kick', 1.1, 2, 0.45, 160, 0.5),
    block: { idle: 'Sword_Block', hit: 'Fight_Hit' },
  },
  sword: {
    combo: [m('Sword_Slash1', 1.35), m('Sword_Slash3', 1.35, 1.1), m('Sword_Slash5', 1.3, 1.1), m('Sword_Strike4', 1.15, 1.3, 0.45), m('Sword_Strike2', 1.2, 1.5, 0.5, 150)],
    run: m('Sword_Strike3', 1.3, 1.4, 0.45, 140, 0.8),
    air: m('Sword_Jump', 1.1, 1.6, 0.6, 160, 0.4),
    slide: m('Sword_Kick', 1.3, 1.2, 0.35, 160, 0.4),
    heavy: m('Sword_Strike1', 1.2, 2.2, 0.5, 200, 0.4),
    block: { idle: 'Sword_BlockIdle', hit: 'Sword_BlockHit' },
  },
  great: {
    combo: [m('Great_Slash1', 1.25), m('Great_Slash3', 1.3, 1.1), m('Great_Slash5', 1.25, 1.15), m('Great_Slash4', 1.25, 1.3, 0.45, 150)],
    run: m('Great_SlideAttack', 1.25, 1.6, 0.45, 160, 1),
    air: m('Great_JumpAttack', 1.2, 2, 0.55, 180, 0.4),
    slide: m('Great_SlideAttack', 1.3, 1.5, 0.4, 160, 0.8),
    heavy: m('Great_Spin', 1.1, 2.4, 0.5, 360, 0.6),
    block: { idle: 'Great_BlockIdle', hit: 'Great_BlockHit' },
  },
  axe: {
    combo: [m('Axe_Horizontal', 1.5), m('Axe_Downward', 1.5, 1.15), m('Axe_Backhand', 1.6, 1.2), m('Axe_SpinLow', 1.5, 1.4, 0.45, 360)],
    run: m('Axe_RunJumpAttack', 1.6, 1.8, 0.5, 160, 1),
    air: m('Axe_Downward', 1.6, 1.9, 0.45, 160, 0.3),
    slide: m('Axe_Kick', 1.4, 1.3, 0.35, 160, 0.4),
    heavy: m('Axe_Spin', 1.4, 2.3, 0.5, 360, 0.5),
    block: { idle: 'Axe_BlockIdle', hit: 'Axe_BlockHit' },
  },
  bow: {
    combo: [m('Fight_Jab', 1.3, 0.8, 0.35), m('Fight_Hook', 1.25, 1, 0.4), m('Punch_Cross', 1.2, 1.1, 0.4), m('Fight_Kick', 1.15, 1.4, 0.45, 140, 0.4)],
    run: m('Sword_Kick', 1.2, 1.4, 0.4, 140, 0.6),
    air: m('Fight_Kick', 1.3, 1.5, 0.4, 160, 0.4),
    slide: m('Axe_Kick', 1.3, 1.3, 0.35, 160, 0.4),
    heavy: m('Great_Kick', 1.1, 2, 0.45, 160, 0.5),
    block: { idle: 'Sword_Block', hit: 'Fight_Hit' },
  },
};

/** Combo chaining measured from the end of the previous swing, so every hit in the chain is reachable. */
export function comboStep(c: { step: number; endsAt: number }, now: number, duration: number, n: number, window = 0.8) {
  const step = c.step >= 0 && now <= c.endsAt + window ? (c.step + 1) % n : 0;
  return { step, endsAt: now + duration };
}

export function chooseAttack(w: Weapon, s: { air: boolean; sprint: boolean; slide: boolean; heavy: boolean }, step: number): Move {
  const set = MOVESETS[w];
  if (s.heavy) return set.heavy;
  if (s.air) return set.air;
  if (s.slide) return set.slide;
  if (s.sprint) return set.run;
  return set.combo[step % set.combo.length];
}

/** A raised guard stops hits coming from within `arcDeg` of where the hero faces. */
export function blocks(me: { x: number; z: number; yaw: number }, from: { x: number; z: number }, arcDeg = 150) {
  const dx = from.x - me.x;
  const dz = from.z - me.z;
  const d = Math.hypot(dx, dz) || 1;
  return (dx * Math.sin(me.yaw) + dz * Math.cos(me.yaw)) / d >= Math.cos(((arcDeg / 2) * Math.PI) / 180);
}
