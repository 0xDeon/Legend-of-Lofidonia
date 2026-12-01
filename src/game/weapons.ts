export const WEAPONS = ['fists', 'sword', 'great', 'axe', 'bow'] as const;
export type Weapon = (typeof WEAPONS)[number];

export type WeaponPart = { model: string; hand: 'l' | 'r'; length: number; headUp?: boolean };

/** Each weapon: display label, animation stance prefix (clips `<stance>_Idle/_Run/_AttackN`), held models. */
export const WEAPON_INFO: Record<Weapon, { label: string; stance: string; attacks: string[]; parts: WeaponPart[] }> = {
  fists: { label: 'Fists', stance: 'Fight', attacks: ['Fight_Jab', 'Fight_Hook', 'Fight_Kick'], parts: [] },
  sword: {
    label: 'Sword & Shield',
    stance: 'Sword',
    attacks: ['Sword_Attack1', 'Sword_Attack2', 'Sword_Attack3'],
    parts: [{ model: 'katana', hand: 'r', length: 1.05 }, { model: 'shield', hand: 'l', length: 0.95 }],
  },
  great: {
    label: 'War Hammer',
    stance: 'Great',
    attacks: ['Great_Attack1', 'Great_Attack2', 'Great_Attack3'],
    parts: [{ model: 'warhammer', hand: 'r', length: 1.3, headUp: true }],
  },
  axe: {
    label: 'Axe',
    stance: 'Axe',
    attacks: ['Axe_Attack1', 'Axe_Attack2', 'Axe_Attack3'],
    parts: [{ model: 'axe', hand: 'r', length: 0.95, headUp: true }],
  },
  // the bow is drawn and posed by game/bow.ts; up close it falls back to fists
  bow: { label: 'Bow', stance: 'Fight', attacks: ['Fight_Jab', 'Fight_Hook', 'Fight_Kick'], parts: [] },
};

export function nextWeapon(w: Weapon): Weapon {
  return WEAPONS[(WEAPONS.indexOf(w) + 1) % WEAPONS.length];
}

/** Next combo step: continues if pressed within `window` seconds of the last hit, else restarts. */
export function comboNext(c: { step: number; lastAt: number }, now: number, n: number, window = 1.2) {
  const step = now - c.lastAt <= window ? (c.step + 1) % n : 0;
  return { step, lastAt: now };
}
