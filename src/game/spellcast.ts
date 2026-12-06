import * as THREE from 'three/webgpu';
import type { Character } from '../characters/character';
import type { Enemy } from './combat';
import type { createEnemies } from './enemies';
import {
  SPELLS,
  blastFalloff,
  bombRange,
  chargeOf,
  formMods,
  inLine,
  lobVelocity,
  ready,
  severDamage,
  shatterBonus,
  startCooldown,
  type Cooldowns,
  type Forms,
  type SpellId,
} from './spells';
import type { SpellFx } from './spellFx';
import { spellAudio } from './spellAudio';

type Enemies = ReturnType<typeof createEnemies>;
type XZ = { x: number; z: number };

export type CasterDeps = {
  scene: THREE.Scene;
  fx: SpellFx;
  camera: THREE.Camera;
  ground: (x: number, z: number) => number;
  hero: () => Character | null;
  player: () => { x: number; y: number; z: number; yaw: number };
  /** Turn the hero to face this yaw (they cast where they look). */
  face: (yaw: number) => void;
  /** Where the crosshair points on the ground. */
  aimPoint: (out: THREE.Vector3) => THREE.Vector3;
  /** Can a spell be started now (alive, on foot, not swimming or riding)? */
  canCast: () => boolean;
  enemies: Enemies;
  /** The same blow on game animals; true if any was struck. */
  hunt: (test: (p: XZ) => boolean, dmg: number, from: XZ) => boolean;
  shake: (n: number) => void;
  hitStop: (secs: number) => void;
  /** Slow the fight down to `scale` for `secs` of real time. */
  slow: (scale: number, secs: number) => void;
  landed: (n: number) => void;
  toast: (s: string) => void;
};

