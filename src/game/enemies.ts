import * as THREE from 'three/webgpu';
import { createCharacter, type Character } from '../characters/character';
import type { Species } from '../data/types';
import { rng } from '../world/noise';
import { HUB_RADIUS, WATER_LEVEL, heightAt, slopeAt } from '../world/terrain';
import { inGarden } from '../world/valleyMap';
import { VALLEY_SPAWN } from '../realism/valley';
import { ENEMY_TYPES, HEAVY_WINDUP, applyDamage, newEnemy, stepAir, stepEnemy, type Enemy, type EnemyKind } from './combat';
import type { FoeSnap } from '../net/protocol';

export type { FoeSnap };
/** Another player the enemies can chase and strike (online). */
export type Target = { user: string; x: number; z: number };

const SPECIES: Record<EnemyKind, Species> = {
  ghoul: {
    id: 'enemy-ghoul', name: ENEMY_TYPES.ghoul.name, lore: '', theme: '#7d5aa0', height: 1.45, model: 'chars/goblin',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    clips: { idle: 'Fight_Idle', walk: 'Walk_Loop', run: 'Jog_Fwd_Loop' },
    skins: [{ id: 'hexed', name: 'Hexed', tint: '#9b78c8', swatch: ['#9b78c8', '#3a2850'] }],
  },
  brute: {
    id: 'enemy-brute', name: ENEMY_TYPES.brute.name, lore: '', theme: '#b86a3a', height: 2.8, model: 'placeholder',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    skins: [{ id: 'rust', name: 'Rust', tint: '#c98a5a', swatch: ['#c98a5a', '#5a3a2a'] }],
  },
  // bosses: the cast built from scratch; the demon lord moves like the mutant set, heavy and wide
  vexra: {
    id: 'enemy-vexra', name: ENEMY_TYPES.vexra.name, lore: '', theme: '#c86bff', height: 1.85, model: 'chars/vexra',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    clips: { idle: 'Fight_Idle', walk: 'Walk_Loop', run: 'Jog_Fwd_Loop' },
    skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: ['#5b4a7a', '#2b2236'] }],
  },
  malvoryn: {
    id: 'enemy-malvoryn', name: ENEMY_TYPES.malvoryn.name, lore: '', theme: '#ff5a2a', height: 2.7, model: 'chars/malvoryn',
    stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
    clips: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run' },
    skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: ['#6e1c26', '#1d1a24'] }],
  },
};
const ATTACK: Record<EnemyKind, string> = { ghoul: 'Mutant_Swipe', brute: 'Punch', vexra: 'Sword_Slash2', malvoryn: 'Mutant_Swipe' };
const HIT: Record<EnemyKind, string> = { ghoul: 'Fight_Hit', brute: 'No', vexra: 'Fight_Hit', malvoryn: 'Fight_Hit' };
/** Death clips to pick from, and the bosses' longer one (a stagger with a last reach, then the fall). */
const DEATH: Record<EnemyKind, string[]> = { ghoul: ['Death01', 'Sword_Death'], brute: ['Death'], vexra: ['Sword_Death'], malvoryn: ['Sword_Death'] };
const BOSS: Record<EnemyKind, boolean> = { ghoul: false, brute: false, vexra: true, malvoryn: true };
/** Seconds a body lies before it is cleared away, the first moment nobody is looking at it. */
const CORPSE = 12;
const RESPAWN = 35;

type Slot = {
  enemy: Enemy;
  char: Character | null;
  bar: HTMLDivElement;
  diedAt: number;
  wasState: string;
  story?: boolean;
  glint?: THREE.Sprite;
  glintAt: number;
  /** Where the body is drawn behind where a blow put it, closing over a moment (a knock-back slides, not jumps). */
  knock: THREE.Vector3;
  /** Thrown into the air by a blast: height above the ground and upward speed. */
  air: { y: number; vy: number };
  /** The body has been cleared away. */
  cleared?: boolean;
};

