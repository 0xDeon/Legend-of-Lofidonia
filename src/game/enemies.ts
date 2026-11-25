import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import type { Species } from '../data/types';
import { rng } from '../world/noise';
import { HUB_RADIUS, WATER_LEVEL, heightAt, slopeAt } from '../world/terrain';
import { ENEMY_TYPES, applyDamage, newEnemy, stepEnemy, type Enemy, type EnemyKind } from './combat';

const SPECIES: Record<EnemyKind, Species> = {
  ghoul: {
    id: 'enemy-ghoul', name: ENEMY_TYPES.ghoul.name, lore: '', theme: '#7d5aa0', height: 2.0, model: 'chars/goblin',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    clips: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run' },
    skins: [{ id: 'hexed', name: 'Hexed', tint: '#9b78c8', swatch: ['#9b78c8', '#3a2850'] }],
  },
  brute: {
    id: 'enemy-brute', name: ENEMY_TYPES.brute.name, lore: '', theme: '#b86a3a', height: 2.8, model: 'placeholder',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    skins: [{ id: 'rust', name: 'Rust', tint: '#c98a5a', swatch: ['#c98a5a', '#5a3a2a'] }],
  },
};
const ATTACK: Record<EnemyKind, string> = { ghoul: 'Mutant_Swipe', brute: 'Punch' };
const HIT: Record<EnemyKind, string> = { ghoul: 'Fight_Hit', brute: 'No' };
const DEATH: Record<EnemyKind, string> = { ghoul: 'Sword_Death', brute: 'Death' };
const RESPAWN = 35;

type Slot = { enemy: Enemy; char: Character | null; bar: HTMLDivElement; diedAt: number; wasState: string };

/** Camps of enemies scattered over land, away from the village. */
function campSpots(n: number): { x: number; z: number }[] {
  const r = rng(91);
  const out: { x: number; z: number }[] = [];
  let tries = 0;
  while (out.length < n && tries++ < 2000) {
    const a = r() * Math.PI * 2;
    const d = 55 + r() * 120;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    if (heightAt(x, z) < WATER_LEVEL + 1.5 || slopeAt(x, z) > 0.45 || Math.hypot(x, z) < HUB_RADIUS + 25) continue;
    if (out.some((p) => Math.hypot(p.x - x, p.z - z) < 40)) continue;
    out.push({ x, z });
  }
  return out;
}

type EnemySfx = { hit(kind: EnemyKind, at: THREE.Vector3, died: boolean): void; windup(kind: EnemyKind, at: THREE.Vector3): void };

