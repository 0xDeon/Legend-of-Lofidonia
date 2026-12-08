/**
 * Spells and forms: what each one is, its key and cooldown, and the small sums the casting uses.
 * Everything here is plain data and maths, so it can be tested without a scene.
 */

export type SpellId = 'fire' | 'lance' | 'sever' | 'shear' | 'eclipse' | 'explosion' | 'singularity' | 'tornado' | 'thunder' | 'ascend' | 'stillmind';

export type SpellDef = {
  name: string;
  /** Keyboard code that casts it. */
  key: string;
  /** Label on the spell bar. */
  label: string;
  colour: string;
  cooldown: number;
  /** Seconds of holding for a full charge; tap-cast when absent. */
  hold?: number;
  /** Dropped on a spot: hold to place a marker this many metres across, let go to cast it there. */
  aim?: number;
  /** Forms: how long they last. */
  lasts?: number;
  description: string;
};

export const SPELLS: Record<SpellId, SpellDef> = {
  fire: { name: 'Fire', key: 'KeyZ', label: 'Z', colour: '#ff6a1a', cooldown: 2.5, hold: 1.2, aim: 8, description: 'A bolt of fire that bursts into a firestorm where it lands. Hold to make it bigger. Everything that can burn, burns.' },
  lance: { name: 'Frost Lance', key: 'KeyX', label: 'X', colour: '#9fe6ff', cooldown: 3.5, description: 'A spear of ice that freezes the first foe it hits. Strike a frozen foe to shatter it.' },
  sever: { name: 'Sever', key: 'KeyG', label: 'G', colour: '#ff3b4a', cooldown: 6, hold: 1.5, description: 'Hold: cuts gather round you one by one, ten of them. Let go and all ten fly at once, slicing through everything on their line.' },
  shear: { name: 'Crimson Domain', key: 'KeyY', label: 'Y', colour: '#ff1428', cooldown: 20, description: 'A ring of red runes opens at your feet and the world turns red and black. For five seconds everything inside is cut, hundreds of times, then torn apart by one last storm of great cuts.' },
  eclipse: { name: 'Eclipse', key: 'KeyU', label: 'U', colour: '#b46bff', cooldown: 16, hold: 1.6, description: 'Hold: a crimson star and a blue one are pulled together. Let go and the violet orb they make erases a line through the world.' },
  explosion: { name: 'Explosion', key: 'KeyI', label: 'I', colour: '#ff4a1c', cooldown: 10, aim: 24, description: 'Circles gather in the sky over where you look, and then nothing there is left standing.' },
  singularity: { name: 'Singularity', key: 'KeyO', label: 'O', colour: '#a06bff', cooldown: 16, lasts: 5, aim: 20, description: 'A black hole held open over a place. It tears up the ground, trees and houses and takes them in, then throws it all out.' },
  tornado: { name: 'Tornado', key: 'KeyP', label: 'P', colour: '#9fd0d4', cooldown: 14, lasts: 8, aim: 12, description: 'A whirlwind called down where you look, led about by your aim. It rips up whatever it crosses.' },
  thunder: { name: 'Thunder', key: 'KeyN', label: 'N', colour: '#9fc4ff', cooldown: 12, aim: 18, description: 'The sky over where you look goes dark, then lightning comes down on it again and again. Each strike blasts the ground and sets it alight.' },
  ascend: { name: 'Ascend', key: 'KeyK', label: 'K', colour: '#ffd25a', cooldown: 40, lasts: 15, description: 'Power up in a blaze of gold: hit harder and move faster for a while.' },
  stillmind: { name: 'Stillmind', key: 'KeyL', label: 'L', colour: '#dfe9ff', cooldown: 45, lasts: 12, description: 'A silver calm: the body slips every blow by itself, and answers each with a counter.' },
};

/** The spells on the bar (Frost Lance and Stillmind are set aside for now). */
export const SPELL_ORDER: SpellId[] = ['fire', 'sever', 'shear', 'eclipse', 'explosion', 'singularity', 'tornado', 'thunder', 'ascend'];

/** When each spell is next ready (game time). */
export type Cooldowns = Partial<Record<SpellId, number>>;

export const ready = (cd: Cooldowns, id: SpellId, now: number) => now >= (cd[id] ?? -Infinity);
export const startCooldown = (cd: Cooldowns, id: SpellId, now: number): Cooldowns => ({ ...cd, [id]: now + SPELLS[id].cooldown });
/** Share of the cooldown still to wait, 1 just after casting, 0 when ready. */
export const cooldownShare = (cd: Cooldowns, id: SpellId, now: number) => Math.max(0, Math.min(1, ((cd[id] ?? 0) - now) / SPELLS[id].cooldown));

export const chargeOf = (held: number, max: number) => Math.max(0, Math.min(1, held / max));

/** Where an aimed spell drops: the spot aimed at, kept at least `min` and at most `max` metres away. */
export function dropPoint(me: { x: number; z: number }, at: { x: number; z: number }, min: number, max: number) {
  const dx = at.x - me.x;
  const dz = at.z - me.z;
  const l = Math.hypot(dx, dz);
  if (l < 1e-6) return { x: me.x, z: me.z + min };
  const k = Math.min(max, Math.max(min, l)) / l;
  return { x: me.x + dx * k, z: me.z + dz * k };
}

/** Firestorm radius (m) for a charge 0..1. */
export const fireRadius = (charge: number) => 4 + 7 * charge;

/** Share of full blast damage at `dist` from the centre of a blast of `radius`. */
export function blastFalloff(dist: number, radius: number) {
  if (dist > radius) return 0;
  const k = dist / radius;
  return 1 - 0.7 * k * k;
}

const G = 9.8;

/** Launch velocity that carries a throw from `from` to `to` in `secs` under gravity. */
export function lobVelocity(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, secs: number) {
  return {
    x: (to.x - from.x) / secs,
    y: (to.y - from.y + 0.5 * G * secs * secs) / secs,
    z: (to.z - from.z) / secs,
  };
}

/** Is `p` inside the band `len` long and `half` wide either side, running from `from` along unit `dir`? */
export function inLine(from: { x: number; z: number }, dir: { x: number; z: number }, len: number, half: number, p: { x: number; z: number }) {
  const dx = p.x - from.x;
  const dz = p.z - from.z;
  const along = dx * dir.x + dz * dir.z;
  if (along < 0 || along > len) return false;
  return Math.abs(dx * dir.z - dz * dir.x) <= half;
}

export const severDamage = (maxHp: number) => 24 + maxHp * 0.14;

/** Sever always flies with exactly this many cuts. */
export const SEVER_CUTS = 10;
/** Cuts gathered so far for a charge 0..1: they come one at a time, all ten at a full charge. */
export const severCuts = (charge: number) => Math.min(SEVER_CUTS, Math.floor(charge * SEVER_CUTS + 1e-9));

/** `frozen`: foe id to the game time its ice melts. */
export const shatterBonus = (frozen: Map<number, number>, id: number, now: number) => ((frozen.get(id) ?? -1) > now ? 40 : 0);

/** Forms in force: form to the game time it ends. */
export type Forms = Partial<Record<'ascend' | 'stillmind', number>>;

export function formMods(forms: Forms, now: number) {
  const up = (forms.ascend ?? -1) > now;
  return { damage: up ? 1.6 : 1, speed: up ? 1.3 : 1, dodge: (forms.stillmind ?? -1) > now };
}