/** Play a death: the push away from `from` (or straight back from its facing), its weight from the blow's knock-back. */
function fall(s: Slot, from: { x: number; z: number } | null, knock: number) {
  const c = s.char;
  if (!c) return;
  const kind = s.enemy.kind;
  const push = from ? new THREE.Vector3(s.enemy.x - from.x, 0, s.enemy.z - from.z) : new THREE.Vector3(-Math.sin(s.enemy.yaw), 0, -Math.cos(s.enemy.yaw));
  const names = DEATH[kind].filter((n) => c.has(n));
  const name = names[Math.floor(Math.random() * names.length)] ?? 'Death01';
  // the ground it falls on: its slope at the body
  const e = 0.6;
  const slope = new THREE.Vector3(heightAt(s.enemy.x - e, s.enemy.z) - heightAt(s.enemy.x + e, s.enemy.z), 2 * e, heightAt(s.enemy.x, s.enemy.z - e) - heightAt(s.enemy.x, s.enemy.z + e)).normalize();
  const boss = BOSS[kind];
  const force = Math.min(1.6, knock / 3.2);
  // a light blow drops it after a short stagger; a heavy one cuts the stagger short
  c.die(name, { push, force, boss, slope }, boss ? 1 : 1.1, boss ? 0.35 : 0.1 + 0.3 * Math.min(1, force));
}

/** A number floating up from where a blow landed. */
export function popNumber(ui: HTMLElement, at: THREE.Vector3, camera: THREE.Camera, text: string, cls: string) {
  const p = at.clone().project(camera);
  if (p.z > 1) return;
  const el = document.createElement('div');
  el.className = `dmg-num ${cls}`;
  el.textContent = text;
  el.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
  el.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
  ui.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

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
    if (inGarden(x, z, 12) || Math.hypot(x - VALLEY_SPAWN.x, z - VALLEY_SPAWN.z) < 45) continue;
    out.push({ x, z });
  }
  return out;
}

type EnemySfx = {
  hit(kind: EnemyKind, at: THREE.Vector3, died: boolean): void;
  windup(kind: EnemyKind, at: THREE.Vector3, heavy: boolean): void;
  /** Where a blow lands on the body (facing the attacker), and the ground under it. */
  impact?(at: THREE.Vector3, ground: THREE.Vector3, damage: number): void;
};

/** Wind-up warning: a blue glint can be blocked, a red one can only be dodged. */
const GLINT = { block: new THREE.Color(0x6cc4ff), heavy: new THREE.Color(0xff2a1a) };
let glintTex: THREE.Texture | null = null;
function glintTexture() {
  if (glintTex) return glintTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const glow = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, 'rgba(255,255,255,1)');
  glow.addColorStop(0.12, 'rgba(255,255,255,0.35)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, 128, 128);
  // four-point star
  g.fillStyle = '#fff';
  for (const [w, h] of [[3, 63], [63, 3]]) {
    g.beginPath();
    g.moveTo(64 - w, 64);
    g.lineTo(64, 64 - h);
    g.lineTo(64 + w, 64);
    g.lineTo(64, 64 + h);
    g.closePath();
    g.fill();
  }
  glintTex = new THREE.CanvasTexture(c);
  glintTex.colorSpace = THREE.SRGBColorSpace;
  return glintTex;
}

/**
 * Enemy camps. Offline, or as an online session's host, this runs the AI. As another player in a session
 * (`follower`), the host's snapshots drive the enemies and this player's blows go to `onRemoteHit` for the
 * host to apply, so everyone fights the same enemies.
 */