export function createEnemies(scene: THREE.Scene, ui: HTMLElement, sfx?: EnemySfx) {
  const slots: Slot[] = [];
  let id = 0;
  const r = rng(7);
  for (const [i, c] of campSpots(7).entries()) {
    const kinds: EnemyKind[] = i % 3 === 2 ? ['brute', 'ghoul'] : ['ghoul', 'ghoul', 'ghoul'];
    for (const kind of kinds) {
      const x = c.x + (r() - 0.5) * 10;
      const z = c.z + (r() - 0.5) * 10;
      const bar = document.createElement('div');
      bar.className = 'enemy-bar';
      bar.innerHTML = `<span>${ENEMY_TYPES[kind].name}</span><i><b></b></i>`;
      bar.hidden = true;
      ui.appendChild(bar);
      const slot: Slot = { enemy: newEnemy(kind, x, z, ++id), char: null, bar, diedAt: -1, wasState: 'idle' };
      slots.push(slot);
    }
  }
  let alive = true;
  // Load lazily: one instance per enemy, created when first within view distance.
  const loading = new Set<number>();
  async function ensure(s: Slot) {
    if (s.char || loading.has(s.enemy.id)) return;
    loading.add(s.enemy.id);
    const sp = SPECIES[s.enemy.kind];
    const c = await createCharacter(sp, sp.skins[0]).catch(() => null);
    if (!alive || !c) return c?.dispose();
    s.char = c;
    scene.add(c.root);
  }

  const tmp = new THREE.Vector3();
  function popNumber(at: THREE.Vector3, camera: THREE.Camera, text: string, cls: string) {
    tmp.copy(at).project(camera);
    if (tmp.z > 1) return;
    const el = document.createElement('div');
    el.className = `dmg-num ${cls}`;
    el.textContent = text;
    el.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`;
    el.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`;
    ui.appendChild(el);
    setTimeout(() => el.remove(), 900);
  }

  return {
    slots,
    /** Knock an attacker off balance (a blocked strike). */
    stagger(target: { id: number }, seconds: number) {
      const s = slots.find((x) => x.enemy.id === target.id);
      if (s && !s.enemy.dead) s.enemy = { ...s.enemy, stagger: Math.max(s.enemy.stagger, seconds), state: 'recover', stateAt: performance.now() / 1000 };
    },
    /** Closest live enemy within `max` metres, for soft lock-on. */
    nearest(x: number, z: number, max: number) {
      let best: Enemy | null = null;
      let bd = max;
      for (const s of slots) {
        const d = Math.hypot(s.enemy.x - x, s.enemy.z - z);
        if (!s.enemy.dead && d < bd) {
          bd = d;
          best = s.enemy;
        }
      }
      return best;
    },
    /** Player swing lands: damage every live enemy the hit test accepts. Returns how many were hit. */
    hit(test: (e: Enemy) => boolean, damage: number, knock: number, from: { x: number; z: number }, camera: THREE.Camera) {
      let n = 0;
      for (const s of slots) {
        if (s.enemy.dead || !test(s.enemy)) continue;
        const crit = Math.random() < 0.15;
        const dmg = Math.round(damage * (crit ? 1.8 : 1) * (0.9 + Math.random() * 0.2));
        const res = applyDamage(s.enemy, dmg);
        const dx = s.enemy.x - from.x;
        const dz = s.enemy.z - from.z;
        const d = Math.hypot(dx, dz) || 1;
        s.enemy = { ...res, x: s.enemy.x + (dx / d) * knock * 0.4, z: s.enemy.z + (dz / d) * knock * 0.4, stagger: 0.45, state: 'chase' };
        n++;
        sfx?.hit(s.enemy.kind, new THREE.Vector3(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + 1, s.enemy.z), res.died);
        if (s.char) {
          s.char.flash();
          if (res.died) {
            s.diedAt = performance.now() / 1000;
            s.char.oneShot(DEATH[s.enemy.kind], 1);
          } else s.char.oneShot(HIT[s.enemy.kind], 1.4);
          popNumber(tmp.set(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + SPECIES[s.enemy.kind].height, s.enemy.z), camera, `${dmg}`, crit ? 'crit' : '');
        }
      }
      return n;
    },
    /** Advance AI. `onStrike(damage, from)` fires when an enemy's blow lands on the player. */
    update(dt: number, now: number, player: THREE.Vector3, camera: THREE.Camera, onStrike: (dmg: number, from: Enemy) => void) {
      for (const s of slots) {
        const near = Math.hypot(s.enemy.x - player.x, s.enemy.z - player.z);
        if (near < 70) void ensure(s);
        if (s.enemy.dead && s.diedAt > 0 && performance.now() / 1000 - s.diedAt > RESPAWN) {
          s.enemy = newEnemy(s.enemy.kind, s.enemy.homeX, s.enemy.homeZ, s.enemy.id);
          s.diedAt = -1;
          s.char?.setStance(null);
        }
        const r = stepEnemy(s.enemy, player, dt, now);
        s.enemy = r.enemy;
        if (r.strike) onStrike(ENEMY_TYPES[s.enemy.kind].damage, s.enemy);
        const c = s.char;
        if (c) {
          const y = heightAt(s.enemy.x, s.enemy.z);
          c.root.position.set(s.enemy.x, y, s.enemy.z);
          c.root.rotation.y = s.enemy.yaw;
          c.root.visible = near < 90 && !(s.enemy.dead && s.diedAt > 0 && performance.now() / 1000 - s.diedAt > 4);
          if (!s.enemy.dead) {
            if (s.enemy.state === 'windup' && s.wasState !== 'windup') {
              c.oneShot(ATTACK[s.enemy.kind], 1.1);
              sfx?.windup(s.enemy.kind, c.root.position);
            }
            else if (!c.locked) {
              if (s.enemy.speed > 3) c.play('run', s.enemy.speed / 5);
              else if (s.enemy.speed > 0.2) c.play('walk', s.enemy.speed / 1.8);
              else c.play('idle');
            }
          }
          s.wasState = s.enemy.state;
          if (near < 70) c.update(dt);
        }
        // health bar
        const show = !!c && c.root.visible && !s.enemy.dead && (s.enemy.hp < s.enemy.max || s.enemy.state !== 'idle') && near < 35;
        s.bar.hidden = !show;
        if (show) {
          tmp.set(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + SPECIES[s.enemy.kind].height + 0.35, s.enemy.z).project(camera);
          if (tmp.z > 1) s.bar.hidden = true;
          s.bar.style.left = `${(tmp.x * 0.5 + 0.5) * innerWidth}px`;
          s.bar.style.top = `${(-tmp.y * 0.5 + 0.5) * innerHeight}px`;
          (s.bar.querySelector('b') as HTMLElement).style.width = `${(100 * s.enemy.hp) / s.enemy.max}%`;
        }
      }
    },
    dispose() {
      alive = false;
      for (const s of slots) {
        s.char?.dispose();
        s.bar.remove();
      }
    },
  };
}