const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function createCaster(d: CasterDeps) {
  const { fx, scene } = d;
  let now = 0;
  let cd: Cooldowns = {};
  let forms: Forms = {};
  /** Foe id to when its ice melts. */
  const frozen = new Map<number, number>();
  /** Spells being held: when the key went down. */
  const holding = new Map<SpellId, number>();
  let override: string | null = null;
  let hum: ReturnType<typeof spellAudio.charge> | null = null;

  const v = new THREE.Vector3();
  const w = new THREE.Vector3();
  const aim = new THREE.Vector3();

  const hand = (out: THREE.Vector3, side: 'r' | 'l' = 'r') => {
    const h = d.hero()?.root.getObjectByName(`hand_${side}`);
    if (h) return h.getWorldPosition(out);
    const p = d.player();
    return out.set(p.x, p.y + 1.4, p.z);
  };
  const chest = (out: THREE.Vector3) => {
    const p = d.player();
    return out.set(p.x, p.y + 1.25, p.z);
  };
  /** Flat direction from the player toward the crosshair. */
  const aimFlat = (out: THREE.Vector3) => {
    const p = d.player();
    d.aimPoint(aim);
    out.set(aim.x - p.x, 0, aim.z - p.z);
    if (out.lengthSq() < 0.01) out.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    return out.normalize();
  };
  const faceDir = (dir: THREE.Vector3) => d.face(Math.atan2(dir.x, dir.z));
  const play = (names: string[], rate = 1) => {
    const h = d.hero();
    if (!h) return 0;
    for (const n of names) if (h.has(n)) return h.oneShot(n, rate);
    return 0;
  };
  const near = (p: XZ) => {
    const me = d.player();
    return Math.max(0.15, 1 - Math.hypot(p.x - me.x, p.z - me.z) / 90);
  };
  const enemyY = (e: Enemy) => d.ground(e.x, e.z) + d.enemies.heightOf(e.kind) * 0.55;
  const live = () => d.enemies.slots.filter((s) => !s.enemy.dead).map((s) => s.enemy);

  // --- ice on frozen foes ---
  const iceGeo = new THREE.OctahedronGeometry(0.5, 0);
  const iceMat = new THREE.MeshStandardMaterial({ color: 0xbfe9ff, emissive: 0x5fb8ff, emissiveIntensity: 0.6, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.72, flatShading: true });
  const ice = new Map<number, THREE.Group>();
  function encase(e: Enemy) {
    let g = ice.get(e.id);
    if (!g) {
      g = new THREE.Group();
      const h = d.enemies.heightOf(e.kind);
      for (let i = 0; i < 7; i++) {
        const m = new THREE.Mesh(iceGeo, iceMat);
        const a = (i / 7) * Math.PI * 2;
        m.position.set(Math.cos(a) * 0.35, rnd(0.1, h * 0.8), Math.sin(a) * 0.35);
        m.scale.set(rnd(0.5, 0.9), rnd(1.2, 2.2), rnd(0.5, 0.9));
        m.rotation.set(rnd(-0.4, 0.4), rnd(0, 6), rnd(-0.4, 0.4));
        g.add(m);
      }
      scene.add(g);
      ice.set(e.id, g);
    }
    g.position.set(e.x, d.ground(e.x, e.z), e.z);
  }
  function thaw(id: number, burst: boolean) {
    const g = ice.get(id);
    if (!g) return;
    if (burst) {
      fx.debris(v.copy(g.position).setY(g.position.y + 1), 14, 7, 'ice', { size: 0.28 });
      fx.sparks(v, 18, 0xbfe9ff, 7, { white: true });
    }
    scene.remove(g);
    ice.delete(id);
  }

  /** Frozen foes `test` accepts break apart for bonus damage. */
  function shatterIn(test: (p: XZ) => boolean, from: XZ, knock: number) {
    const m = formMods(forms, now);
    for (const e of live()) {
      const bonus = test(e) ? shatterBonus(frozen, e.id, now) : 0;
      if (!bonus) continue;
      frozen.delete(e.id);
      thaw(e.id, true);
      d.enemies.hit((x) => x.id === e.id, bonus * m.damage, knock, from, d.camera);
      spellAudio.ice(true, near(e));
      d.shake(0.8);
      d.toast('Shattered!');
    }
  }

  /**
   * One spell blow on everything `test` accepts: frozen foes shatter for more, the blow lands with the
   * forms' damage, the living are thrown up by `launch`, and game animals take it too.
   */
  function strike(test: (p: XZ) => boolean, dmg: number, knock: number, from: XZ, launch = 0, stagger = 0) {
    const m = formMods(forms, now);
    shatterIn(test, from, knock);
    const n = d.enemies.hit((e) => test(e), dmg * m.damage, knock, from, d.camera);
    if (launch) d.enemies.launch((e) => test(e), launch);
    if (stagger) for (const e of live()) if (test(e)) d.enemies.stagger(e, stagger);
    const prey = d.hunt(test, dmg * m.damage, from);
    d.landed(n);
    return n + (prey ? 1 : 0);
  }

  // --- bomb ---
  const bombGeo = new THREE.SphereGeometry(0.22, 16, 12);
  const bombMat = new THREE.MeshStandardMaterial({ color: 0x1d1d22, roughness: 0.4, metalness: 0.6 });
  type Bomb = { m: THREE.Mesh; v: THREE.Vector3; fuse: number; landed: boolean };
  const bombs: Bomb[] = [];
  function throwBomb(charge: number) {
    const dir = aimFlat(w);
    faceDir(dir);
    play(['Punch_Cross', 'Spell_Simple_Shoot'], 1.5);
    const from = hand(new THREE.Vector3());
    const p = d.player();
    const range = bombRange(charge);
    const tx = p.x + dir.x * range;
    const tz = p.z + dir.z * range;
    const secs = 0.55 + range / 30;
    const vel = lobVelocity(from, { x: tx, y: d.ground(tx, tz), z: tz }, secs);
    const m = new THREE.Mesh(bombGeo, bombMat);
    m.position.copy(from);
    m.castShadow = true;
    scene.add(m);
    bombs.push({ m, v: new THREE.Vector3(vel.x, vel.y, vel.z), fuse: 0, landed: false });
    spellAudio.toss();
  }
  function explode(at: THREE.Vector3, radius: number, power: number, colour = 0xff7a1c) {
    const g = d.ground(at.x, at.z);
    const c = new THREE.Vector3(at.x, g + 0.4, at.z);
    fx.ball(c, colour, 0.4, radius * 0.8, 0.45);
    fx.ball(c, 0xffe0a0, 0.2, radius * 0.45, 0.22);
    fx.ring(v.set(at.x, g + 0.15, at.z), colour, 0.5, radius * 2.6, 0.6);
    fx.ring(v.set(at.x, g + 0.2, at.z), 0xffffff, 0.3, radius * 1.6, 0.35);
    fx.flash(c, colour, 60 * power, 0.45);
    fx.sparks(c, 60, colour, 16 * power, { white: true, life: 0.9, up: 0.6 });
    fx.sparks(c, 30, 0xffc070, 6, { life: 2.2, g: -1.5, drag: 1, size: 0.18, up: 1 });
    fx.debris(c, 34, 13 * power, 'dirt', { up: 1.1 });
    fx.debris(c, 14, 10 * power, 'rock', { up: 1 });
    fx.smoke(c, 14, 2.6);
    fx.decal(at.x, at.z, 'scorch', radius * 1.7);
    spellAudio.boom(power, near(at));
    const me = d.player();
    const dist = Math.hypot(me.x - at.x, me.z - at.z);
    d.shake(Math.max(0.3, 2.2 * power * (1 - dist / 40)));
    if (dist < 25) d.slow(0.3, 0.22);
    strike((p) => blastFalloff(Math.hypot(p.x - at.x, p.z - at.z), radius) > 0, 70 * power, 9 * power, { x: at.x, z: at.z }, 9 * power);
    // damage falls off away from the centre: a second, smaller blow on the inner ring
    strike((p) => Math.hypot(p.x - at.x, p.z - at.z) < radius * 0.45, 25 * power, 0, { x: at.x, z: at.z });
  }

  // --- frost lance ---
  const lanceGeo = new THREE.ConeGeometry(0.11, 1.6, 6).rotateX(Math.PI / 2);
  const lanceMat = new THREE.MeshStandardMaterial({ color: 0xdff6ff, emissive: 0x6cc8ff, emissiveIntensity: 1.4, roughness: 0.1, transparent: true, opacity: 0.9 });
  type Lance = { m: THREE.Mesh; dir: THREE.Vector3; flown: number };
  const lances: Lance[] = [];
  function throwLance() {
    const from = hand(new THREE.Vector3());
    d.aimPoint(aim);
    aim.y += 1;
    const dir = aim.clone().sub(from).normalize();
    faceDir(w.set(dir.x, 0, dir.z).normalize());
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1.6);
    const m = new THREE.Mesh(lanceGeo, lanceMat);
    m.position.copy(from);
    m.lookAt(v.copy(from).add(dir));
    scene.add(m);
    lances.push({ m, dir, flown: 0 });
    spellAudio.whoosh(1.4);
    fx.sparks(from, 10, 0x9fe6ff, 3, { g: 0, life: 0.4 });
  }
  function freeze(e: Enemy, at: THREE.Vector3) {
    frozen.set(e.id, now + 3.2);
    d.enemies.stagger(e, 3.2);
    encase(e);
    fx.sparks(at, 26, 0xbfe9ff, 8, { white: true });
    fx.debris(at, 8, 6, 'ice', { size: 0.2 });
    fx.decal(e.x, e.z, 'frost', 3.2);
    fx.flash(at, 0x9fe6ff, 20, 0.3);
    spellAudio.ice(false, near(e));
  }

  // --- sever: one invisible cut ---
  function sever() {
    const p = d.player();
    const dir = aimFlat(w);
    const lockOn = live()
      .filter((e) => inLine(p, dir, 9, 2.2, e))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (lockOn) dir.set(lockOn.x - p.x, 0, lockOn.z - p.z).normalize();
    faceDir(dir);
    play(['Sword_Slash1', 'Great_Slash1', 'Punch_Cross'], 2.2);
    const at = lockOn ? new THREE.Vector3(lockOn.x, enemyY(lockOn), lockOn.z) : chest(new THREE.Vector3()).addScaledVector(dir, 4);
    const tilt = rnd(-0.6, 0.6);
    const edge = new THREE.Vector3(dir.z, tilt, -dir.x).normalize();
    // the cut shows a beat after it lands: the world catches up with the blade
    fx.slash(at, dir, edge, 0xff3b4a, 4.2, 0.24, 0, 0.1);
    fx.slash(at, dir, edge.clone().applyAxisAngle(dir, 0.25), 0xffffff, 3, 0.16, 6, 0.2);
    fx.decal(at.x, at.z, 'cut', 0.5, Math.atan2(edge.x, edge.z), 9, 30);
    spellAudio.slice(1);
    d.hitStop(0.12);
    if (lockOn) {
      const e = lockOn;
      fx.sparks(at, 30, 0xff3b4a, 10, { white: true, life: 0.5 });
      d.shake(1.1);
      strike((x) => (x as Enemy).id === e.id, severDamage(e.max), 3, p, 0, 0.8);
    } else strike((x) => inLine(p, dir, 6, 1.6, x), severDamage(60), 3, p);
  }

  // --- shear storm: a flurry of flying cuts ---
  type Cut = { at: number; p: THREE.Vector3; dir: THREE.Vector3; flown: number; hit: Set<number>; launched: boolean };
  const cuts: Cut[] = [];
  function shear() {
    const p = d.player();
    const dir = aimFlat(w).clone();
    faceDir(dir);
    for (let i = 0; i < 14; i++) cuts.push({ at: now + i * 0.06, p: new THREE.Vector3(), dir: dir.clone().applyAxisAngle(UP, rnd(-0.12, 0.12)), flown: 0, hit: new Set(), launched: false });
    const swings = [['Sword_Slash1', 'Punch_Jab'], ['Sword_Slash3', 'Punch_Cross']];
    for (let i = 0; i < 4; i++) setTimeout(() => play(swings[i % 2], 2.6), i * 210);
    void p;
  }
  const SHEAR_RANGE = 20;
  const SHEAR_SPEED = 48;

  // --- eclipse: two stars pulled together, the violet orb they make ---
  const orbGeo = new THREE.SphereGeometry(1, 24, 16);
  const mkOrb = (c: number) => {
    const m = new THREE.Mesh(orbGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    m.visible = false;
    scene.add(m);
    return m;
  };
  const red = mkOrb(0xff2a3a);
  const blue = mkOrb(0x2a7aff);
  const violet = mkOrb(0xa04bff);
  const violetCore = mkOrb(0xffffff);
  let shot: { p: THREE.Vector3; dir: THREE.Vector3; r: number; flown: number; power: number; hit: Set<number>; trail: number } | null = null;
  function chargeEclipse(k: number) {
    const p = d.player();
    const dir = aimFlat(w);
    faceDir(dir);
    const side = v.set(dir.z, 0, -dir.x);
    const mid = chest(new THREE.Vector3()).addScaledVector(dir, 1.2).setY(p.y + 1.9);
    const apart = 1.6 * (1 - k * 0.92);
    red.visible = blue.visible = true;
    red.position.copy(mid).addScaledVector(side, apart).y += Math.sin(now * 7) * 0.08;
    blue.position.copy(mid).addScaledVector(side, -apart).y -= Math.sin(now * 7) * 0.08;
    const s = 0.22 + 0.25 * k;
    red.scale.setScalar(s * (1 + 0.1 * Math.sin(now * 31)));
    blue.scale.setScalar(s * (1 + 0.1 * Math.sin(now * 29)));
    // the world is pulled in: motes stream into each star
    for (const o of [red, blue]) {
      const col = o === red ? 0xff4a5a : 0x5a9aff;
      for (let i = 0; i < (fx.low ? 1 : 3); i++) {
        const from = w.set(rnd(-1, 1), rnd(-0.6, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(2, 4)).add(o.position);
        fx.mote(from, v.copy(o.position).sub(from).multiplyScalar(3), 0.32, 0.16, col);
      }
    }
    d.shake(0.08 + k * 0.25);
    hum?.set(k);
  }
  function fireEclipse(k: number) {
    red.visible = blue.visible = false;
    const p = d.player();
    const dir = aimFlat(w).clone();
    faceDir(dir);
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1.2);
    const start = chest(new THREE.Vector3()).addScaledVector(dir, 1.6).setY(p.y + 1.6);
    const power = 0.5 + k;
    shot = { p: start, dir, r: 1 + 1.6 * k, flown: 0, power, hit: new Set(), trail: 0 };
    violet.visible = violetCore.visible = true;
    fx.flash(start, 0xb46bff, 90 * power, 0.6);
    fx.wall(start.clone(), dir, 0xd0a0ff, 0.5, 7 * power, 0.5);
    fx.sparks(start, 50, 0xb46bff, 14, { white: true, g: 0 });
    spellAudio.boom(0.8 * power, 1);
    d.slow(0.2, 0.35);
    d.hitStop(0.1);
    d.shake(1.5 * power);
  }

  // --- forms ---
  const auraLight = fx.low ? null : new THREE.PointLight(0xffd25a, 0, 9, 1.5);
  if (auraLight) scene.add(auraLight);
  function ascend() {
    forms = { ...forms, ascend: now + SPELLS.ascend.lasts! };
    const p = d.player();
    const at = new THREE.Vector3(p.x, d.ground(p.x, p.z) + 0.1, p.z);
    d.hero()?.emote('Battlecry');
    spellAudio.surge(true);
    // the build: rocks lift off the ground first, then the burst
    fx.debris(at, 22, 5, 'rock', { up: 2.5, size: 0.25 });
    setTimeout(() => {
      fx.ring(at, 0xffd25a, 0.5, 18, 0.9);
      fx.ring(at, 0xffffff, 0.3, 10, 0.5);
      fx.ball(v.set(p.x, at.y + 1, p.z), 0xffd25a, 0.5, 4, 0.5);
      fx.flash(v, 0xffd25a, 80, 0.8);
      fx.sparks(v, 80, 0xffd25a, 18, { white: true, life: 1.2 });
      fx.debris(at, 30, 14, 'dirt', { up: 0.6 });
      fx.decal(at.x, at.z, 'scorch', 6);
      d.shake(1.8);
      d.slow(0.25, 0.3);
      // the burst throws back anyone close
      strike((x) => Math.hypot(x.x - p.x, x.z - p.z) < 6, 20, 10, p, 7);
    }, 550);
  }
  function stillmind() {
    forms = { ...forms, stillmind: now + SPELLS.stillmind.lasts! };
    const p = d.player();
    const at = new THREE.Vector3(p.x, d.ground(p.x, p.z) + 0.1, p.z);
    spellAudio.surge(false);
    fx.ring(at, 0xdfe9ff, 0.5, 12, 1.2);
    fx.sparks(v.set(p.x, at.y + 1, p.z), 40, 0xdfe9ff, 6, { g: -1, life: 1.5, drag: 2 });
    d.slow(0.35, 0.4);
    d.toast('Stillmind: your body moves before you think');
  }

  const api = {
    /** A spell key went down. */
    press(id: SpellId) {
      if (!d.canCast()) return;
      if (!ready(cd, id, now)) return;
      if (SPELLS[id].hold) {
        if (holding.has(id)) return;
        holding.set(id, now);
        if (id === 'eclipse') {
          hum = spellAudio.charge();
          override = 'Spell_Simple_Idle_Loop';
          play(['Spell_Simple_Enter'], 1.4);
        }
        return;
      }
      cd = startCooldown(cd, id, now);
      if (id === 'lance') throwLance();
      else if (id === 'sever') sever();
      else if (id === 'shear') shear();
      else if (id === 'ascend') ascend();
      else if (id === 'stillmind') stillmind();
    },
    /** A spell key came up: a held spell is let go. */
    release(id: SpellId) {
      const from = holding.get(id);
      if (from === undefined) return;
      holding.delete(id);
      const k = chargeOf(now - from, SPELLS[id].hold!);
      cd = startCooldown(cd, id, now);
      if (id === 'bomb') throwBomb(k);
      else if (id === 'eclipse') {
        hum?.stop();
        hum = null;
        override = null;
        fireEclipse(k);
      }
    },
    /** Drop anything being held (hurt, rolled, died). */
    cancel() {
      if (holding.has('eclipse')) {
        hum?.stop();
        hum = null;
        red.visible = blue.visible = false;
      }
      holding.clear();
      override = null;
    },
    /** A melee blow: any frozen foe it catches shatters. */
    shatter: (test: (p: XZ) => boolean, from: XZ) => shatterIn(test, from, 3),
    /** The looping pose a held spell wants on the hero, if any. */
    override: () => override,
    mods: () => formMods(forms, now),
    cooldowns: () => cd,
    forms: () => forms,
    holding: (id: SpellId) => (holding.has(id) ? chargeOf(now - holding.get(id)!, SPELLS[id].hold!) : -1),
    /**
     * A foe's blow is about to land. In Stillmind the body slips it: returns the sidestep to take, and
     * answers with a counter cut; otherwise null.
     */
    dodge(from: { x: number; z: number; id?: number }) {
      if (!formMods(forms, now).dodge) return null;
      const p = d.player();
      const dx = p.x - from.x;
      const dz = p.z - from.z;
      const l = Math.hypot(dx, dz) || 1;
      const s = Math.random() < 0.5 ? 1 : -1;
      const step = { x: (-dz / l) * s * 1.7, z: (dx / l) * s * 1.7 };
      const g = d.ground(p.x, p.z);
      // where the body was: a silver after-image and a streak
      fx.sparks(v.set(p.x, g + 1, p.z), 24, 0xdfe9ff, 3, { g: 0, life: 0.5, drag: 3 });
      fx.slash(v.set(p.x + step.x * 0.5, g + 1.1, p.z + step.z * 0.5), w.set(step.x, 0, step.z).normalize(), UP, 0xdfe9ff, 2, 0.2, 0, 0.3);
      spellAudio.whoosh(0.7);
      d.slow(0.3, 0.25);
      if (from.id !== undefined) {
        const id = from.id;
        setTimeout(() => {
          const e = d.enemies.find(id);
          if (!e) return;
          const at = new THREE.Vector3(e.x, enemyY(e), e.z);
          d.face(Math.atan2(e.x - d.player().x, e.z - d.player().z));
          play(['Punch_Cross', 'Sword_Slash1'], 2);
          fx.slash(at, w.set(e.x - p.x, 0, e.z - p.z).normalize(), new THREE.Vector3(0.3, 1, 0), 0xdfe9ff, 2.6, 0.2, 0, 0.2);
          fx.sparks(at, 20, 0xdfe9ff, 8, { white: true });
          spellAudio.slice(1);
          d.hitStop(0.08);
          d.shake(0.7);
          strike((x) => (x as Enemy).id === id, 32, 4, d.player(), 0, 1.2);
        }, 140);
      }
      return step;
    },
    update(dt: number, t: number) {
      now = t;
      const me = d.player();

      // held spells charge
      const bombHeld = holding.get('bomb');
      if (bombHeld !== undefined) {
        const k = chargeOf(now - bombHeld, SPELLS.bomb.hold!);
        const dir = aimFlat(w);
        const r = bombRange(k);
        const tx = me.x + dir.x * r;
        const tz = me.z + dir.z * r;
        if (Math.random() < 0.5) fx.mote(v.set(tx, d.ground(tx, tz) + 0.2, tz), w.set(0, 2, 0), 0.25, 0.5, 0xff7a1c);
      }
      const ecl = holding.get('eclipse');
      if (ecl !== undefined) chargeEclipse(chargeOf(now - ecl, SPELLS.eclipse.hold!));

      // bombs fly, land, sputter, go off
      for (let i = bombs.length - 1; i >= 0; i--) {
        const b = bombs[i];
        if (!b.landed) {
          b.v.y -= 9.8 * dt;
          b.m.position.addScaledVector(b.v, dt);
          b.m.rotation.x += dt * 9;
          if (Math.random() < 0.6) fx.mote(b.m.position, w.set(rnd(-1, 1), 1, rnd(-1, 1)), 0.3, 0.14, 0xffb040, 3);
          const g = d.ground(b.m.position.x, b.m.position.z);
          if (b.m.position.y <= g + 0.2) {
            b.m.position.y = g + 0.2;
            b.landed = true;
            b.fuse = now + 0.55;
            fx.ring(v.set(b.m.position.x, g + 0.12, b.m.position.z), 0xff3a1a, 5, 5, 0.55, true);
            fx.sparks(b.m.position, 6, 0xffb040, 3);
          }
        } else {
          if (Math.random() < 0.8) fx.mote(v.copy(b.m.position).setY(b.m.position.y + 0.25), w.set(rnd(-2, 2), rnd(1, 3), rnd(-2, 2)), 0.25, 0.12, 0xffd080, 6);
          b.m.scale.setScalar(1 + 0.25 * Math.max(0, Math.sin(now * 40)) * (1 - (b.fuse - now) / 0.55));
          if (now >= b.fuse) {
            explode(b.m.position, 5, 1);
            scene.remove(b.m);
            bombs.splice(i, 1);
          }
        }
      }

      // lances fly straight until they meet a foe, an animal or the ground
      for (let i = lances.length - 1; i >= 0; i--) {
        const L = lances[i];
        const step = 46 * dt;
        const a = L.m.position.clone();
        L.m.position.addScaledVector(L.dir, step);
        L.flown += step;
        if (Math.random() < 0.7) fx.mote(L.m.position, w.set(rnd(-0.5, 0.5), rnd(-0.5, 0.5), rnd(-0.5, 0.5)), 0.4, 0.2, 0xbfe9ff);
        const b = L.m.position;
        let done = L.flown > 45;
        const foe = live().find((e) => {
          const t2 = Math.max(0, Math.min(1, ((e.x - a.x) * (b.x - a.x) + (e.z - a.z) * (b.z - a.z)) / Math.max(1e-6, (b.x - a.x) ** 2 + (b.z - a.z) ** 2)));
          const px = a.x + (b.x - a.x) * t2;
          const pz = a.z + (b.z - a.z) * t2;
          const py = a.y + (b.y - a.y) * t2;
          const g = d.ground(e.x, e.z);
          return Math.hypot(px - e.x, pz - e.z) < 0.8 && py > g - 0.2 && py < g + d.enemies.heightOf(e.kind) + 0.3;
        });
        if (foe) {
          const hitAt = new THREE.Vector3(foe.x, enemyY(foe), foe.z);
          strike((x) => (x as Enemy).id === foe.id, 34, 2, { x: a.x, z: a.z });
          freeze(foe, hitAt);
          d.shake(0.6);
          d.hitStop(0.07);
          done = true;
        } else if (d.hunt((x) => Math.hypot(x.x - b.x, x.z - b.z) < 0.9 && b.y < d.ground(b.x, b.z) + 1.6, 34, { x: a.x, z: a.z })) done = true;
        else if (b.y <= d.ground(b.x, b.z)) {
          fx.decal(b.x, b.z, 'frost', 2.4);
          fx.debris(b, 8, 5, 'ice', { size: 0.18 });
          fx.sparks(b, 14, 0xbfe9ff, 5);
          spellAudio.ice(false, near(b));
          done = true;
        }
        if (done) {
          scene.remove(L.m);
          lances.splice(i, 1);
        }
      }

      // ice melts
      for (const [id, until] of frozen) {
        const e = d.enemies.find(id);
        if (!e || now >= until) {
          frozen.delete(id);
          thaw(id, !!e);
        } else encase(e);
      }

      // shear storm cuts fly out, one after another
      for (let i = cuts.length - 1; i >= 0; i--) {
        const c = cuts[i];
        if (now < c.at) continue;
        if (!c.flown) {
          c.p.set(me.x, me.y + rnd(0.6, 1.8), me.z).addScaledVector(c.dir, 1);
          const tilt = rnd(-1.2, 1.2);
          fx.slash(c.p.clone(), c.dir, new THREE.Vector3(c.dir.z, tilt, -c.dir.x), i % 3 ? 0xff6d7a : 0xffffff, rnd(2.2, 3.4), SHEAR_RANGE / SHEAR_SPEED, SHEAR_SPEED, 0.6);
          spellAudio.whoosh(rnd(1.1, 1.6), 0.7);
          c.flown = 0.001;
        }
        const step = SHEAR_SPEED * dt;
        const from = { x: c.p.x, z: c.p.z };
        c.p.addScaledVector(c.dir, step);
        c.flown += step;
        for (const e of live()) {
          if (c.hit.has(e.id) || !inLine(from, c.dir, step + 0.6, 1.4, e)) continue;
          c.hit.add(e.id);
          fx.sparks(new THREE.Vector3(e.x, enemyY(e), e.z), 10, 0xff6d7a, 7, { white: true, life: 0.4 });
          strike((x) => (x as Enemy).id === e.id, 9, 0.6, from, 0, 0.35);
          spellAudio.slice(0.6);
          d.shake(0.25);
        }
        d.hunt((x) => inLine(from, c.dir, step + 0.6, 1.4, x), 9, from);
        if (i % 2 === 0 && Math.random() < 0.35) fx.decal(c.p.x, c.p.z, 'cut', 0.35, Math.atan2(c.dir.x, c.dir.z) + rnd(-0.3, 0.3), 6, 25);
        if (c.flown >= SHEAR_RANGE) cuts.splice(i, 1);
      }

      // the violet orb tears through everything on its line
      if (shot) {
        const s = shot;
        const step = 34 * dt;
        const from = { x: s.p.x, z: s.p.z };
        s.p.addScaledVector(s.dir, step);
        s.flown += step;
        const g = d.ground(s.p.x, s.p.z);
        s.p.y = Math.max(s.p.y, g + s.r * 0.6);
        violet.position.copy(s.p);
        violetCore.position.copy(s.p);
        const pulse = 1 + 0.08 * Math.sin(now * 40);
        violet.scale.setScalar(s.r * pulse);
        violetCore.scale.setScalar(s.r * 0.45);
        for (let i = 0; i < (fx.low ? 2 : 6); i++) fx.mote(w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(s.r).add(s.p), v.copy(s.dir).multiplyScalar(-6).add(w.set(rnd(-2, 2), rnd(-2, 2), rnd(-2, 2))), 0.5, 0.35, i % 2 ? 0xb46bff : 0xff7aff);
        // a trench torn behind it
        s.trail += step;
        if (s.trail > 2.2) {
          s.trail = 0;
          fx.decal(s.p.x, s.p.z, 'scorch', s.r * 1.8, Math.atan2(s.dir.x, s.dir.z), 1.4, 50);
          fx.debris(v.set(s.p.x, g + 0.2, s.p.z), 6, 9, 'rock', { up: 1.3 });
          fx.debris(v, 6, 8, 'dirt', { up: 1.3 });
          if (Math.random() < 0.5) fx.smoke(v, 2, 2.4, 0x2a2030);
        }
        const r = s.r + 0.6;
        const hitNow = live().filter((e) => !s.hit.has(e.id) && inLine(from, s.dir, step + r, r, e));
        for (const e of hitNow) {
          s.hit.add(e.id);
          fx.sparks(new THREE.Vector3(e.x, enemyY(e), e.z), 30, 0xb46bff, 12, { white: true });
          d.hitStop(0.06);
          d.shake(1);
        }
        if (hitNow.length) strike((x) => hitNow.some((e) => e.id === (x as Enemy).id), 70 + 110 * (s.power - 0.5), 12, from, 8);
        d.hunt((x) => inLine(from, s.dir, step + r, r, x), 200, from);
        d.shake(0.15);
        if (s.flown > 70) {
          violet.visible = violetCore.visible = false;
          fx.ball(s.p, 0xb46bff, s.r, s.r * 3, 0.5);
          fx.ring(v.set(s.p.x, g + 0.2, s.p.z), 0xb46bff, 1, s.r * 6, 0.7);
          fx.flash(s.p, 0xb46bff, 50, 0.5);
          spellAudio.boom(0.7, near(s.p));
          shot = null;
        }
      }

      // forms: auras around the hero
      const m = formMods(forms, now);
      const g = d.ground(me.x, me.z);
      if (m.damage > 1) {
        for (let i = 0; i < (fx.low ? 2 : 5); i++) {
          const a = rnd(0, Math.PI * 2);
          const r = rnd(0.25, 0.6);
          fx.mote(v.set(me.x + Math.cos(a) * r, me.y + rnd(0, 1.2), me.z + Math.sin(a) * r), w.set(Math.cos(a) * 0.3, rnd(2.5, 4.5), Math.sin(a) * 0.3), rnd(0.35, 0.6), rnd(0.25, 0.45), i % 4 ? 0xffc23a : 0xfff0b0, -1, 1, -0.4);
        }
        if (Math.random() < 0.12) fx.sparks(v.set(me.x + rnd(-0.5, 0.5), me.y + rnd(0.5, 1.8), me.z + rnd(-0.5, 0.5)), 6, 0xbfe0ff, 6, { g: 0, life: 0.15, size: 0.12 });
        if (auraLight) {
          auraLight.position.set(me.x, me.y + 1.2, me.z);
          auraLight.intensity = 6 + Math.sin(now * 20) * 1.5;
        }
        if ((forms.ascend ?? 0) - now < 0.05 + dt) d.toast('Your power fades');
      } else if (auraLight) auraLight.intensity = 0;
      if (m.dodge) {
        for (let i = 0; i < (fx.low ? 1 : 3); i++) {
          const a = now * 2 + i * 2.1;
          fx.mote(v.set(me.x + Math.cos(a) * 0.8, me.y + 0.3 + ((now * 0.8 + i * 0.33) % 1.6), me.z + Math.sin(a) * 0.8), w.set(0, 0.4, 0), 0.8, 0.16, 0xdfe9ff, 0, 0.5);
        }
        if (Math.random() < 0.04) fx.ring(v.set(me.x, g + 0.08, me.z), 0xdfe9ff, 0.4, 2.2, 0.8);
      }
    },
    dispose() {
      hum?.stop();
      for (const b of bombs) scene.remove(b.m);
      for (const L of lances) scene.remove(L.m);
      for (const id of [...ice.keys()]) thaw(id, false);
      scene.remove(red, blue, violet, violetCore);
      if (auraLight) scene.remove(auraLight);
    },
  };
  return api;
}

export type Caster = ReturnType<typeof createCaster>;
