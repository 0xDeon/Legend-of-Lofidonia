/**
 * Spells and forms: what each one is, its key and cooldown, and the small sums the casting uses.
 * Everything here is plain data and maths, so it can be tested without a scene.
 */

export type SpellId = 'bomb' | 'lance' | 'sever' | 'shear' | 'eclipse' | 'ascend' | 'stillmind';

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
  /** Forms: how long they last. */
  lasts?: number;
  description: string;
};

export const SPELLS: Record<SpellId, SpellDef> = {
  bomb: { name: 'Bomb Toss', key: 'KeyZ', label: 'Z', colour: '#ff7a1c', cooldown: 5, hold: 1, description: 'Hold to throw farther. A sputtering bomb that blows foes off their feet.' },
  lance: { name: 'Frost Lance', key: 'KeyX', label: 'X', colour: '#9fe6ff', cooldown: 3.5, description: 'A spear of ice that freezes the first foe it hits. Strike a frozen foe to shatter it.' },
  sever: { name: 'Sever', key: 'KeyG', label: 'G', colour: '#ff3b4a', cooldown: 3, description: 'One cut, too fast to see. The tougher the foe, the deeper it goes.' },
  shear: { name: 'Shear Storm', key: 'KeyY', label: 'Y', colour: '#ff6d7a', cooldown: 8, description: 'A storm of flying cuts down a long line, slicing everything in it.' },
  eclipse: { name: 'Eclipse', key: 'KeyU', label: 'U', colour: '#b46bff', cooldown: 16, hold: 1.6, description: 'Hold: a crimson star and a blue one are pulled together. Let go and the violet orb they make erases a line through the world.' },
  ascend: { name: 'Ascend', key: 'KeyK', label: 'K', colour: '#ffd25a', cooldown: 40, lasts: 15, description: 'Power up in a blaze of gold: hit harder and move faster for a while.' },
  stillmind: { name: 'Stillmind', key: 'KeyL', label: 'L', colour: '#dfe9ff', cooldown: 45, lasts: 12, description: 'A silver calm: the body slips every blow by itself, and answers each with a counter.' },
};

export const SPELL_ORDER: SpellId[] = ['bomb', 'lance', 'sever', 'shear', 'eclipse', 'ascend', 'stillmind'];

/** When each spell is next ready (game time). */
export type Cooldowns = Partial<Record<SpellId, number>>;

export const ready = (cd: Cooldowns, id: SpellId, now: number) => now >= (cd[id] ?? -Infinity);
export const startCooldown = (cd: Cooldowns, id: SpellId, now: number): Cooldowns => ({ ...cd, [id]: now + SPELLS[id].cooldown });
/** Share of the cooldown still to wait, 1 just after casting, 0 when ready. */
export const cooldownShare = (cd: Cooldowns, id: SpellId, now: number) => Math.max(0, Math.min(1, ((cd[id] ?? 0) - now) / SPELLS[id].cooldown));

export const chargeOf = (held: number, max: number) => Math.max(0, Math.min(1, held / max));

export const bombRange = (charge: number) => 8 + 20 * charge;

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

/** `frozen`: foe id to the game time its ice melts. */
export const shatterBonus = (frozen: Map<number, number>, id: number, now: number) => ((frozen.get(id) ?? -1) > now ? 40 : 0);

/** Forms in force: form to the game time it ends. */
export type Forms = Partial<Record<'ascend' | 'stillmind', number>>;

export function formMods(forms: Forms, now: number) {
  const up = (forms.ascend ?? -1) > now;
  return { damage: up ? 1.6 : 1, speed: up ? 1.3 : 1, dodge: (forms.stillmind ?? -1) > now };
}
