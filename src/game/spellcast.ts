import * as THREE from 'three/webgpu';
import type { Character } from '../characters/character';
import type { Enemy } from './combat';
import type { createEnemies } from './enemies';
import {
  SPELLS,
  blastFalloff,
  dropPoint,
  fireRadius,
  chargeOf,
  formMods,
  inLine,
  ready,
  severDamage,
  shatterBonus,
  startCooldown,
  type Cooldowns,
  type Forms,
  type SpellId,
} from './spells';
import { softEdge, type SpellFx } from './spellFx';
import type { Destruction } from './destruction';
import type { Sigils } from './sigils';
import { spellAudio } from './spellAudio';

type Enemies = ReturnType<typeof createEnemies>;
type XZ = { x: number; z: number };

export type CasterDeps = {
  scene: THREE.Scene;
  fx: SpellFx;
  /** The world coming apart: craters, felled and burning trees, broken houses, flying earth. */
  wreck: Destruction;
  /** Magic circles: on the ground, in the sky, before the hand. */
  sigils: Sigils;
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

  // --- timed beats, on game time so slow-mo stretches them ---
  const beats: { at: number; fn: () => void }[] = [];
  const after = (secs: number, fn: () => void) => beats.push({ at: now + secs, fn });

  /** Highest ground under a circle, so a magic circle laid there is not swallowed by a hill. */
  const groundTop = (x: number, z: number, r: number) => {
    let h = d.ground(x, z);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      h = Math.max(h, d.ground(x + Math.cos(a) * r * 0.5, z + Math.sin(a) * r * 0.5), d.ground(x + Math.cos(a) * r, z + Math.sin(a) * r) - 1.5);
    }
    return h + 0.25;
  };
  /** A circle standing in front of the casting hand, facing the way the spell goes. */
  const handSigil = (colour: number, size: number, life: number, sides = 6) => {
    const dir = aimFlat(new THREE.Vector3()).clone();
    return d.sigils.spawn(hand(new THREE.Vector3()).addScaledVector(dir, 0.9), dir, size, colour, life, {
      sides,
      spin: 2.2,
      bright: 3,
      follow: () => hand(new THREE.Vector3()).addScaledVector(dir, 0.9),
    });
  };
  /** The spot under the crosshair a dropped spell lands on: never on your own feet, never past its reach. */
  const aimAt = (out: THREE.Vector3, max: number) => {
    const q = dropPoint(d.player(), d.aimPoint(out), 8, max);
    return out.set(q.x, d.ground(q.x, q.z), q.z);
  };
  const REACH: Partial<Record<SpellId, number>> = { fire: 70, explosion: 90, singularity: 70, tornado: 60, thunder: 90 };
  /** Markers on the ground showing where each held, aimed spell will come down. */
  const marks = new Map<SpellId, { m: THREE.Object3D; at: THREE.Vector3 }>();
  function placeMark(id: SpellId) {
    const at = aimAt(new THREE.Vector3(), REACH[id]!);
    const m = d.sigils.spawn(at, UP, SPELLS[id].aim!, SPELLS[id].colour, 600, { sides: 6, spin: 1.4, bright: 2.2, seed: 4 });
    marks.set(id, { m, at });
  }
  function moveMarks() {
    for (const [id, mk] of marks) {
      aimAt(mk.at, REACH[id]!);
      const held = holding.get(id);
      const size = id === 'fire' && held !== undefined ? fireRadius(chargeOf(now - held, SPELLS.fire.hold!)) * 2 : SPELLS[id].aim!;
      mk.m.position.set(mk.at.x, groundTop(mk.at.x, mk.at.z, size * 0.5), mk.at.z);
      d.sigils.resize(mk.m, size);
      const me = d.player();
      faceDir(w.set(mk.at.x - me.x, 0, mk.at.z - me.z).normalize());
    }
  }
  function dropMarks() {
    for (const mk of marks.values()) d.sigils.end(mk.m);
    marks.clear();
  }

  /** The heart of every big blast: fireball layers, shock rings, flash, sparks, flying earth, smoke. */
  function burst(at: THREE.Vector3, radius: number, power: number, colour: number, core = 0xffe0a0) {
    const g = d.ground(at.x, at.z);
    const c = new THREE.Vector3(at.x, g + 0.6, at.z);
    fx.ball(c, colour, 0.5, radius * 0.75, 0.6);
    fx.ball(v.set(at.x, g + radius * 0.3, at.z), 0xff3a10, 0.4, radius * 0.55, 0.85);
    fx.ball(c, core, 0.3, radius * 0.4, 0.28);
    fx.ring(v.set(at.x, g + 0.15, at.z), colour, 0.5, radius * 3.4, 0.7);
    fx.ring(v.set(at.x, g + 0.2, at.z), 0xffffff, 0.3, radius * 2.2, 0.4);
    fx.ring(v.set(at.x, g + radius * 0.4, at.z), 0xffd0a0, 0.5, radius * 2.6, 0.55);
    fx.flash(c, colour, 120 * power, 0.7);
    fx.sparks(c, fx.low ? 50 : 140, colour, 22 * power, { white: true, life: 1.1, up: 0.7 });
    fx.sparks(c, fx.low ? 30 : 80, 0xffc070, 9, { life: 3, g: -1.5, drag: 1, size: 0.22, up: 1 });
    fx.sparks(c, fx.low ? 30 : 70, 0xffd080, 30 * power, { white: true, life: 1.8, size: 0.35, g: 14 });
    fx.debris(c, fx.low ? 30 : 70, 20 * power, 'dirt', { up: 1.2, size: 0.3 });
    fx.debris(c, fx.low ? 10 : 30, 16 * power, 'rock', { up: 1.4, size: 0.4 });
    fx.smoke(c, fx.low ? 14 : 34, radius * 0.5);
    fx.smoke(v.set(at.x, g + radius * 0.9, at.z), fx.low ? 6 : 16, radius * 0.7, 0x24201d);
    fx.decal(at.x, at.z, 'scorch', radius * 2.4, undefined, 1, 900);
  }
  function quakeFeel(at: XZ, power: number, reach = 60) {
    const me = d.player();
    const dist = Math.hypot(me.x - at.x, me.z - at.z);
    d.shake(Math.max(0.4, 3.2 * power * (1 - dist / reach)));
    return dist;
  }

  // --- fire: a bolt of flame that bursts into a firestorm ---
  const fireGeo = new THREE.SphereGeometry(1, 20, 14);
  const fireMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff7a1c).multiplyScalar(3), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const fireCoreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff0c0).multiplyScalar(3.5), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  fireMat.opacityNode = fireCoreMat.opacityNode = softEdge;
  type Bolt = { m: THREE.Mesh; core: THREE.Mesh; v: THREE.Vector3; k: number; age: number };
  const bolts: Bolt[] = [];
  let fireCircle: THREE.Object3D | null = null;
  function chargeFire(k: number) {
    const dir = aimFlat(w);
    faceDir(dir);
    const at = hand(v);
    for (let i = 0; i < (fx.low ? 1 : 4); i++) {
      const from = w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(rnd(1, 2.2)).add(at);
      fx.mote(from, v.copy(at).sub(from).multiplyScalar(3), 0.3, 0.2 + k * 0.2, i % 2 ? 0xff7a1c : 0xffd080);
    }
    hum?.set(k);
    d.shake(0.05 + k * 0.2);
  }
  function castFire(k: number, target: THREE.Vector3) {
    if (fireCircle) d.sigils.end(fireCircle);
    fireCircle = null;
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1.4);
    const from = hand(new THREE.Vector3());
    const to = target.clone();
    to.y += 0.5;
    const dir = to.clone().sub(from);
    const len = dir.length();
    dir.normalize();
    faceDir(w.set(dir.x, 0, dir.z).normalize());
    const speed = 38 + 10 * k;
    const vel = dir.multiplyScalar(speed);
    // a little lift so a far shot arcs over and comes down on the spot
    const secs = len / speed;
    vel.y += 0.5 * 9.8 * secs * 0.6;
    const m = new THREE.Mesh(fireGeo, fireMat);
    const core = new THREE.Mesh(fireGeo, fireCoreMat);
    m.position.copy(from);
    core.position.copy(from);
    scene.add(m, core);
    bolts.push({ m, core, v: vel, k, age: 0 });
    d.sigils.spawn(from.clone().addScaledVector(w, 1.2), w, 2.4 + k * 2, 0xff6a1a, 0.6, { sides: 5, spin: 5, bright: 4 });
    fx.flash(from, 0xff7a1c, 40, 0.3);
    spellAudio.roar(0.4, 1);
    spellAudio.whoosh(0.8, 1);
    d.shake(0.5);
  }
  /** Where a fire bolt lands: an inferno, then a ring of fire bursts round it, then the land burns on. */
  function inferno(at: THREE.Vector3, k: number) {
    const r = fireRadius(k);
    const power = 1.3 + 1.3 * k;
    d.wreck.blast(at, r * 0.7, power, { burn: true });
    d.wreck.blaze(at, r, 12 + 8 * k);
    burst(at, r, power, 0xff6a1a);
    // a column of flame climbing out of it
    const g = d.ground(at.x, at.z);
    for (let i = 0; i < (fx.low ? 20 : 60); i++) {
      const a = rnd(0, Math.PI * 2);
      const rr = rnd(0, r * 0.4);
      fx.mote(v.set(at.x + Math.cos(a) * rr, g + rnd(0, 2), at.z + Math.sin(a) * rr), w.set(Math.cos(a) * 2, rnd(8, 22), Math.sin(a) * 2), rnd(0.8, 1.6), rnd(0.8, 1.8), i % 3 ? 0xff6a1a : 0xffc060, -2, 0.6, 0.8);
    }
    d.sigils.spawn(v.set(at.x, groundTop(at.x, at.z, r * 1.3), at.z), UP, r * 2.6, 0xff4a10, 1.4, { sides: 8, spin: -1.2, bright: 3.5 });
    spellAudio.boom(power, near(at));
    spellAudio.roar(power, near(at));
    const dist = quakeFeel(at, power * 0.8);
    if (dist < 30) d.slow(0.25, 0.3);
    d.hitStop(0.06);
    strike((p) => blastFalloff(Math.hypot(p.x - at.x, p.z - at.z), r) > 0, 60 + 80 * k, 10 * power, { x: at.x, z: at.z }, 8 + 6 * k);
    strike((p) => Math.hypot(p.x - at.x, p.z - at.z) < r * 0.45, 30 + 40 * k, 0, { x: at.x, z: at.z });
    // the fire runs outward: a ring of smaller bursts, each leaving flames
    const n = fx.low ? 4 : 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.2, 0.2);
      const rr = r * rnd(0.75, 1.05);
      const p = new THREE.Vector3(at.x + Math.cos(a) * rr, 0, at.z + Math.sin(a) * rr);
      p.y = d.ground(p.x, p.z);
      after(0.12 + i * 0.05, () => {
        d.wreck.blast(p, r * 0.3, 0.8, { burn: true });
        d.wreck.blaze(p, r * 0.35, 8 + 6 * k);
        fx.ball(v.set(p.x, p.y + 1, p.z), 0xff6a1a, 0.4, r * 0.45, 0.5);
        fx.sparks(v, 30, 0xff9a40, 12, { white: true, life: 0.8 });
        fx.smoke(v, 6, r * 0.25);
        strike((q) => Math.hypot(q.x - p.x, q.z - p.z) < r * 0.35, 20, 5, { x: at.x, z: at.z }, 5);
      });
    }
    after(0.18, () => {
      spellAudio.boom(power * 0.7, near(at) * 0.8);
      quakeFeel(at, power * 0.5);
    });
  }

  // --- explosion: circles gather in the sky, then a pillar of light comes down ---
  const pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0);
  const pillarMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc080).multiplyScalar(4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  const pillar = new THREE.Mesh(pillarGeo, pillarMat);
  pillar.visible = false;
  pillar.frustumCulled = false;
  scene.add(pillar);
  let pillarAt = -1;
  function explosion(at: THREE.Vector3) {
    const R = 18;
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 0.8);
    faceDir(aimFlat(w));
    const top = groundTop(at.x, at.z, R);
    const GATHER = 1.5;
    handSigil(0xff3a1a, 2.6, GATHER + 0.4, 6);
    d.sigils.spawn(v.set(at.x, top, at.z), UP, R * 2.2, 0xff3a1a, GATHER + 1.2, { sides: 6, spin: 0.5, bright: 3.4, seed: 1 });
    d.sigils.spawn(v.set(at.x, top + 0.05, at.z), UP, R * 1.4, 0xffffff, GATHER + 1, { sides: 8, spin: -0.8, bright: 2.4, seed: 2 });
    const sky: [number, number, number, number][] = [
      [14, R * 1.8, 0xffffff, 0.7],
      [22, R * 1.5, 0xff3a1a, -0.9],
      [29, R * 1.2, 0xffffff, 1.1],
      [35, R * 0.85, 0xff3a1a, -1.4],
    ];
    sky.forEach(([h, size, col, spin], i) => after(i * 0.16, () => d.sigils.spawn(v.set(at.x, top + h, at.z), UP, size, col, GATHER + 0.9 - i * 0.16, { sides: 5 + i, spin, bright: 3.2, seed: 3 + i })));
    spellAudio.gather(GATHER, Math.max(0.5, near(at)));
    // light drawn up from the land into the circles while they gather
    const gatherEnd = now + GATHER;
    const pull = () => {
      if (now >= gatherEnd) return;
      for (let i = 0; i < (fx.low ? 3 : 10); i++) {
        const a = rnd(0, Math.PI * 2);
        const rr = rnd(2, R);
        const x = at.x + Math.cos(a) * rr;
        const z = at.z + Math.sin(a) * rr;
        fx.mote(v.set(x, d.ground(x, z) + 0.2, z), w.set(-Math.cos(a) * 3, rnd(12, 22), -Math.sin(a) * 3), 1, 0.3, i % 2 ? 0xff5a2a : 0xffffff);
      }
      d.shake(0.15 + 0.4 * (1 - (gatherEnd - now) / GATHER));
      after(0.05, pull);
    };
    pull();
    after(GATHER, () => detonate(at, R));
  }
  function detonate(at: THREE.Vector3, R: number) {
    const power = 3;
    pillar.position.set(at.x, d.ground(at.x, at.z) - 2, at.z);
    pillar.visible = true;
    pillarAt = now;
    d.wreck.blast(at, R, power, { burn: true });
    d.wreck.blaze(at, R * 0.8, 14);
    burst(at, R, power, 0xff5a1a, 0xffffff);
    fx.flash(v.set(at.x, at.y + 20, at.z), 0xffffff, 400, 0.4);
    // a mushroom: smoke climbing and spreading at the top
    for (let i = 0; i < 6; i++)
      after(0.1 + i * 0.12, () => {
        fx.smoke(v.set(at.x + rnd(-3, 3), at.y + 6 + i * 6, at.z + rnd(-3, 3)), fx.low ? 4 : 10, 6 + i * 1.5, i < 3 ? 0x3a2c22 : 0x2a2420);
        fx.ball(v, 0xff5a1a, 2, 6 + i, 0.5);
      });
    // a second ring of blasts tearing the land apart round it
    const n = fx.low ? 5 : 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.25, 0.25);
      const rr = R * rnd(0.8, 1.25);
      const p = new THREE.Vector3(at.x + Math.cos(a) * rr, 0, at.z + Math.sin(a) * rr);
      p.y = d.ground(p.x, p.z);
      after(0.15 + rnd(0, 0.35), () => {
        d.wreck.blast(p, 7, 1.4, { burn: true });
        burst(p, 6, 1, 0xff6a1a);
        strike((q) => Math.hypot(q.x - p.x, q.z - p.z) < 7, 60, 10, { x: at.x, z: at.z }, 8);
      });
    }
    spellAudio.cataclysm(Math.max(0.6, near(at)));
    const dist = quakeFeel(at, power, 110);
    d.slow(0.15, dist < 50 ? 0.6 : 0.35);
    d.hitStop(0.12);
    strike((p) => blastFalloff(Math.hypot(p.x - at.x, p.z - at.z), R * 1.4) > 0, 260, 22, { x: at.x, z: at.z }, 18);
    d.hunt((p) => Math.hypot(p.x - at.x, p.z - at.z) < R * 1.4, 400, { x: at.x, z: at.z });
  }

  // --- singularity: a black hole held open over a place ---
  const haloTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.36, 'rgba(255,255,255,0)');
    grad.addColorStop(0.42, 'rgba(255,255,255,1)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const hole = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), new THREE.MeshBasicMaterial({ color: 0x000000, fog: false }));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: new THREE.Color(0xb46bff).multiplyScalar(4), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false }));
  const disc = new THREE.Mesh(new THREE.RingGeometry(0.2, 1, 96, 1), new THREE.MeshBasicMaterial({ map: haloTex, color: new THREE.Color(0xd08aff).multiplyScalar(3), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide, fog: false }));
  for (const o of [hole, halo, disc]) {
    o.visible = false;
    o.frustumCulled = false;
    scene.add(o);
  }
  let well: { c: THREE.Vector3; foot: THREE.Vector3; until: number; tick: number; drone: ReturnType<typeof spellAudio.storm>; at: number } | null = null;
  function singularity(foot: THREE.Vector3) {
    const c = foot.clone().setY(foot.y + 8);
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1);
    faceDir(aimFlat(w));
    handSigil(0xa06bff, 2.4, 1, 7);
    const life = SPELLS.singularity.lasts!;
    d.sigils.spawn(v.set(foot.x, groundTop(foot.x, foot.z, 16), foot.z), UP, 34, 0x8a4bff, life + 0.6, { sides: 7, spin: 2.4, bright: 3.4, seed: 5 });
    d.sigils.spawn(v.set(c.x, c.y + 4, c.z), UP, 18, 0xc89aff, life + 0.4, { sides: 9, spin: -3, bright: 2.6, seed: 6 });
    well = { c, foot, until: now + life, tick: 0, drone: spellAudio.storm('void'), at: now };
    hole.visible = halo.visible = disc.visible = true;
    fx.flash(c, 0xa06bff, 90, 0.5);
    spellAudio.boom(0.8, near(c));
    d.shake(1);
  }
  function collapse() {
    if (!well) return;
    const { c, foot, drone } = well;
    drone.stop();
    well = null;
    hole.visible = halo.visible = disc.visible = false;
    // everything it held is thrown back out
    d.wreck.blast(foot, 13, 2.4, { burn: false });
    burst(c, 14, 2.2, 0xa06bff, 0xffffff);
    burst(foot, 10, 1.6, 0x8a4bff);
    fx.ring(v.copy(c), 0xd08aff, 1, 60, 0.8);
    spellAudio.cataclysm(Math.max(0.5, near(c)));
    quakeFeel(c, 2.4, 90);
    d.slow(0.2, 0.4);
    strike((p) => Math.hypot(p.x - foot.x, p.z - foot.z) < 18, 160, 24, { x: foot.x, z: foot.z }, 16);
  }
  function stepWell(dt: number) {
    if (!well) return;
    const W = well;
    const age = now - W.at;
    const grow = Math.min(1, age / 0.6);
    const ending = Math.max(0, 1 - (W.until - now) / 0.4);
    const r = 2.6 * grow * (1 - ending * 0.9) * (1 + 0.04 * Math.sin(now * 30));
    hole.position.copy(W.c);
    hole.scale.setScalar(r);
    halo.position.copy(W.c);
    halo.scale.setScalar(r * 5.2);
    disc.position.copy(W.c);
    disc.scale.setScalar(r * 4.2);
    disc.rotation.set(-Math.PI / 2 + 0.35, now * 0.2, 0);
    disc.rotateZ(now * 3);
    const strength = grow * (1 - ending);
    d.wreck.vortex(W.c, W.foot, 30, dt, { pull: 40 * strength, swirl: 18 * strength, lift: 14 * strength, rip: 40 * strength, dig: 0.9 });
    d.enemies.pull(W.foot.x, W.foot.z, 26, 10 * strength, 6, dt);
    W.drone.set(strength);
    // the land drawn into it: streaks of dust and light spiralling in
    for (let i = 0; i < (fx.low ? 3 : 10); i++) {
      const a = rnd(0, Math.PI * 2);
      const rr = rnd(6, 24);
      const x = W.foot.x + Math.cos(a) * rr;
      const z = W.foot.z + Math.sin(a) * rr;
      const from = v.set(x, d.ground(x, z) + rnd(0, 3), z);
      const to = w.copy(W.c).sub(from);
      to.add(new THREE.Vector3(-to.z, 0, to.x).multiplyScalar(0.5)).multiplyScalar(0.9);
      fx.mote(from, to, 1.1, i % 3 ? 0.25 : 0.5, i % 3 ? 0xb46bff : 0x5a4a40, 0, 0, -0.2);
    }
    if (Math.random() < dt * 4) fx.smoke(v.copy(W.foot).setY(W.foot.y + 1), 2, 3, 0x2a2228);
    d.shake(0.2 * strength);
    W.tick -= dt;
    if (W.tick <= 0) {
      W.tick = 0.45;
      strike((p) => Math.hypot(p.x - W.foot.x, p.z - W.foot.z) < 8, 14, 0, { x: W.foot.x, z: W.foot.z }, 5);
      d.hunt((p) => Math.hypot(p.x - W.foot.x, p.z - W.foot.z) < 10, 20, { x: W.foot.x, z: W.foot.z });
    }
    if (now >= W.until) collapse();
  }

  // --- tornado: a whirlwind led about by the aim ---
  const funnelTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d')!;
    for (let i = 0; i < 520; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 128;
      const l = rnd(30, 120);
      g.strokeStyle = `rgba(255,255,255,${rnd(0.1, 0.6)})`;
      g.lineWidth = rnd(1, 4);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + l, y + rnd(-12, 4));
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const funnelGeo = new THREE.CylinderGeometry(1, 0.12, 1, 40, 12, true).translate(0, 0.5, 0);
  const mkFunnel = (c: number, a: number, rep: number, dust: boolean) => {
    const t = funnelTex.clone();
    t.repeat.set(rep, 1.5);
    t.needsUpdate = true;
    const m = new THREE.Mesh(
      funnelGeo,
      dust
        ? new THREE.MeshBasicMaterial({ map: t, alphaMap: t, color: c, opacity: a, transparent: true, depthWrite: false, side: THREE.DoubleSide })
        : new THREE.MeshBasicMaterial({ map: t, color: new THREE.Color(c).multiplyScalar(a), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }),
    );
    m.visible = false;
    m.frustumCulled = false;
    scene.add(m);
    return m;
  };
  const funnels = [mkFunnel(0x4a4038, 0.9, 3, true), mkFunnel(0x6a5c4c, 0.8, 2, true), mkFunnel(0xc8d8e0, 0.22, 4, false)];
  let twister: { p: THREE.Vector3; until: number; at: number; tick: number; wind: ReturnType<typeof spellAudio.storm> } | null = null;
  function tornado(p: THREE.Vector3) {
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1);
    faceDir(aimFlat(w));
    handSigil(0x9fd0d4, 2.2, 1, 6);
    d.sigils.spawn(v.set(p.x, groundTop(p.x, p.z, 10), p.z), UP, 22, 0x9fd0d4, 1.8, { sides: 6, spin: 4, bright: 3 });
    d.sigils.spawn(v.set(p.x, p.y + 34, p.z), UP, 30, 0xdfeff2, 2.2, { sides: 8, spin: -2, bright: 2.2 });
    twister = { p, until: now + SPELLS.tornado.lasts!, at: now, tick: 0, wind: spellAudio.storm('wind') };
    for (const f of funnels) f.visible = true;
    spellAudio.whoosh(0.5, 1);
    d.shake(0.8);
  }
  function stepTwister(dt: number) {
    if (!twister) return;
    const T = twister;
    const age = now - T.at;
    const left = T.until - now;
    const s = Math.min(1, age / 1.2) * Math.min(1, left / 0.8);
    // it wanders after the aim
    const to = aimAt(aim, 70);
    const dx = to.x - T.p.x;
    const dz = to.z - T.p.z;
    const l = Math.hypot(dx, dz);
    if (l > 2) {
      const step = Math.min(l, 7 * dt);
      T.p.x += (dx / l) * step + Math.sin(now * 1.7) * dt * 2;
      T.p.z += (dz / l) * step + Math.cos(now * 1.3) * dt * 2;
    }
    T.p.y = d.ground(T.p.x, T.p.z);
    const H = 40 * s;
    funnels.forEach((f, i) => {
      f.position.set(T.p.x + Math.sin(now * 2 + i) * 0.6, T.p.y - 0.5, T.p.z + Math.cos(now * 2.3 + i) * 0.6);
      f.scale.set((9 - i * 1.5) * Math.max(0.05, s), H + 0.01, (9 - i * 1.5) * Math.max(0.05, s));
      f.rotation.y = now * (5 + i * 1.6) * (i % 2 ? -0.6 : 1);
      const m = f.material as THREE.MeshBasicMaterial;
      m.map!.offset.y = now * (0.4 + i * 0.2);
    });
    const centre = v.set(T.p.x, T.p.y + 10, T.p.z);
    d.wreck.vortex(centre.clone(), T.p, 18, dt, { pull: 26 * s, swirl: 34 * s, lift: 30 * s, rip: 34 * s, dig: 0.45 });
    d.enemies.pull(T.p.x, T.p.z, 14, 7 * s, 12, dt);
    T.wind.set(s * (0.8 + 0.2 * Math.sin(now * 3)));
    // dust whirling round the foot and up the funnel
    for (let i = 0; i < (fx.low ? 3 : 12); i++) {
      const a = rnd(0, Math.PI * 2);
      const rr = rnd(1.5, 6);
      const y = rnd(0, H * 0.8);
      const wr = rr + y * 0.22;
      fx.mote(w.set(T.p.x + Math.cos(a) * wr, T.p.y + y, T.p.z + Math.sin(a) * wr), new THREE.Vector3(-Math.sin(a) * 16, rnd(4, 10), Math.cos(a) * 16), 0.7, rnd(0.4, 1.2), i % 3 ? 0x8a7a68 : 0xb8c8c8, 0, 0.2, 0.6);
    }
    if (Math.random() < dt * 8) fx.smoke(w.set(T.p.x + rnd(-4, 4), T.p.y + 0.5, T.p.z + rnd(-4, 4)), 2, 4, 0x5a5048);
    if (Math.random() < dt * 6) fx.debris(w.set(T.p.x, T.p.y + 0.5, T.p.z), 4, 10, Math.random() < 0.5 ? 'dirt' : 'rock', { up: 2, size: 0.3 });
    const me = d.player();
    d.shake(Math.max(0, 0.35 * s * (1 - Math.hypot(me.x - T.p.x, me.z - T.p.z) / 40)));
    T.tick -= dt;
    if (T.tick <= 0) {
      T.tick = 0.35;
      strike((q) => Math.hypot(q.x - T.p.x, q.z - T.p.z) < 6, 16, 3, { x: T.p.x, z: T.p.z }, 10);
      d.hunt((q) => Math.hypot(q.x - T.p.x, q.z - T.p.z) < 7, 20, { x: T.p.x, z: T.p.z });
    }
    if (left <= 0) {
      T.wind.stop();
      twister = null;
      for (const f of funnels) f.visible = false;
      fx.smoke(w.set(T.p.x, T.p.y + 4, T.p.z), 16, 6, 0x5a5048);
    }
  }

  // --- thunder: the sky darkens over a place, then lightning comes down on it again and again ---
  const segGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).translate(0, 0.5, 0);
  const glowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x6fa0ff).multiplyScalar(4), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const coreMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xf0f6ff).multiplyScalar(8), depthWrite: false, blending: THREE.AdditiveBlending, transparent: true, fog: false });
  type Bolt2 = { glow: THREE.InstancedMesh; core: THREE.InstancedMesh; at: number };
  const bolts2: Bolt2[] = [];
  const segUp = new THREE.Vector3(0, 1, 0);
  /** A jagged path of light from high in the sky down to `to`, with a few forks off it. */
  function boltMesh(to: THREE.Vector3, big: boolean) {
    const pts: THREE.Vector3[] = [];
    const top = new THREE.Vector3(to.x + rnd(-8, 8), to.y + 75, to.z + rnd(-8, 8));
    const N = 16;
    for (let i = 0; i <= N; i++) {
      const k = i / N;
      const p = top.clone().lerp(to, k);
      if (i > 0 && i < N) p.add(new THREE.Vector3(rnd(-1, 1), rnd(-0.3, 0.3), rnd(-1, 1)).multiplyScalar(4.5 * Math.sin(Math.PI * k) + 1));
      pts.push(p);
    }
    const segs: [THREE.Vector3, THREE.Vector3, number][] = [];
    for (let i = 0; i < N; i++) segs.push([pts[i], pts[i + 1], 1]);
    for (let f = 0; f < (big ? 4 : 2); f++) {
      let a = pts[2 + Math.floor(Math.random() * (N - 6))];
      const dir = new THREE.Vector3(rnd(-1, 1), rnd(-1.4, -0.6), rnd(-1, 1)).normalize();
      for (let j = 0; j < 5; j++) {
        const b = a.clone().addScaledVector(dir, rnd(3, 6)).add(new THREE.Vector3(rnd(-1.5, 1.5), 0, rnd(-1.5, 1.5)));
        segs.push([a, b, 0.5 - j * 0.07]);
        a = b;
      }
    }
    const mk = (mat: THREE.Material, w: number) => {
      const m = new THREE.InstancedMesh(segGeo, mat, segs.length);
      m.frustumCulled = false;
      m.renderOrder = 11;
      const q = new THREE.Quaternion();
      const d3 = new THREE.Vector3();
      const M = new THREE.Matrix4();
      segs.forEach(([a, b, t], i) => {
        d3.copy(b).sub(a);
        const len = d3.length();
        q.setFromUnitVectors(segUp, d3.divideScalar(len));
        M.compose(a, q, new THREE.Vector3(w * t, len, w * t));
        m.setMatrixAt(i, M);
      });
      scene.add(m);
      return m;
    };
    const s = big ? 1.6 : 1;
    bolts2.push({ glow: mk(glowMat, 0.7 * s), core: mk(coreMat, 0.14 * s), at: now });
  }
  function stepBolts() {
    for (let i = bolts2.length - 1; i >= 0; i--) {
      const b = bolts2[i];
      const age = now - b.at;
      if (age > 0.45) {
        scene.remove(b.glow, b.core);
        b.glow.dispose();
        b.core.dispose();
        bolts2.splice(i, 1);
        continue;
      }
      // it flickers: on, off, on again, fading
      const on = age < 0.08 || (age > 0.13 && age < 0.2) || (age > 0.26 && Math.random() < 0.6);
      b.glow.visible = b.core.visible = on;
    }
  }
  function lightning(p: THREE.Vector3, big: boolean) {
    const g = d.ground(p.x, p.z);
    const at = new THREE.Vector3(p.x, g, p.z);
    boltMesh(at, big);
    const r = big ? 8 : 4.5;
    d.wreck.blast(at, r, big ? 2.2 : 1.1, { burn: true });
    d.wreck.blaze(at, r * 0.7, 7);
    const c = v.set(at.x, g + 1, at.z);
    fx.flash(c, 0xbfd8ff, big ? 700 : 300, big ? 0.35 : 0.22);
    fx.flash(w.set(at.x, g + 40, at.z), 0xbfd8ff, big ? 400 : 160, 0.2);
    fx.ball(c, 0xbfd8ff, 0.3, r * 0.7, 0.25);
    fx.ring(v.set(at.x, g + 0.2, at.z), 0x9fc4ff, 0.4, r * 3, 0.45);
    fx.sparks(c, fx.low ? 30 : 90, 0xcfe2ff, 22, { white: true, life: 0.6, up: 0.6 });
    fx.sparks(c, fx.low ? 10 : 30, 0xffd080, 8, { life: 1.6, g: -2, drag: 1, size: 0.2 });
    fx.debris(c, fx.low ? 12 : 36, 15, 'dirt', { up: 1.3, size: 0.3 });
    fx.smoke(c, fx.low ? 6 : 16, r * 0.45, 0x3a3632);
    fx.decal(at.x, at.z, 'scorch', r * 2.2, undefined, 1, 900);
    spellAudio.thunder(near(at), big);
    quakeFeel(at, big ? 2 : 1, 70);
    d.hitStop(big ? 0.1 : 0.04);
    strike((q) => Math.hypot(q.x - at.x, q.z - at.z) < r * 1.3, big ? 150 : 70, 8, { x: at.x, z: at.z }, big ? 12 : 7, 1.4);
  }
  function thunder(at: THREE.Vector3) {
    const R = SPELLS.thunder.aim! / 2;
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 0.9);
    handSigil(0x9fc4ff, 2.4, 1.2, 6);
    d.sigils.spawn(v.set(at.x, groundTop(at.x, at.z, R), at.z), UP, R * 2.4, 0x9fc4ff, 3.6, { sides: 6, spin: 1, bright: 3, seed: 9 });
    d.sigils.spawn(v.set(at.x, at.y + 42, at.z), UP, R * 3.4, 0xbfd8ff, 3.6, { sides: 8, spin: -0.6, bright: 2.4, seed: 10 });
    // the storm gathers: dark cloud over the spot
    for (let i = 0; i < (fx.low ? 8 : 22); i++)
      fx.smoke(v.set(at.x + rnd(-R, R) * 1.6, at.y + rnd(34, 44), at.z + rnd(-R, R) * 1.6), 1, rnd(9, 15), 0x1c1e24);
    spellAudio.thunder(0.35, false);
    d.shake(0.4);
    after(0.6, () => lightning(at, true));
    const n = fx.low ? 6 : 10;
    for (let i = 0; i < n; i++)
      after(0.85 + i * rnd(0.14, 0.24), () => {
        // the lightning seeks out foes under the storm; otherwise it falls anywhere in it
        const foes = live().filter((e) => Math.hypot(e.x - at.x, e.z - at.z) < R * 1.3);
        const f = foes.length && Math.random() < 0.7 ? foes[Math.floor(Math.random() * foes.length)] : null;
        const a = rnd(0, Math.PI * 2);
        const rr = Math.sqrt(Math.random()) * R;
        lightning(f ? new THREE.Vector3(f.x, 0, f.z) : new THREE.Vector3(at.x + Math.cos(a) * rr, 0, at.z + Math.sin(a) * rr), false);
      });
    after(0.9 + n * 0.22, () => lightning(at, true));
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
    d.wreck.slice(chest(new THREE.Vector3()), dir, 30, 1.2, p.y + rnd(1.2, 2.6));
    fx.slash(chest(new THREE.Vector3()).addScaledVector(dir, 14), dir, edge, 0xff3b4a, 9, 0.3, 30, 0.3);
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
    for (let i = 0; i < 22; i++) cuts.push({ at: now + i * 0.06, p: new THREE.Vector3(), dir: dir.clone().applyAxisAngle(UP, rnd(-0.12, 0.12)), flown: 0, hit: new Set(), launched: false });
    const swings = [['Sword_Slash1', 'Punch_Jab'], ['Sword_Slash3', 'Punch_Cross']];
    for (let i = 0; i < 4; i++) setTimeout(() => play(swings[i % 2], 2.6), i * 210);
    void p;
  }
  const SHEAR_RANGE = 34;
  const SHEAR_SPEED = 48;

  // --- eclipse: two stars pulled together, the violet orb they make ---
  const orbGeo = new THREE.SphereGeometry(1, 24, 16);
  const mkOrb = (c: number) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(2.4), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    mat.opacityNode = softEdge;
    const m = new THREE.Mesh(orbGeo, mat);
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
    shot = { p: start, dir, r: 1.6 + 2.4 * k, flown: 0, power, hit: new Set(), trail: 0 };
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
      d.wreck.quake(at, 11);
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
      if (SPELLS[id].hold || SPELLS[id].aim) {
        if (holding.has(id)) return;
        holding.set(id, now);
        override = 'Spell_Simple_Idle_Loop';
        play(['Spell_Simple_Enter'], 1.4);
        if (SPELLS[id].aim) placeMark(id);
        if (SPELLS[id].hold) {
          hum?.stop();
          hum = spellAudio.charge();
        }
        if (id === 'fire') fireCircle = handSigil(0xff6a1a, 1.6, 600, 5);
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
      const k = SPELLS[id].hold ? chargeOf(now - from, SPELLS[id].hold!) : 1;
      cd = startCooldown(cd, id, now);
      hum?.stop();
      hum = null;
      override = null;
      const mk = marks.get(id);
      marks.delete(id);
      if (mk) d.sigils.end(mk.m);
      const at = mk?.at ?? aimAt(new THREE.Vector3(), REACH[id] ?? 60);
      if (id === 'fire') castFire(k, at);
      else if (id === 'eclipse') fireEclipse(k);
      else if (id === 'explosion') explosion(at);
      else if (id === 'singularity') singularity(at);
      else if (id === 'tornado') tornado(at);
      else if (id === 'thunder') thunder(at);
    },
    /** Drop anything being held (hurt, rolled, died). */
    cancel() {
      hum?.stop();
      hum = null;
      if (holding.has('eclipse')) red.visible = blue.visible = false;
      if (fireCircle) d.sigils.end(fireCircle);
      fireCircle = null;
      dropMarks();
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
    holding: (id: SpellId) => (!holding.has(id) ? -1 : SPELLS[id].hold ? chargeOf(now - holding.get(id)!, SPELLS[id].hold!) : 0),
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

      // timed beats
      for (let i = beats.length - 1; i >= 0; i--) {
        if (now < beats[i].at) continue;
        const b = beats[i];
        beats.splice(i, 1);
        b.fn();
      }

      // held spells charge; aimed ones show where they will land
      moveMarks();
      const fireHeld = holding.get('fire');
      if (fireHeld !== undefined) chargeFire(chargeOf(now - fireHeld, SPELLS.fire.hold!));
      const ecl = holding.get('eclipse');
      if (ecl !== undefined) chargeEclipse(chargeOf(now - ecl, SPELLS.eclipse.hold!));

      // fire bolts fly, trailing flame, and burst where they strike
      for (let i = bolts.length - 1; i >= 0; i--) {
        const B = bolts[i];
        B.age += dt;
        B.v.y -= 9.8 * 0.6 * dt;
        B.m.position.addScaledVector(B.v, dt);
        B.core.position.copy(B.m.position);
        const r = 0.5 + 0.5 * B.k;
        B.m.scale.setScalar(r * (1 + 0.15 * Math.sin(now * 45)));
        B.core.scale.setScalar(r * 0.5);
        for (let j = 0; j < (fx.low ? 2 : 6); j++) fx.mote(v.copy(B.m.position).add(w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(r * 0.6)), w.copy(B.v).multiplyScalar(-0.12).add(v.set(rnd(-1, 1), rnd(0, 2), rnd(-1, 1))), rnd(0.25, 0.5), r * rnd(0.6, 1.2), j % 3 ? 0xff6a1a : 0xffd080, -1, 1, 1.2);
        if (Math.random() < 0.4) fx.smoke(B.m.position, 1, r * 1.2, 0x2a2420);
        const b = B.m.position;
        const foe = live().find((e) => Math.hypot(e.x - b.x, e.z - b.z) < 1.2 + r && b.y < d.ground(e.x, e.z) + d.enemies.heightOf(e.kind) + 0.5);
        const hitGround = b.y <= d.ground(b.x, b.z) + 0.2;
        if (foe || hitGround || B.age > 4) {
          const at = new THREE.Vector3(b.x, d.ground(b.x, b.z), b.z);
          scene.remove(B.m, B.core);
          bolts.splice(i, 1);
          inferno(at, B.k);
        }
      }

      stepWell(dt);
      stepTwister(dt);
      stepBolts();
      if (pillar.visible) {
        const k = (now - pillarAt) / 1.1;
        if (k >= 1) pillar.visible = false;
        else {
          const r = k < 0.12 ? 2 + 80 * k : 11.6 * (1 - (k - 0.12) / 0.88) ** 0.6;
          pillar.scale.set(r, 220, r);
          pillarMat.color.setHex(0xffc080).multiplyScalar(5 * (1 - k));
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
          d.wreck.blast(b, 3, 0.45, { ice: true, burn: false });
          fx.decal(b.x, b.z, 'frost', 5);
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
        d.wreck.slice(new THREE.Vector3(from.x, c.p.y, from.z), c.dir, step + 0.6, 1.3, c.p.y, i % 3 === 0);
        if (c.flown >= SHEAR_RANGE) cuts.splice(i, 1);
      }

      // the violet orb tears through everything on its line
      if (shot) {
        const s = shot;
        const step = 34 * dt;
        const from = { x: s.p.x, z: s.p.z };
        s.p.addScaledVector(s.dir, step);
        s.flown += step;
        d.wreck.tear(new THREE.Vector3(from.x, 0, from.z), s.p, s.r * 0.9, 1.4 + 1.6 * (s.power - 0.5));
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
          d.wreck.plough(v.set(s.p.x, g + 0.2, s.p.z), s.dir, s.power);
          fx.debris(v, 8, 10, 'dirt', { up: 1.3, size: 0.25 });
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
        if (s.flown > 110) {
          d.wreck.blast(s.p, s.r * 3.2, 1.6);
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
      for (const b of bolts) scene.remove(b.m, b.core);
      well?.drone.stop();
      twister?.wind.stop();
      scene.remove(pillar, hole, halo, disc, ...funnels);
      for (const b of bolts2) scene.remove(b.glow, b.core);
      dropMarks();
      for (const L of lances) scene.remove(L.m);
      for (const id of [...ice.keys()]) thaw(id, false);
      scene.remove(red, blue, violet, violetCore);
      if (auraLight) scene.remove(auraLight);
    },
  };
  return api;
}

export type Caster = ReturnType<typeof createCaster>;
