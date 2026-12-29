import type * as THREE from 'three/webgpu';
import type { Relay } from '../net/protocol';
import { newEnemy, type Enemy, type EnemyKind } from './combat';

/** Another player in a duel, as last reported. */
export type Rival = {
  user: string;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  /** Blows can land: not mid-roll, still loading or just back up. */
  open: boolean;
};

type XZ = { x: number; z: number };
type Test = (e: Enemy) => boolean;

/** Whatever this player's weapons and spells can land on: the enemies, or in a duel the other players. */
export type Foes = {
  readonly slots: readonly { enemy: Enemy }[];
  heightOf(kind: EnemyKind): number;
  find(id: number): Enemy | null;
  nearest(x: number, z: number, max: number): Enemy | null;
  hit(test: Test, damage: number, knock: number, from: XZ, camera: THREE.Camera): number;
  stagger(target: { id: number }, seconds: number): void;
  launch(test: Test, vy: number): void;
  pull(x: number, z: number, r: number, speed: number, swirl: number, dt: number): void;
};

const RIVAL_HP = 100;
const RIVAL_HEIGHT = 1.8;
/** Seconds between the drags a pulling spell sends. */
const SHOVE_EVERY = 0.1;

/** Spells are built to clear camps; against a player's 100 health they are cut down so none kills in one blow. */
export const spellDamage = (raw: number) => Math.min(40, raw * 0.2);

/** The most spell damage one player can be dealt at once, and how much more each second after. */
const SPELL_BURST = 60;
const SPELL_REFILL = 10;

/**
 * The other players of a duel, in the shape the weapons and spells already strike. Each player's own game
 * decides what its blows hit and tells the one struck, whose game takes the damage (and may guard or roll).
 */
export function createRivals(
  players: () => Rival[],
  on: { send(m: Relay): void; landed(r: Rival, dmg: number, from: XZ, camera: THREE.Camera): void },
) {
  const known = new Map<string, Enemy>();
  const drag = new Map<string, XZ>();
  /** Spell damage each player has lately been dealt, draining away over time. */
  const dealt = new Map<string, number>();
  let next = 1;
  let since = 0;

  /** Rivals with their bodies, whose ids last as long as they stay. */
  function all() {
    const now = players();
    for (const user of known.keys()) if (!now.some((r) => r.user === user)) known.delete(user);
    return now.map((rival) => {
      let enemy = known.get(rival.user);
      if (!enemy) known.set(rival.user, (enemy = { ...newEnemy('ghoul', rival.x, rival.z, next++), max: RIVAL_HP }));
      Object.assign(enemy, { x: rival.x, z: rival.z, yaw: rival.yaw, hp: rival.hp, dead: rival.hp <= 0 });
      return { rival, enemy };
    });
  }
  const open = () => all().filter((o) => !o.enemy.dead && o.rival.open);

  function strike(test: Test, full: number, knock: number, from: XZ, camera: THREE.Camera, heavy: boolean) {
    const struck = open().filter((o) => test(o.enemy));
    for (const { rival } of struck) {
      let dmg = full;
      if (heavy) {
        const so = dealt.get(rival.user) ?? 0;
        dmg = Math.min(full, SPELL_BURST - so);
        if (dmg <= 0) continue;
        dealt.set(rival.user, so + dmg);
      }
      on.send({ k: 'hurt', user: rival.user, dmg, fx: from.x, fz: from.z, knock, heavy });
      on.landed(rival, dmg, from, camera);
    }
    return struck.length;
  }

  const base = {
    get slots() {
      return all();
    },
    heightOf: () => RIVAL_HEIGHT,
    find: (id: number) => all().find((o) => o.enemy.id === id && !o.enemy.dead)?.enemy ?? null,
    nearest(x: number, z: number, max: number) {
      let best: Enemy | null = null;
      let bd = max;
      for (const { enemy } of all()) {
        const d = Math.hypot(enemy.x - x, enemy.z - z);
        if (!enemy.dead && d < bd) {
          bd = d;
          best = enemy;
        }
      }
      return best;
    },
    // a spell that lands many times over would leave a player unable to move
    stagger() {},
    launch(test: Test, vy: number) {
      for (const { rival, enemy } of open()) if (test(enemy)) on.send({ k: 'hurt', user: rival.user, dmg: 0, fx: rival.x, fz: rival.z, up: vy, heavy: true });
    },
    pull(x: number, z: number, r: number, speed: number, swirl: number, dt: number) {
      for (const { rival, enemy } of open()) {
        const dx = x - enemy.x;
        const dz = z - enemy.z;
        const d = Math.hypot(dx, dz);
        if (d > r || d < 0.6) continue;
        const k = 1 - d / r;
        const step = Math.min(d - 0.6, speed * (0.4 + k) * dt);
        const sum = drag.get(rival.user) ?? { x: 0, z: 0 };
        sum.x += (dx / d) * step + (-dz / d) * swirl * k * dt;
        sum.z += (dz / d) * step + (dx / d) * swirl * k * dt;
        drag.set(rival.user, sum);
      }
    },
  };
  const weapons: Foes = { ...base, get slots() { return all(); }, hit: (test, dmg, knock, from, camera) => strike(test, dmg, knock, from, camera, false) };
  const spells: Foes = { ...base, get slots() { return all(); }, hit: (test, dmg, knock, from, camera) => strike(test, spellDamage(dmg), knock, from, camera, true) };

  return Object.assign(weapons, {
    /** The same players as spells strike them: scaled down, and through a guard. */
    spells,
    /** Once a frame: send the drags gathered since the last time. */
    flush(dt: number) {
      for (const [user, so] of dealt) dealt.set(user, Math.max(0, so - SPELL_REFILL * dt));
      since += dt;
      if (since < SHOVE_EVERY) return;
      since = 0;
      for (const [user, by] of drag) on.send({ k: 'shove', user, x: by.x, z: by.z });
      drag.clear();
    },
  });
}

/** What another player's replayed spells see: everyone they could strike, with every blow left to their own game. */
export function onlookers(players: () => Rival[]): Foes {
  const seen = createRivals(players, { send() {}, landed() {} });
  return seen;
}

type Vec = { x: number; y: number; z: number };
/** How far along a look (from `eye`, unit `dir`) the first player's body stands, or `max` if none is in the way sooner. */
export function rayToRival(eye: Vec, dir: Vec, max: number, players: Rival[], ground: (x: number, z: number) => number) {
  const flat = dir.x * dir.x + dir.z * dir.z || 1e-9;
  let best = max;
  for (const p of players) {
    const d = ((p.x - eye.x) * dir.x + (p.z - eye.z) * dir.z) / flat;
    if (p.hp <= 0 || d <= 0 || d >= best) continue;
    if (Math.hypot(eye.x + dir.x * d - p.x, eye.z + dir.z * d - p.z) > 0.6) continue;
    const up = eye.y + dir.y * d - ground(p.x, p.z);
    if (up > -0.1 && up < RIVAL_HEIGHT + 0.3) best = d;
  }
  return best;
}
