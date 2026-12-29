import * as THREE from 'three/webgpu';
import type { Character } from '../characters/character';
import type { Enemy } from './combat';
import type { Foes } from './rivals';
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
  severCuts,
  SEVER_CUTS,
  shatterBonus,
  startCooldown,
  type Cooldowns,
  type Forms,
  type SpellId,
} from './spells';
import { softEdge, swingTex, type SpellFx } from './spellFx';
import type { Destruction } from './destruction';
import type { Sigils } from './sigils';
import { spellAudio as sounds } from './spellAudio';
import { gltfLoader } from '../engine/gltf';

type XZ = { x: number; z: number };

export type CasterDeps = {
  scene: THREE.Scene;
  fx: SpellFx;
  /** The world coming apart: craters, felled and burning trees, broken houses, flying earth. */
  wreck: Destruction;
  /** Magic circles: on the ground, in the sky, before the hand. */
  sigils: Sigils;
  /** The HUD layer: screen-wide flashes and the storm's darkness are laid just under it. */
  screen?: HTMLElement;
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
  enemies: Foes;
  /** The same blow on game animals; true if any was struck. */
  hunt: (test: (p: XZ) => boolean, dmg: number, from: XZ) => boolean;
  shake: (n: number) => void;
  hitStop: (secs: number) => void;
  /** Slow the fight down to `scale` for `secs` of real time. */
  slow: (scale: number, secs: number) => void;
  landed: (n: number) => void;
  toast: (s: string) => void;
  /** Tells the other players of a duel what this caster does with each spell key. */
  cast?: (act: 'press' | 'release' | 'cancel', id: SpellId | null) => void;
  /** Set when replaying another player's spells: where this player is, and a shake felt from there. */
  onlooker?: { at: () => XZ; quake: (n: number) => void };
};

