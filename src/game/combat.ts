import { lerpAngle } from './movement';
import type { Weapon } from './weapons';

export type Health = { hp: number; max: number; dead: boolean };

export function applyDamage<T extends Health>(h: T, amount: number): T & { died: boolean } {
  if (h.dead) return { ...h, died: false };
  const hp = Math.max(0, h.hp - amount);
  return { ...h, hp, dead: hp === 0, died: hp === 0 };
}

/** Is `target` inside a cone in front of `from` (facing yaw: +z at 0)? */
export function inArc(from: { x: number; z: number; yaw: number }, target: { x: number; z: number }, range: number, arcDeg: number) {
  const dx = target.x - from.x;
  const dz = target.z - from.z;
  const d = Math.hypot(dx, dz);
  if (d > range) return false;
  if (d < 0.3) return true;
  const fx = Math.sin(from.yaw);
  const fz = Math.cos(from.yaw);
  return (dx * fx + dz * fz) / d >= Math.cos(((arcDeg / 2) * Math.PI) / 180);
}

/** Damage, reach and hit timing (seconds into the swing) per weapon. */
export function weaponHit(w: Weapon) {
  return {
    fists: { damage: 9, range: 2.2, arc: 110, delay: 0.28, knock: 1.5 },
    sword: { damage: 16, range: 2.9, arc: 130, delay: 0.38, knock: 2.5 },
    axe: { damage: 20, range: 2.8, arc: 140, delay: 0.42, knock: 3 },
    great: { damage: 28, range: 3.4, arc: 160, delay: 0.55, knock: 4.5 },
    // up close the bow is used bare-handed
    bow: { damage: 9, range: 2.2, arc: 110, delay: 0.28, knock: 1.5 },
  }[w];
}

export const ENEMY_TYPES = {
  ghoul: { name: 'Hexed Goblin', hp: 45, damage: 9, speed: 3.3, reach: 1.9, windup: 0.55, cooldown: 1.4, aggro: 20 },
  brute: { name: 'Rust Golem', hp: 110, damage: 18, speed: 2.2, reach: 2.4, windup: 0.85, cooldown: 2.2, aggro: 16 },
  // story bosses
  vexra: { name: 'Vexra', hp: 320, damage: 15, speed: 3.6, reach: 2.2, windup: 0.6, cooldown: 1.3, aggro: 30 },
  malvoryn: { name: 'Malvoryn, Demon Lord', hp: 650, damage: 24, speed: 3, reach: 2.9, windup: 0.8, cooldown: 1.6, aggro: 40 },
} as const;
export type EnemyKind = keyof typeof ENEMY_TYPES;

export type EnemyState = 'idle' | 'chase' | 'windup' | 'recover';
export type Enemy = Health & {
  id: number;
  kind: EnemyKind;
  x: number;
  z: number;
  yaw: number;
  homeX: number;
  homeZ: number;
  state: EnemyState;
  stateAt: number;
  speed: number;
  stagger: number;
  /** Attacks started so far. */
  swings: number;
  /** The current (or last) swing can't be blocked: only dodged. */
  heavy: boolean;
};

/** Heavy swings wind up this much longer, so the warning can be read. */
export const HEAVY_WINDUP = 1.4;

export function newEnemy(kind: EnemyKind, x: number, z: number, id: number): Enemy {
  const t = ENEMY_TYPES[kind];
  return { id, kind, x, z, yaw: 0, homeX: x, homeZ: z, hp: t.hp, max: t.hp, dead: false, state: 'idle', stateAt: 0, speed: 0, stagger: 0, swings: 0, heavy: false };
}

/** Advance one enemy. `strike` is true on the frame its attack lands (if the player is still in reach). */
export function stepEnemy(e: Enemy, player: { x: number; z: number }, dt: number, now: number): { enemy: Enemy; strike: boolean } {
  if (e.dead) return { enemy: { ...e, speed: 0 }, strike: false };
  const t = ENEMY_TYPES[e.kind];
  const dx = player.x - e.x;
  const dz = player.z - e.z;
  const dist = Math.hypot(dx, dz);
  const toPlayer = Math.atan2(dx, dz);
  let { state, stateAt, x, z, yaw, swings, heavy } = e;
  let speed = 0;
  let strike = false;
  const stagger = Math.max(0, e.stagger - dt);

  if (stagger > 0) return { enemy: { ...e, stagger, speed: 0 }, strike: false };

  switch (state) {
    case 'idle': {
      if (dist < t.aggro) {
        state = 'chase';
        stateAt = now;
      } else {
        const hx = e.homeX - x;
        const hz = e.homeZ - z;
        const hd = Math.hypot(hx, hz);
        if (hd > 0.5) {
          speed = t.speed * 0.4;
          yaw = lerpAngle(yaw, Math.atan2(hx, hz), Math.min(1, dt * 4));
          x += (hx / hd) * speed * dt;
          z += (hz / hd) * speed * dt;
        }
      }
      break;
    }
    case 'chase': {
      yaw = lerpAngle(yaw, toPlayer, Math.min(1, dt * 8));
      if (dist > t.aggro * 1.8) {
        state = 'idle';
        stateAt = now;
      } else if (dist <= t.reach) {
        state = 'windup';
        stateAt = now;
        heavy = e.kind !== 'ghoul' && swings % 3 === 2;
        swings++;
      } else {
        speed = t.speed;
        x += (dx / dist) * speed * dt;
        z += (dz / dist) * speed * dt;
      }
      break;
    }
    case 'windup': {
      yaw = lerpAngle(yaw, toPlayer, Math.min(1, dt * 3));
      if (now - stateAt >= t.windup * (heavy ? HEAVY_WINDUP : 1)) {
        strike = inArc({ x, z, yaw }, player, t.reach + 0.6, 120);
        state = 'recover';
        stateAt = now;
      }
      break;
    }
    case 'recover': {
      if (now - stateAt >= t.cooldown) {
        state = 'chase';
        stateAt = now;
      }
      break;
    }
  }
  return { enemy: { ...e, x, z, yaw, state, stateAt, speed, stagger, swings, heavy }, strike };
}

/** A body thrown into the air: height above the ground and upward speed, back at rest once it lands. */
export function stepAir(a: { y: number; vy: number }, dt: number) {
  const vy = a.vy - 14 * dt;
  const y = a.y + vy * dt;
  return y <= 0 ? { y: 0, vy: 0 } : { y, vy };
}