export function createEnemies(
  scene: THREE.Scene,
  ui: HTMLElement,
  sfx?: EnemySfx,
  net?: { follower: boolean; onRemoteHit(id: number, damage: number, knock: number, from: { x: number; z: number }): void; onKill(kind: EnemyKind): void },
  camps = true,
) {
  const slots: Slot[] = [];
  let id = 0;
  /** A new enemy (with its health bar). Story enemies never respawn; a follower takes the host's id. */
  function add(kind: EnemyKind, x: number, z: number, story = false, forcedId?: number): Slot {
    const bar = document.createElement('div');
    bar.className = 'enemy-bar';
    bar.innerHTML = `<span>${ENEMY_TYPES[kind].name}</span><i><b></b></i>`;
    bar.hidden = true;
    ui.appendChild(bar);
    const eid = forcedId ?? ++id;
    id = Math.max(id, eid);
    const slot: Slot = { enemy: newEnemy(kind, x, z, eid), char: null, bar, diedAt: -1, wasState: 'idle', story, glintAt: -1, knock: new THREE.Vector3(), air: { y: 0, vy: 0 } };
    slots.push(slot);
    return slot;
  }
  const r = rng(7);
  for (const [i, c] of campSpots(camps ? 7 : 0).entries()) {
    const kinds: EnemyKind[] = i % 3 === 2 ? ['brute', 'ghoul'] : ['ghoul', 'ghoul', 'ghoul'];
    for (const kind of kinds) add(kind, c.x + (r() - 0.5) * 10, c.z + (r() - 0.5) * 10);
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
  function impact(s: Slot, from: { x: number; z: number }, dmg: number) {
    if (!sfx?.impact) return;
    const dx = from.x - s.enemy.x;
    const dz = from.z - s.enemy.z;
    const d = Math.hypot(dx, dz) || 1;
    const g = heightAt(s.enemy.x, s.enemy.z);
    const r = 0.3 * (SPECIES[s.enemy.kind].height / 1.5);
    const at = new THREE.Vector3(s.enemy.x + (dx / d) * r, g + SPECIES[s.enemy.kind].height * 0.62, s.enemy.z + (dz / d) * r);
    sfx.impact(at, new THREE.Vector3(s.enemy.x, g, s.enemy.z), dmg);
  }
  const toCam = new THREE.Vector3();
  const view = new THREE.Frustum();
  const m4 = new THREE.Matrix4();
  /** Flash the wind-up glint at the attacker's head: pops in, twists, fades; a heavy one lingers. */
  function glint(s: Slot, now: number, camera: THREE.Camera) {
    const life = s.enemy.heavy ? 0.6 : 0.4;
    const age = now - s.glintAt;
    const on = s.glintAt >= 0 && age < life && !s.enemy.dead && s.enemy.state === 'windup';
    if (!on) {
      if (s.glint) s.glint.visible = false;
      return;
    }
    if (!s.glint) {
      s.glint = new THREE.Sprite(new THREE.SpriteMaterial({ map: glintTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
      s.glint.renderOrder = 10;
      scene.add(s.glint);
    }
    const h = SPECIES[s.enemy.kind].height;
    const m = s.glint.material;
    m.color.copy(s.enemy.heavy ? GLINT.heavy : GLINT.block).multiplyScalar(2.5);
    m.rotation = age * 2.5;
    const k = Math.sin(Math.PI * Math.min(1, age / life));
    s.glint.scale.setScalar((0.35 + h * 0.18) * k * (s.enemy.heavy ? 1.3 : 1));
    tmp.set(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + h * 1.05, s.enemy.z);
    toCam.copy(camera.position).sub(tmp).normalize();
    s.glint.position.copy(tmp).addScaledVector(toCam, 0.45);
    s.glint.visible = true;
  }

  return {
    slots,
    /** Knock an attacker off balance (a blocked strike). */
    stagger(target: { id: number }, seconds: number) {
      const s = slots.find((x) => x.enemy.id === target.id);
      if (s && !s.enemy.dead) s.enemy = { ...s.enemy, stagger: Math.max(s.enemy.stagger, seconds), state: 'recover', stateAt: performance.now() / 1000 };
    },
    /** Throw every enemy the test accepts (alive or just killed) up into the air at `vy` m/s. */
    launch(test: (e: Enemy) => boolean, vy: number) {
      for (const s of slots) if (test(s.enemy)) s.air = { y: Math.max(0.01, s.air.y), vy: Math.max(s.air.vy, vy) };
    },
    /** Drag every live enemy within `r` of (x, z) toward it at up to `speed` m/s, swirling by `swirl` m/s. */
    pull(x: number, z: number, r: number, speed: number, swirl: number, dt: number) {
      for (const s of slots) {
        if (s.enemy.dead) continue;
        const dx = x - s.enemy.x;
        const dz = z - s.enemy.z;
        const d = Math.hypot(dx, dz);
        if (d > r || d < 0.6) continue;
        const k = 1 - d / r;
        const step = Math.min(d - 0.6, speed * (0.4 + k) * dt);
        s.enemy = { ...s.enemy, x: s.enemy.x + (dx / d) * step + (-dz / d) * swirl * k * dt, z: s.enemy.z + (dz / d) * step + (dx / d) * swirl * k * dt };
      }
    },
    /** How tall an enemy of this kind stands. */
    heightOf: (kind: EnemyKind) => SPECIES[kind].height,
    /** A live enemy by id (lock-on), or null. */
    find(id: number) {
      const s = slots.find((x) => x.enemy.id === id);
      return s && !s.enemy.dead ? s.enemy : null;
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
    hit(test: (e: Enemy) => boolean, damage: number, knock: number, from: { x: number; z: number }, camera: THREE.Camera, exact = false) {
      let n = 0;
      for (const s of slots) {
        if (s.enemy.dead || !test(s.enemy)) continue;
        // `exact`: another player already rolled this blow (and saw its number)
        const crit = !exact && Math.random() < 0.15;
        const dmg = exact ? Math.round(damage) : Math.round(damage * (crit ? 1.8 : 1) * (0.9 + Math.random() * 0.2));
        if (net?.follower) {
          // the host applies it; show the blow here at once
          net.onRemoteHit(s.enemy.id, dmg, knock, from);
          n++;
          s.char?.flash();
          impact(s, from, dmg);
          popNumber(ui, tmp.set(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + SPECIES[s.enemy.kind].height, s.enemy.z), camera, `${dmg}`, crit ? 'crit' : '');
          continue;
        }
        const res = applyDamage(s.enemy, dmg);
        const dx = s.enemy.x - from.x;
        const dz = s.enemy.z - from.z;
        const d = Math.hypot(dx, dz) || 1;
        // the death carries the body itself; a living one is shoved back
        const k = res.died ? 0 : knock * 0.4;
        s.knock.x -= (dx / d) * k;
        s.knock.z -= (dz / d) * k;
        s.enemy = { ...res, x: s.enemy.x + (dx / d) * k, z: s.enemy.z + (dz / d) * k, stagger: 0.45, state: 'chase' };
        n++;
        impact(s, from, dmg);
        sfx?.hit(s.enemy.kind, new THREE.Vector3(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + 1, s.enemy.z), res.died);
        if (res.died) net?.onKill(s.enemy.kind);
        if (s.char) {
          s.char.flash();
          if (res.died) {
            s.diedAt = performance.now() / 1000;
            fall(s, from, knock);
          } else s.char.oneShot(HIT[s.enemy.kind], 1.4);
          popNumber(ui, tmp.set(s.enemy.x, heightAt(s.enemy.x, s.enemy.z) + SPECIES[s.enemy.kind].height, s.enemy.z), camera, `${dmg}`, crit ? 'crit' : '');
        }
      }
      return n;
    },
    /** Every enemy's state, for the session host to send. */
    snapshot(): FoeSnap[] {
      const r = (v: number) => Math.round(v * 100) / 100;
      return slots.map((s) => [s.enemy.id, r(s.enemy.x), r(s.enemy.z), r(s.enemy.yaw), Math.round(s.enemy.hp), s.enemy.state, r(s.enemy.speed), s.enemy.kind, s.enemy.heavy ? 1 : 0]);
    },
    /**
     * Story enemies: spawn a group in a ring around a spot. They do not respawn. Returns their ids.
     */
    spawn(kinds: EnemyKind[], x: number, z: number): number[] {
      return kinds.map((kind, i) => {
        const a = (i / kinds.length) * Math.PI * 2;
        const r = i === 0 ? 0 : 4 + (i % 2) * 2;
        return add(kind, x + Math.cos(a) * r, z + Math.sin(a) * r, true).enemy.id;
      });
    },
    /** Are all these enemies dead? */
    allDead(ids: number[]) {
      return ids.every((id) => slots.find((s) => s.enemy.id === id)?.enemy.dead ?? false);
    },
    /** Follower: take the host's snapshot. Health drops play the hit or death here too. */
    apply(snap: FoeSnap[]) {
      for (const [id, x, z, yaw, hp, state, speed, kind, heavy] of snap) {
        // story enemies the host spawned appear here too
        const s = slots.find((q) => q.enemy.id === id) ?? (kind in ENEMY_TYPES ? add(kind as EnemyKind, x, z, true, id) : null);
        if (!s) continue;
        const was = s.enemy;
        const dead = hp <= 0;
        if (!dead && was.dead) {
          // respawned at its camp
          s.diedAt = -1;
          s.cleared = false;
          s.char?.revive();
          s.char?.setStance(null);
          s.char?.release();
        }
        if (s.char && hp < was.hp && !was.dead) {
          if (dead) {
            s.diedAt = performance.now() / 1000;
            fall(s, null, 2);
          } else s.char.oneShot(HIT[was.kind], 1.4);
        }
        s.enemy = { ...was, x, z, yaw, hp, state, speed, dead, heavy: heavy === 1 };
      }
    },
    /**
     * Advance AI (offline or as host), or just draw the host's enemies (follower). Each enemy goes for the
     * nearest player: you, or one of `others`. `onStrike(damage, from, user)` fires when a blow lands, with
     * the user it landed on (null: you).
     */
    update(dt: number, now: number, player: THREE.Vector3, camera: THREE.Camera, onStrike: (dmg: number, from: Enemy, user: string | null) => void, others: Target[] = []) {
      for (const s of slots) {
        const near = Math.hypot(s.enemy.x - player.x, s.enemy.z - player.z);
        if (near < 70) void ensure(s);
        if (!net?.follower) {
          if (s.enemy.dead && !s.story && s.diedAt > 0 && s.cleared && performance.now() / 1000 - s.diedAt > RESPAWN) {
            s.enemy = newEnemy(s.enemy.kind, s.enemy.homeX, s.enemy.homeZ, s.enemy.id);
            s.diedAt = -1;
            s.cleared = false;
            s.char?.revive();
            s.char?.setStance(null);
            s.char?.release();
          }
          let target: { x: number; z: number } = player;
          let user: string | null = null;
          let best = near;
          for (const o of others) {
            const d = Math.hypot(s.enemy.x - o.x, s.enemy.z - o.z);
            if (d < best) {
              best = d;
              target = o;
              user = o.user;
            }
          }
          const r = stepEnemy(s.enemy, target, dt, now);
          s.enemy = r.enemy;
          if (r.strike) onStrike(ENEMY_TYPES[s.enemy.kind].damage, s.enemy, user);
        }
        const c = s.char;
        if (c) {
          s.knock.multiplyScalar(Math.exp(-dt * 12));
          const x = s.enemy.x + s.knock.x;
          const z = s.enemy.z + s.knock.z;
          s.air = stepAir(s.air, dt);
          c.root.position.set(x, heightAt(x, z) + s.air.y, z);
          c.root.rotation.y = s.enemy.yaw;
          // a body lies a while; then it is cleared away the first moment it is out of sight
          if (s.enemy.dead && !s.cleared && s.diedAt > 0 && performance.now() / 1000 - s.diedAt > CORPSE) {
            view.setFromProjectionMatrix(m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
            if (near > 40 || !view.containsPoint(c.root.position)) s.cleared = true;
          }
          c.root.visible = near < 90 && !s.cleared;
          if (!s.enemy.dead) {
            if (s.enemy.state === 'windup' && s.wasState !== 'windup') {
              // a heavy swing is slower, so its animation stretches over the longer wind-up
              c.oneShot(ATTACK[s.enemy.kind], s.enemy.heavy ? 1.1 / HEAVY_WINDUP : 1.1);
              sfx?.windup(s.enemy.kind, c.root.position, s.enemy.heavy);
              s.glintAt = now;
            }
            else if (!c.locked) {
              if (s.enemy.speed > 3) c.play('run', s.enemy.speed / 5);
              else if (s.enemy.speed > 0.2) c.play('walk', s.enemy.speed / 1.8);
              else c.play('idle');
            }
          }
          s.wasState = s.enemy.state;
          if (near < 70) c.update(dt);
          glint(s, now, camera);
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
        if (s.glint) {
          scene.remove(s.glint);
          s.glint.material.dispose();
        }
        s.char?.dispose();
        s.bar.remove();
      }
    },
  };
}