const UP = new THREE.Vector3(0, 1, 0);
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function createCaster(d: CasterDeps) {
  const { fx, scene } = d;
  const ear = () => d.onlooker?.at() ?? d.player();
  const HUSHED: (keyof typeof sounds)[] = ['whoosh', 'slice', 'toss', 'surge', 'gather', 'storm', 'charge'];
  /** Another player's hand and body sounds are only heard close by; blasts carry on their own. */
  const spellAudio = !d.onlooker
    ? sounds
    : new Proxy(sounds, {
        get(all, name: keyof typeof sounds) {
          const p = d.player();
          const far = HUSHED.includes(name) && Math.hypot(p.x - ear().x, p.z - ear().z) > 45;
          return far ? () => ({ set() {}, stop() {} }) : all[name];
        },
      });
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
    const me = ear();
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
  const camFwd = new THREE.Vector3();
  const aimAt = (out: THREE.Vector3, max: number, min = 8) => {
    const p = d.player();
    d.aimPoint(out);
    // looking down at your own feet: the circle still starts in front of you, the way you face
    if (Math.hypot(out.x - p.x, out.z - p.z) < min) {
      d.camera.getWorldDirection(camFwd).setY(0);
      if (camFwd.lengthSq() < 1e-4) camFwd.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
      camFwd.normalize();
      out.set(p.x + camFwd.x * min, 0, p.z + camFwd.z * min);
    }
    const q = dropPoint(p, out, min, max);
    return out.set(q.x, d.ground(q.x, q.z), q.z);
  };
  /** Nearest a circle of `size` may sit: its edge clear of the caster's feet. */
  const keepOff = (size: number) => Math.max(6, size / 2 + 3);
  const REACH: Partial<Record<SpellId, number>> = { fire: 190, explosion: 190, singularity: 190, tornado: 190, thunder: 190 };
  /** Markers on the ground showing where each held, aimed spell will come down. */
  const marks = new Map<SpellId, { m: THREE.Object3D; at: THREE.Vector3 }>();
  const markSize = (id: SpellId) => {
    const held = holding.get(id);
    return id === 'fire' && held !== undefined ? fireRadius(chargeOf(now - held, SPELLS.fire.hold!)) * 2 : SPELLS[id].aim!;
  };
  function placeMark(id: SpellId) {
    const at = aimAt(new THREE.Vector3(), REACH[id]!, keepOff(markSize(id)));
    const m = d.sigils.spawn(at, UP, SPELLS[id].aim!, SPELLS[id].colour, 600, { sides: 6, spin: 1.4, bright: 2.2, seed: 4 });
    marks.set(id, { m, at });
  }
  /** Lay a circle on the slope right under its centre (not tipped by a bank or dip near its edge), lifted just clear of the highest bump. */
  const slopeN = new THREE.Vector3();
  function layOnGround(m: THREE.Object3D, at: THREE.Vector3, size: number) {
    const s = Math.min(2, Math.max(1, size * 0.1));
    const hx = (d.ground(at.x + s, at.z) - d.ground(at.x - s, at.z)) / (2 * s);
    const hz = (d.ground(at.x, at.z + s) - d.ground(at.x, at.z - s)) / (2 * s);
    slopeN.set(-hx, 1, -hz).normalize();
    const g = d.ground(at.x, at.z);
    let lift = 0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dx = Math.cos(a) * size * 0.45;
      const dz = Math.sin(a) * size * 0.45;
      lift = Math.max(lift, d.ground(at.x + dx, at.z + dz) - (g + hx * dx + hz * dz));
    }
    m.position.set(at.x, g + Math.min(lift, 3) + 0.15, at.z);
    d.sigils.lay(m, slopeN);
  }
  /**
   * A tower of circles over a spot: the top one biggest, each one below it smaller, every one centred
   * right over the one on the ground. `layers` from the top down: [height above ground, colour, spin].
   * Built from the ground up.
   */
  function tower(at: THREE.Vector3, top: number, layers: [number, number, number][], life: number, gap = 0.14, seed = 1) {
    const g = groundTop(at.x, at.z, top * 0.3);
    const n = layers.length;
    layers.forEach(([h, colour, spin], i) => {
      const size = top * (1 - (0.6 * i) / Math.max(1, n - 1));
      after((n - 1 - i) * gap, () => {
        const m = d.sigils.spawn(v.set(at.x, g + h + 0.1, at.z), UP, size, colour, life - (n - 1 - i) * gap, { sides: 5 + ((i + seed) % 4), spin, bright: 3, seed: seed + i });
        d.sigils.lay(m, UP);
      });
    });
  }
  function moveMarks() {
    for (const [id, mk] of marks) {
      const size = markSize(id);
      aimAt(mk.at, REACH[id]!, keepOff(size));
      layOnGround(mk.m, mk.at, size);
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
    fx.decal(at.x, at.z, 'scorch', radius * 2.4, undefined, 1, 330);
  }
  function quakeFeel(at: XZ, power: number, reach = 60) {
    const me = ear();
    const dist = Math.hypot(me.x - at.x, me.z - at.z);
    (d.onlooker?.quake ?? d.shake)(Math.max(0.4, 3.2 * power * (1 - dist / reach)));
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
    // where it will land, marked until it does
    layOnGround(d.sigils.spawn(target, UP, fireRadius(k) * 2, 0xff6a1a, secs + 0.35, { sides: 6, spin: -4, bright: 3, seed: 2 }), target, fireRadius(k) * 2);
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
    const R = SPELLS.explosion.aim! / 2;
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 0.8);
    faceDir(aimFlat(w));
    const GATHER = 1.5;
    handSigil(0xff3a1a, 2.6, GATHER + 0.4, 6);
    tower(at, R * 1.3, [[34, 0xff3a1a, 0.6], [26, 0xffffff, -0.8], [18, 0xff3a1a, 1], [10, 0xffffff, -1.3], [0, 0xff3a1a, 0.5]], GATHER + 1.1, 0.14, 1);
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
    burst(at, R * 1.6, power, 0xff5a1a, 0xffffff);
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
      const rr = R * rnd(1.1, 1.7);
      const p = new THREE.Vector3(at.x + Math.cos(a) * rr, 0, at.z + Math.sin(a) * rr);
      p.y = d.ground(p.x, p.z);
      after(0.15 + rnd(0, 0.35), () => {
        d.wreck.blast(p, 7, 1.4, { burn: true });
        burst(p, 9, 1.3, 0xff6a1a);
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
    tower(foot, SPELLS.singularity.aim! * 1.1, [[c.y - foot.y + 5, 0xc89aff, -2.4], [c.y - foot.y - 2, 0x8a4bff, 2], [0, 0x8a4bff, 2.4]], life + 0.5, 0.12, 5);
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
  // the body of the funnel is solid cloud: streaked light and dark all over, nowhere see-through
  const cloudTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 128;
    const g = c.getContext('2d')!;
    g.fillStyle = '#8c857a';
    g.fillRect(0, 0, 256, 128);
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 128;
      const l = rnd(30, 140);
      const v = Math.round(rnd(70, 200));
      g.strokeStyle = `rgba(${v},${v - 6},${v - 14},${rnd(0.15, 0.55)})`;
      g.lineWidth = rnd(1, 6);
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + l, y + rnd(-14, 4));
      g.stroke();
      // wrap the streak round so the seam does not show
      g.beginPath();
      g.moveTo(x - 256, y);
      g.lineTo(x - 256 + l, y + rnd(-14, 4));
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  // the funnel: a modelled tornado ("Tornado" by Ryan Eady Jr, CC BY 4.0, see docs/models.md), made a
  // unit tall and stood on its foot, playing its own spin, recoloured as cloud and dust
  const funnel = new THREE.Group();
  funnel.visible = false;
  scene.add(funnel);
  let funnelMixer: THREE.AnimationMixer | null = null;
  const funnelSpin: THREE.Mesh[] = [];
  void gltfLoader()
    .loadAsync('/models/fx/tornado/scene.gltf')
    .then((gltf) => {
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      root.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
      const unit = new THREE.Group();
      unit.scale.setScalar(1 / size.y);
      unit.add(root);
      funnel.add(unit);
      const tints = [0xf2ece2, 0xe2dacd, 0xfaf5ec];
      let i = 0;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        const map = cloudTex.clone();
        map.repeat.set(2, 3);
        map.needsUpdate = true;
        // lit from inside a little too: a storm cloud is never black on its shadow side
        m.material = new THREE.MeshStandardMaterial({ map, color: tints[i++ % tints.length], emissive: 0x4a443c, emissiveMap: map, roughness: 1, metalness: 0, side: THREE.DoubleSide });
        m.castShadow = !fx.low;
        m.frustumCulled = false;
        funnelSpin.push(m);
      });
      funnelMixer = new THREE.AnimationMixer(root);
      for (const clip of gltf.animations) funnelMixer.clipAction(clip).play();
    })
    .catch(() => {});
  let twister: { p: THREE.Vector3; until: number; at: number; tick: number; wind: ReturnType<typeof spellAudio.storm> } | null = null;
  function tornado(p: THREE.Vector3) {
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 1);
    faceDir(aimFlat(w));
    handSigil(0x9fd0d4, 2.2, 1, 6);
    tower(p, 24, [[34, 0xdfeff2, -2], [20, 0x9fd0d4, 3], [0, 0x9fd0d4, 4]], 2.2, 0.12, 3);
    twister = { p, until: now + SPELLS.tornado.lasts!, at: now, tick: 0, wind: spellAudio.storm('wind') };
    funnel.visible = true;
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
    const to = aimAt(aim, 190);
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
    // it rises out of the ground, spins, and its top leans and swings about as it goes
    funnel.position.set(T.p.x, T.p.y - 0.5, T.p.z);
    funnel.scale.set(H * 0.9 * Math.max(0.15, s), H + 0.01, H * 0.9 * Math.max(0.15, s));
    funnel.rotation.set(Math.sin(now * 0.9) * 0.12, now * 2.4, Math.cos(now * 0.7) * 0.12);
    funnelMixer?.update(dt);
    funnelSpin.forEach((m, i) => {
      const map = (m.material as THREE.MeshStandardMaterial).map!;
      map.offset.set(now * (0.6 + i * 0.2) * (i % 2 ? -1 : 1), now * 0.35);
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
    if (Math.random() < dt * 2.5) fx.smoke(w.set(T.p.x + rnd(-3, 3), T.p.y + 0.3, T.p.z + rnd(-3, 3)), 1, 3, 0x6a6052);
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
      funnel.visible = false;
      fx.smoke(w.set(T.p.x, T.p.y + 4, T.p.z), 16, 6, 0x5a5048);
    }
  }

  // --- thunder: the sky goes dark over a place, then lightning tears down into it again and again ---
  /** Across a ribbon of lightning: a hair-thin white-hot core and a wide soft glow round it. */
  const strokeTex = (() => {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 4;
    const g = c.getContext('2d')!;
    const img = g.createImageData(128, 4);
    for (let x = 0; x < 128; x++) {
      const u = Math.abs(x / 127 - 0.5) * 2;
      const core = Math.exp(-((u / 0.05) ** 2));
      const glow = Math.exp(-u * 5) * 0.55 + Math.exp(-u * 14) * 0.6;
      const a = Math.min(1, core + glow);
      const w = Math.min(1, core * 1.2);
      for (let y = 0; y < 4; y++) {
        const o = (y * 128 + x) * 4;
        img.data[o] = 255 * (0.55 + 0.45 * w);
        img.data[o + 1] = 255 * (0.62 + 0.38 * w);
        img.data[o + 2] = 255;
        img.data[o + 3] = 255 * a;
      }
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  /** A crooked path from a to b: halved again and again, each middle knocked sideways. */
  function crooked(a: THREE.Vector3, b: THREE.Vector3, depth: number, rough: number) {
    let pts = [a.clone(), b.clone()];
    const side = new THREE.Vector3();
    const along = new THREE.Vector3();
    for (let it = 0; it < depth; it++) {
      const next: THREE.Vector3[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i];
        const q = pts[i + 1];
        along.copy(q).sub(p);
        const len = along.length();
        side.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).projectOnPlane(along.normalize()).normalize();
        next.push(p, p.clone().lerp(q, rnd(0.4, 0.6)).addScaledVector(side, len * rough * rnd(-1, 1)));
      }
      next.push(pts[pts.length - 1]);
      pts = next;
    }
    return pts;
  }
  type Strand = { pts: THREE.Vector3[]; w: number; taper: number };
  type Bolt2 = { m: THREE.Mesh; mat: THREE.MeshBasicMaterial; at: number; trunk: number; big: boolean; k: number };
  const bolts2: Bolt2[] = [];
  /** How bright a bolt is `age` seconds after its leader starts: a few return strokes, flickering out. */
  const strokeLight = (age: number) => {
    const keys: [number, number][] = [[0, 0.25], [0.07, 0.3], [0.075, 1], [0.11, 0.12], [0.15, 0.95], [0.19, 0.08], [0.24, 0.75], [0.28, 0.05], [0.34, 0.55], [0.6, 0]];
    for (let i = 0; i < keys.length - 1; i++)
      if (age < keys[i + 1][0]) return keys[i][1] + ((keys[i + 1][1] - keys[i][1]) * (age - keys[i][0])) / (keys[i + 1][0] - keys[i][0]);
    return 0;
  };
  function boltMesh(to: THREE.Vector3, big: boolean) {
    const top = new THREE.Vector3(to.x + rnd(-14, 14), to.y + rnd(90, 120), to.z + rnd(-14, 14));
    const main = crooked(top, to, big ? 7 : 6, 0.2);
    const W = big ? 3.2 : 2;
    const strands: Strand[] = [{ pts: main, w: W, taper: 0.3 }];
    const forks = big ? 12 : 6;
    for (let f = 0; f < forks; f++) {
      const i = Math.floor(rnd(0.05, 0.8) * (main.length - 1));
      const from = main[i];
      const dir = new THREE.Vector3(rnd(-1, 1), rnd(-1.6, -0.3), rnd(-1, 1)).normalize();
      const pts = crooked(from, from.clone().addScaledVector(dir, rnd(10, 34)), 4, 0.25);
      strands.push({ pts, w: W * rnd(0.35, 0.55), taper: 0.95 });
      if (Math.random() < 0.5) {
        const j = Math.floor(rnd(0.2, 0.7) * (pts.length - 1));
        const d2 = dir.clone().add(new THREE.Vector3(rnd(-0.8, 0.8), rnd(-0.4, 0.2), rnd(-0.8, 0.8))).normalize();
        strands.push({ pts: crooked(pts[j], pts[j].clone().addScaledVector(d2, rnd(5, 14)), 3, 0.3), w: W * 0.25, taper: 0.95 });
      }
    }
    // ribbons turned to face the camera
    const cam = d.camera.position;
    const pos: number[] = [];
    const uv: number[] = [];
    const dir = new THREE.Vector3();
    const toCam = new THREE.Vector3();
    const side = new THREE.Vector3();
    let trunk = 0;
    strands.forEach((s, si) => {
      const n = s.pts.length - 1;
      for (let i = 0; i < n; i++) {
        const a = s.pts[i];
        const b = s.pts[i + 1];
        dir.copy(b).sub(a);
        toCam.copy(cam).sub(a);
        side.crossVectors(dir, toCam).normalize();
        const wa = s.w * (1 - s.taper * (i / n));
        const wb = s.w * (1 - s.taper * ((i + 1) / n));
        const a0 = a.clone().addScaledVector(side, -wa);
        const a1 = a.clone().addScaledVector(side, wa);
        const b0 = b.clone().addScaledVector(side, -wb);
        const b1 = b.clone().addScaledVector(side, wb);
        for (const p of [a0, a1, b1, a0, b1, b0]) pos.push(p.x, p.y, p.z);
        uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
      }
      if (si === 0) trunk = pos.length / 3;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({ map: strokeTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 11;
    scene.add(m);
    bolts2.push({ m, mat, at: now, trunk, big, k: 0 });
  }

  // the sky going dark, and the white of each stroke over everything
  const host = d.screen?.parentElement ?? null;
  const veil = (css: string) => {
    const el = document.createElement('div');
    el.style.cssText = `position:absolute;inset:0;pointer-events:none;opacity:0;${css}`;
    if (host && d.screen) host.insertBefore(el, d.screen);
    return el;
  };
  const gloom = veil('background:radial-gradient(ellipse at 50% 35%, rgba(18,22,38,0.35), rgba(4,5,10,0.85));');
  const glare = veil('background:#e6edff;mix-blend-mode:screen;');
  let gloomUntil = -1;
  let gloomV = 0;
  function stepBolts(dt: number) {
    let lit = 0;
    for (let i = bolts2.length - 1; i >= 0; i--) {
      const b = bolts2[i];
      const age = now - b.at;
      if (age > 0.6) {
        scene.remove(b.m);
        b.m.geometry.dispose();
        b.mat.dispose();
        bolts2.splice(i, 1);
        continue;
      }
      const geo = b.m.geometry;
      const all = geo.getAttribute('position').count;
      // the leader feels its way down first, faint; then the whole tree lights at once
      if (age < 0.07) geo.setDrawRange(0, Math.floor((b.trunk * (age / 0.07)) / 6) * 6);
      else geo.setDrawRange(0, all);
      b.k = strokeLight(age) * (0.85 + Math.random() * 0.3);
      b.mat.color.setRGB(0.75, 0.82, 1).multiplyScalar((age < 0.07 ? 2 : 14) * b.k);
      lit = Math.max(lit, age < 0.07 ? 0 : b.k * (b.big ? 0.8 : 0.45));
    }
    glare.style.opacity = lit.toFixed(3);
    gloomV += ((now < gloomUntil ? 1 : 0) - gloomV) * Math.min(1, dt * (now < gloomUntil ? 2.5 : 0.8));
    gloom.style.opacity = (gloomV * (1 - lit * 0.8)).toFixed(3);
  }
  function lightning(p: THREE.Vector3, big: boolean) {
    const g = d.ground(p.x, p.z);
    const at = new THREE.Vector3(p.x, g, p.z);
    boltMesh(at, big);
    // the strike lands as the return stroke lights, a breath after the leader starts down
    after(0.075, () => {
      const r = big ? 9 : 5;
      d.wreck.blast(at, r, big ? 2.6 : 1.3, { burn: true });
      d.wreck.blaze(at, r * 0.7, 8);
      const c = v.set(at.x, g + 1, at.z);
      fx.flash(c, 0xc8dcff, big ? 1400 : 600, big ? 0.5 : 0.3);
      fx.flash(w.set(at.x, g + 60, at.z), 0xc8dcff, big ? 900 : 400, 0.35);
      fx.ball(c, 0xd8e6ff, 0.3, r * 0.6, 0.18);
      fx.ring(v.set(at.x, g + 0.2, at.z), 0xbfd4ff, 0.4, r * 3.4, 0.35);
      fx.sparks(c, fx.low ? 40 : 140, 0xdfeaff, 30, { white: true, life: 0.45, up: 0.5, size: 0.18 });
      fx.sparks(c, fx.low ? 14 : 50, 0xffd890, 10, { life: 2, g: -2, drag: 1, size: 0.16 });
      fx.debris(c, fx.low ? 14 : 44, 18, 'dirt', { up: 1.4, size: 0.3 });
      fx.smoke(c, fx.low ? 8 : 22, r * 0.5, 0x2e2b29);
      fx.decal(at.x, at.z, 'scorch', r * 2.2, undefined, 1, 330);
      // electricity left crawling over the ground for a moment
      for (let i = 0; i < (fx.low ? 2 : 5); i++)
        after(rnd(0.02, 0.35), () => fx.slash(v.set(at.x + rnd(-r, r) * 0.5, g + 0.3, at.z + rnd(-r, r) * 0.5), w.set(rnd(-1, 1), 0, rnd(-1, 1)).normalize(), UP, 0xcfe0ff, rnd(1.5, 3.5), 0.08, 0, 0.1));
      spellAudio.thunder(near(at), big);
      quakeFeel(at, big ? 2.4 : 1.2, 80);
      d.hitStop(big ? 0.12 : 0.05);
      if (big) d.slow(0.3, 0.2);
      strike((q) => Math.hypot(q.x - at.x, q.z - at.z) < r * 1.3, big ? 170 : 75, 8, { x: at.x, z: at.z }, big ? 12 : 7, 1.4);
    });
  }
  function thunder(at: THREE.Vector3) {
    const R = SPELLS.thunder.aim! / 2;
    play(['Spell_Simple_Shoot', 'Punch_Cross'], 0.9);
    handSigil(0x9fc4ff, 2.4, 1.2, 6);
    const n = fx.low ? 6 : 11;
    const total = 1.2 + n * 0.2 + 0.6;
    tower(at, R * 1.3, [[28, 0xdfe8ff, -0.6], [21, 0x8fb4ff, 0.8], [14, 0xdfe8ff, -1], [7, 0x8fb4ff, 1.2], [0, 0x8fb4ff, 0.8]], total + 0.6, 0.12, 9);
    gloomUntil = now + total;
    // a low ceiling of black cloud rolls in over the spot
    for (let i = 0; i < (fx.low ? 10 : 30); i++)
      after(rnd(0, 0.6), () => fx.smoke(v.set(at.x + rnd(-1, 1) * R * 2.2, at.y + rnd(30, 42), at.z + rnd(-1, 1) * R * 2.2), 1, rnd(12, 22), 0x0e1016));
    // far-off grumbling and sheet lightning inside the cloud before the first strike
    spellAudio.thunder(0.25, false);
    for (let i = 0; i < 3; i++) after(0.2 + i * 0.25, () => fx.flash(v.set(at.x + rnd(-R, R), at.y + 38, at.z + rnd(-R, R)), 0x9fb8ff, 200, 0.15));
    d.shake(0.5);
    after(1.1, () => lightning(at, true));
    for (let i = 0; i < n; i++)
      after(1.4 + i * rnd(0.12, 0.26), () => {
        // the lightning seeks out foes under the storm; otherwise it falls anywhere in it
        const foes = live().filter((e) => Math.hypot(e.x - at.x, e.z - at.z) < R * 1.3);
        const f = foes.length && Math.random() < 0.7 ? foes[Math.floor(Math.random() * foes.length)] : null;
        const a = rnd(0, Math.PI * 2);
        const rr = Math.sqrt(Math.random()) * R;
        lightning(f ? new THREE.Vector3(f.x, 0, f.z) : new THREE.Vector3(at.x + Math.cos(a) * rr, 0, at.z + Math.sin(a) * rr), Math.random() < 0.2);
      });
    after(total - 0.4, () => lightning(at, true));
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

  // --- sever: held, ten cuts gather round the hero one by one, then all fly at once ---
  const bladeGeo = new THREE.PlaneGeometry(2.2, 0.55);
  const bladeMat = new THREE.MeshBasicMaterial({ map: swingTex(), color: new THREE.Color(2.4, 2.4, 2.4), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const blades = Array.from({ length: SEVER_CUTS }, () => {
    const m = new THREE.Mesh(bladeGeo, bladeMat);
    m.visible = false;
    scene.add(m);
    return m;
  });
  let severShown = 0;
  const hideBlades = () => {
    for (const b of blades) b.visible = false;
    severShown = 0;
  };
  function chargeSever(k: number) {
    const p = d.player();
    const dir = aimFlat(w);
    faceDir(dir);
    const n = severCuts(k);
    const c = chest(new THREE.Vector3());
    for (let i = 0; i < SEVER_CUTS; i++) {
      const b = blades[i];
      b.visible = i < n;
      if (!b.visible) continue;
      // a fan of blades behind the shoulders, each turning slowly on its own tilt
      const a = Math.PI + (i / (SEVER_CUTS - 1) - 0.5) * 2.6 + Math.atan2(dir.x, dir.z);
      b.position.set(c.x + Math.sin(a) * 1.3, p.y + 0.9 + (i % 3) * 0.45 + Math.sin(now * 3 + i) * 0.06, c.z + Math.cos(a) * 1.3);
      b.rotation.set(0.4 * Math.sin(i * 1.7), a + Math.PI / 2, i * 0.63 + now * 0.8);
    }
    if (n > severShown) {
      const b = blades[n - 1];
      fx.sparks(b.position, 8, 0xff3b4a, 3, { white: true, life: 0.3 });
      spellAudio.whoosh(1.2 + n * 0.08, 0.5);
      d.shake(0.05 + n * 0.02);
    }
    severShown = n;
    hum?.set(k);
  }
  function sever(count: number) {
    hideBlades();
    const p = d.player();
    const dir = aimFlat(w).clone();
    const lockOn = live()
      .filter((e) => inLine(p, dir, 14, 2.4, e))
      .sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
    if (lockOn) dir.set(lockOn.x - p.x, 0, lockOn.z - p.z).normalize();
    faceDir(dir);
    play(['Sword_Slash1', 'Great_Slash1', 'Punch_Cross'], 2.2);
    for (let i = 0; i < count; i++)
      cuts.push({ at: now + i * 0.03, p: new THREE.Vector3(), dir: dir.clone().applyAxisAngle(UP, rnd(-0.05, 0.05)), flown: 0, hit: new Set(), launched: false, h: 0.5 + (i / (SEVER_CUTS - 1)) * 1.8 });
    fx.flash(chest(new THREE.Vector3()).addScaledVector(dir, 2), 0xff3b4a, 40, 0.3);
    spellAudio.slice(1);
    d.hitStop(0.1);
    d.shake(1.2);
  }

  // --- crimson domain: a ring of runes at the hero's feet, and inside it everything is cut, over and over ---
  type Cut = { at: number; p: THREE.Vector3; dir: THREE.Vector3; flown: number; hit: Set<number>; launched: boolean; h?: number };
  const cuts: Cut[] = [];
  const DOMAIN_R = 26;
  const DOMAIN_SECS = 5;
  // laid straight over the game canvas, so the blends work on the picture itself
  const view = document.querySelector<HTMLCanvasElement>('#app canvas');
  const blend = (css: string) => {
    const el = document.createElement('div');
    el.style.cssText = `position:fixed;inset:0;pointer-events:none;opacity:0;${css}`;
    view?.after(el);
    return el;
  };
  const crimson = blend('background:#ff1428;mix-blend-mode:multiply;');
  const burn = blend('background:#c4c4c4;mix-blend-mode:color-burn;');
  const grey = blend('background:#808080;mix-blend-mode:saturation;');
  const dusk = veil('background:radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 35%, rgba(0,0,0,0.85));');
  let domain: { at: number; c: THREE.Vector3; owed: number; tick: number; cuts: number; heard: number; ended: boolean } | null = null;
  const sweep = new THREE.Vector3();
  function rendAt(c: THREE.Vector3, r: number, big: boolean) {
    const a = Math.sqrt(Math.random()) * r;
    const t = rnd(0, Math.PI * 2);
    const x = c.x + Math.cos(t) * a;
    const z = c.z + Math.sin(t) * a;
    const y = d.ground(x, z) + (big ? rnd(0.4, 2.5) : rnd(0.2, 7));
    const yaw = rnd(0, Math.PI * 2);
    sweep.set(Math.cos(yaw), rnd(-0.55, 0.55), Math.sin(yaw)).normalize();
    const len = big ? rnd(30, 52) : Math.random() < 0.08 ? rnd(18, 30) : rnd(4, 15);
    const from = v.set(x, y, z).addScaledVector(sweep, -len / 2);
    if (!big && Math.random() < 0.55) {
      // a sword's swing, any way up
      const edge = w.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1));
      fx.cut(v.set(x, y, z), sweep, edge.cross(sweep).normalize(), Math.min(len, rnd(4, 11)), rnd(0.25, 0.4), 0, 0.5);
    } else fx.rend(from, sweep, len, big ? rnd(1, 1.6) : rnd(0.35, 0.85), big ? rnd(0.5, 0.7) : rnd(0.22, 0.4), big ? 0.08 : rnd(0.03, 0.06));
    return { x, y, z, len };
  }
  function shear() {
    const p = d.player();
    const c = new THREE.Vector3(p.x, d.ground(p.x, p.z), p.z);
    domain = { at: now, c, owed: 0, tick: 0, cuts: 0, heard: 0, ended: false };
    d.sigils.spawn(v.set(c.x, groundTop(c.x, c.z, 4) + 0.05, c.z), UP, DOMAIN_R * 2.1, 0xff1428, DOMAIN_SECS + 0.8, { sides: 7, spin: 0.25, bright: 3, seed: 6 });
    d.sigils.spawn(v.set(c.x, groundTop(c.x, c.z, 2) + 0.08, c.z), UP, 7, 0xff1428, DOMAIN_SECS + 0.8, { sides: 5, spin: -0.8, bright: 4, seed: 9 });
    play(['Sword_Slash3', 'Great_Slash1', 'Punch_Cross'], 1.6);
    fx.flash(v.set(c.x, c.y + 3, c.z), 0xff1428, 60, 0.5);
    spellAudio.cataclysm(1);
    spellAudio.slice(1);
    d.hitStop(0.12);
    d.shake(1.4);
  }
  function stepDomain(dt: number) {
    const D = domain;
    const age = D ? now - D.at : 99;
    // the world goes red and black: hard ink at the open and the close, a red cast all through
    const burst = !D ? 0 : Math.max(age < 0.45 ? 1 - age / 0.45 : 0, age > DOMAIN_SECS - 0.1 && age < DOMAIN_SECS + 0.5 ? 1 - Math.abs(age - DOMAIN_SECS - 0.1) / 0.4 : 0);
    const inside = D && age < DOMAIN_SECS + 0.6 ? Math.min(1, age / 0.25, (DOMAIN_SECS + 0.6 - age) / 0.6) : 0;
    // another player's domain colours the screen only from inside it or close by
    const seen = D && d.onlooker ? Math.max(0, Math.min(1, 1.5 - Math.hypot(ear().x - D.c.x, ear().z - D.c.z) / (DOMAIN_R * 1.2))) : 1;
    const k = Math.max(burst, inside * 0.9) * seen;
    grey.style.opacity = k.toFixed(3);
    burn.style.opacity = (fx.low ? 0 : k * 0.8).toFixed(3);
    crimson.style.opacity = (Math.max(burst, inside * 0.85) * seen).toFixed(3);
    dusk.style.opacity = (inside * 0.8 * seen).toFixed(3);
    if (!D) return;
    if (age > DOMAIN_SECS + 0.7) {
      domain = null;
      return;
    }
    const c = D.c;
    if (age < DOMAIN_SECS) {
      // cuts everywhere inside the ring, faster as it goes on
      D.owed += dt * (fx.low ? 40 : 130) * (0.6 + 0.8 * (age / DOMAIN_SECS));
      while (D.owed >= 1) {
        D.owed--;
        const r = rendAt(c, DOMAIN_R, false);
        // one in three also cuts the world: trees, houses, the ground
        if (++D.cuts % (fx.low ? 4 : 3) === 0) {
          sweep.setY(0).normalize();
          d.wreck.slice(v.set(r.x, r.y, r.z).addScaledVector(sweep, -r.len / 2), sweep, r.len, 0.4, r.y, Math.random() < 0.45);
        }
        if (Math.random() < 0.12) fx.sparks(v.set(r.x, r.y, r.z), 6, 0xff1428, 9, { white: true, life: 0.3, g: 0 });
      }
      if (now - D.heard > 0.07) {
        D.heard = now;
        spellAudio.slice(rnd(0.35, 0.7));
        if (Math.random() < 0.4) spellAudio.whoosh(rnd(1.3, 2), 0.5);
      }
      D.tick += dt;
      if (D.tick >= 0.12) {
        D.tick -= 0.12;
        const inRing = (x: XZ) => Math.hypot(x.x - c.x, x.z - c.z) < DOMAIN_R;
        for (const e of live()) {
          if (!inRing(e)) continue;
          fx.sparks(v.set(e.x, enemyY(e), e.z), 5, 0xff1428, 7, { white: true, life: 0.3 });
          strike((x) => (x as Enemy).id === e.id, 3 + e.max * 0.03, 0.4, { x: e.x + rnd(-1, 1), z: e.z + rnd(-1, 1) }, 0, 0.3);
        }
        d.hunt(inRing, 8, c);
        d.shake(0.18);
      }
    } else if (!D.ended) {
      // the close: great cuts right across the ring
      D.ended = true;
      for (let i = 0; i < (fx.low ? 10 : 26); i++) {
        const r = rendAt(c, DOMAIN_R * 0.5, true);
        if (i % 3 === 0) {
          sweep.setY(0).normalize();
          d.wreck.slice(v.set(r.x, r.y, r.z).addScaledVector(sweep, -r.len / 2), sweep, r.len, 0.6, r.y, true);
        }
      }
      fx.sparks(v.set(c.x, c.y + 2, c.z), fx.low ? 60 : 200, 0xff1428, 30, { white: true, life: 0.7, g: 2 });
      fx.flash(v.set(c.x, c.y + 3, c.z), 0xff1428, 80, 0.4);
      strike((x) => Math.hypot(x.x - c.x, x.z - c.z) < DOMAIN_R, 30, 5, c, 2, 1.2);
      spellAudio.boom(1.2, 1);
      spellAudio.slice(1);
      d.hitStop(0.12);
      d.shake(2);
    }
  }
  const SEVER_RANGE = 42;
  const SEVER_SPEED = 62;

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
  let shot: { p: THREE.Vector3; start: THREE.Vector3; dir: THREE.Vector3; r: number; flown: number; power: number; hit: Set<number>; trail: number } | null = null;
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
    shot = { p: start, start: start.clone(), dir, r: 1.6 + 2.4 * k, flown: 0, power, hit: new Set(), trail: 0 };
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
  // a light added mid-fight would rebuild every material, so another player's aura has none
  const auraLight = fx.low || d.onlooker ? null : new THREE.PointLight(0xffd25a, 0, 9, 1.5);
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
      if (!d.onlooker && !ready(cd, id, now)) return;
      if (holding.has(id)) return;
      d.cast?.('press', id);
      if (SPELLS[id].hold || SPELLS[id].aim) {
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
      else if (id === 'shear') shear();
      else if (id === 'ascend') ascend();
      else if (id === 'stillmind') stillmind();
    },
    /** A spell key came up: a held spell is let go. */
    release(id: SpellId) {
      const from = holding.get(id);
      if (from === undefined) return;
      holding.delete(id);
      d.cast?.('release', id);
      const k = SPELLS[id].hold ? chargeOf(now - from, SPELLS[id].hold!) : 1;
      // sever throws as many cuts as had gathered when you let go; none gathered, nothing thrown
      if (id === 'sever' && severCuts(k) === 0) {
        hideBlades();
        hum?.stop();
        hum = null;
        override = null;
        return;
      }
      cd = startCooldown(cd, id, now);
      hum?.stop();
      hum = null;
      override = null;
      const mk = marks.get(id);
      marks.delete(id);
      if (mk) d.sigils.end(mk.m);
      const at = mk?.at ?? aimAt(new THREE.Vector3(), REACH[id] ?? 60, keepOff(SPELLS[id].aim ?? 8));
      if (id === 'fire') castFire(k, at);
      else if (id === 'eclipse') fireEclipse(k);
      else if (id === 'sever') sever(severCuts(k));
      else if (id === 'explosion') explosion(at);
      else if (id === 'singularity') singularity(at);
      else if (id === 'tornado') tornado(at);
      else if (id === 'thunder') thunder(at);
    },
    /** The aimed spell being held, if any: its colour, and whether the crosshair is past its reach. */
    aimInfo() {
      const first = marks.keys().next();
      if (first.done) return null;
      const id = first.value;
      const p = d.player();
      d.aimPoint(aim);
      return { colour: SPELLS[id].colour, far: Math.hypot(aim.x - p.x, aim.z - p.z) > REACH[id]! + 1 };
    },
    /** Drop anything being held (hurt, rolled, died). */
    cancel() {
      if (holding.size) d.cast?.('cancel', null);
      hum?.stop();
      hum = null;
      if (holding.has('eclipse')) red.visible = blue.visible = false;
      hideBlades();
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
      const sev = holding.get('sever');
      if (sev !== undefined) {
        const k = chargeOf(now - sev, SPELLS.sever.hold!);
        chargeSever(k);
      }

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
      stepBolts(dt);
      stepDomain(dt);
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

      // sever cuts fly out, one after another
      for (let i = cuts.length - 1; i >= 0; i--) {
        const c = cuts[i];
        if (now < c.at) continue;
        if (!c.flown) {
          c.p.set(me.x, me.y + (c.h ?? rnd(0.6, 1.8)), me.z).addScaledVector(c.dir, 1);
          const tilt = rnd(-1.2, 1.2);
          fx.cut(c.p.clone(), c.dir, new THREE.Vector3(c.dir.z, tilt, -c.dir.x), rnd(4.2, 5.4), SEVER_RANGE / SEVER_SPEED, SEVER_SPEED, 0.6);
          spellAudio.whoosh(rnd(1.1, 1.6), 0.7);
          c.flown = 0.001;
        }
        const step = SEVER_SPEED * dt;
        const half = 1.8;
        const from = { x: c.p.x, z: c.p.z };
        c.p.addScaledVector(c.dir, step);
        c.flown += step;
        for (const e of live()) {
          if (c.hit.has(e.id) || !inLine(from, c.dir, step + 0.6, half, e)) continue;
          c.hit.add(e.id);
          fx.sparks(new THREE.Vector3(e.x, enemyY(e), e.z), 10, 0xff3b4a, 7, { white: true, life: 0.4 });
          strike((x) => (x as Enemy).id === e.id, severDamage(e.max) * 0.35, 1.2, from, 0, 0.5);
          spellAudio.slice(0.6);
          d.shake(0.25);
        }
        d.hunt((x) => inLine(from, c.dir, step + 0.6, half, x), 40, from);
        d.wreck.slice(new THREE.Vector3(from.x, c.p.y, from.z), c.dir, step + 0.6, half - 0.1, c.p.y, i % 3 === 0);
        if (c.flown >= SEVER_RANGE) cuts.splice(i, 1);
      }

      // the violet orb tears through everything on its line
      if (shot) {
        const s = shot;
        const step = 34 * dt;
        const from = { x: s.p.x, z: s.p.z };
        s.p.addScaledVector(s.dir, step);
        s.flown += step;
        d.wreck.tear(new THREE.Vector3(from.x, 0, from.z), s.p, s.r * 0.9, 1.4 + 1.6 * (s.power - 0.5), s.start);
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
      scene.remove(pillar, hole, halo, disc, funnel);
      for (const b of bolts2) scene.remove(b.m);
      gloom.remove();
      glare.remove();
      grey.remove();
      burn.remove();
      crimson.remove();
      dusk.remove();
      dropMarks();
      for (const L of lances) scene.remove(L.m);
      for (const id of [...ice.keys()]) thaw(id, false);
      scene.remove(red, blue, violet, violetCore, ...blades);
      if (auraLight) scene.remove(auraLight);
    },
  };
  return api;
}

export type Caster = ReturnType<typeof createCaster>;
