import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rand, ringPoint, wrapAngle, type Spot, type SpotIndex, type WildFrame, type WildWorld } from './common';
import { animalSounds } from '../../game/animalAudio';
import { enterBody, type Body } from './hitbox';
import { makeAnimal, type AnimalName, type AnimalRig } from './models';

export type Kind = 'rabbit' | 'squirrel' | 'rat' | 'deer';
/**
 * Body width, height and length (m) per kind at model scale 1, for arrows and the aiming ray: the
 * models' measured size, with a few centimetres more round the small ones so a fair shot counts.
 */
export const BODY: Record<Kind, { w: number; h: number; l: number }> = {
  rabbit: { w: 0.3, h: 0.6, l: 0.56 },
  squirrel: { w: 0.24, h: 0.34, l: 0.44 },
  rat: { w: 0.28, h: 0.24, l: 0.4 },
  deer: { w: 0.75, h: 2.0, l: 2.05 },
};

// ------------------------------------------------------------------ models (forward +z, feet on y=0)

type V3 = [number, number, number];

/** A coloured, transformed piece of a model, ready to merge. */
function piece(g: THREE.BufferGeometry, color: string, pos: V3, scale: V3 = [1, 1, 1], rot: V3 = [0, 0, 0], fluff = 0): THREE.BufferGeometry {
  let geo = g.index ? g.toNonIndexed() : g.clone();
  geo.deleteAttribute('uv');
  if (fluff > 0) {
    // shaggy fur: push vertices out by a hash of their position so shared corners move together
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const h = Math.abs(Math.sin(Math.round(x * 997) * 12.9898 + Math.round(y * 991) * 78.233 + Math.round(z * 983) * 37.719) * 43758.5453) % 1;
      const k = 1 + h * fluff;
      p.setXYZ(i, x * k, y * k, z * k);
    }
    geo.computeVertexNormals();
  }
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale)));
  const c = new THREE.Color(color);
  const pa = geo.attributes.position;
  const cols = new Float32Array(pa.count * 3);
  // fluffy pieces get light tips and darker roots so the fur reads as tufts, not a stone
  for (let i = 0; i < pa.count; i++) {
    const k = fluff > 0 ? 0.8 + (Math.abs(Math.sin(pa.getX(i) * 431.7 + pa.getY(i) * 217.3 + pa.getZ(i) * 389.1) * 4375.85) % 1) * 0.45 : 1;
    cols.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return geo;
}

const SPHERE = new THREE.SphereGeometry(1, 12, 9);
const BALL = new THREE.SphereGeometry(1, 8, 6);
const FUZZ = new THREE.IcosahedronGeometry(1, 2);
const CONE = new THREE.ConeGeometry(1, 1, 8);
const CYL = new THREE.CylinderGeometry(1, 1, 1, 6);

const merge = (parts: THREE.BufferGeometry[]) => {
  const g = mergeGeometries(parts)!;
  g.computeBoundingSphere();
  return g;
};

type Model = { body: THREE.BufferGeometry; head: THREE.BufferGeometry; headAt: V3; tail: THREE.BufferGeometry; tailAt: V3; flat?: boolean };

function rabbit(fur: string, belly: string): Model {
  const eye = '#120d0a';
  return {
    body: merge([
      piece(SPHERE, fur, [0, 0.12, -0.03], [0.1, 0.095, 0.14]),
      piece(SPHERE, fur, [0, 0.115, -0.09], [0.115, 0.105, 0.1]),
      piece(SPHERE, belly, [0, 0.11, 0.07], [0.075, 0.085, 0.07]),
      piece(BALL, fur, [0.065, 0.03, -0.06], [0.028, 0.022, 0.075]),
      piece(BALL, fur, [-0.065, 0.03, -0.06], [0.028, 0.022, 0.075]),
      piece(CYL, belly, [0.035, 0.04, 0.09], [0.015, 0.08, 0.015]),
      piece(CYL, belly, [-0.035, 0.04, 0.09], [0.015, 0.08, 0.015]),
    ]),
    headAt: [0, 0.17, 0.1],
    head: merge([
      piece(SPHERE, fur, [0, 0.03, 0.04], [0.058, 0.056, 0.07]),
      piece(SPHERE, belly, [0, 0.01, 0.095], [0.034, 0.03, 0.03]),
      piece(BALL, '#d08a8a', [0, 0.022, 0.123], [0.01, 0.008, 0.006]),
      piece(BALL, eye, [0.043, 0.045, 0.07], [0.012, 0.014, 0.012]),
      piece(BALL, eye, [-0.043, 0.045, 0.07], [0.012, 0.014, 0.012]),
      piece(SPHERE, fur, [0.026, 0.13, 0.0], [0.022, 0.085, 0.01], [-0.25, 0, -0.18]),
      piece(SPHERE, fur, [-0.026, 0.13, 0.0], [0.022, 0.085, 0.01], [-0.25, 0, 0.18]),
      piece(SPHERE, '#c99a94', [0.027, 0.13, 0.006], [0.013, 0.065, 0.006], [-0.25, 0, -0.18]),
      piece(SPHERE, '#c99a94', [-0.027, 0.13, 0.006], [0.013, 0.065, 0.006], [-0.25, 0, 0.18]),
    ]),
    tailAt: [0, 0.14, -0.18],
    tail: merge([piece(FUZZ, '#f2eee6', [0, 0, 0], [0.035, 0.035, 0.03], [0, 0, 0], 0.25)]),
  };
}

function squirrel(): Model {
  const fur = '#93491f';
  const belly = '#e8d4b0';
  const eye = '#0d0a08';
  const tail: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 9; k++) {
    const s = k / 8;
    const r = 0.03 + Math.sin(s * Math.PI) * 0.03;
    tail.push(piece(FUZZ, k % 2 ? '#8a4220' : '#a3562a', [0, 0.02 + s * 0.2, -0.02 - Math.sin(s * Math.PI * 0.9) * 0.09 + s * 0.03], [r, r, r], [0, 0, 0], 0.35));
  }
  return {
    body: merge([
      piece(SPHERE, fur, [0, 0.085, 0], [0.055, 0.06, 0.09]),
      piece(SPHERE, fur, [0, 0.07, -0.05], [0.062, 0.058, 0.06]),
      piece(SPHERE, belly, [0, 0.075, 0.05], [0.042, 0.05, 0.04]),
      // acorn held to the chest
      piece(BALL, '#7a4e26', [0, 0.11, 0.088], [0.017, 0.02, 0.017]),
      piece(BALL, '#4a2e17', [0, 0.128, 0.088], [0.019, 0.009, 0.019]),
      piece(BALL, fur, [0.045, 0.025, -0.045], [0.02, 0.022, 0.05]),
      piece(BALL, fur, [-0.045, 0.025, -0.045], [0.02, 0.022, 0.05]),
      piece(CYL, fur, [0.025, 0.03, 0.06], [0.01, 0.06, 0.01]),
      piece(CYL, fur, [-0.025, 0.03, 0.06], [0.01, 0.06, 0.01]),
    ]),
    headAt: [0, 0.12, 0.075],
    head: merge([
      piece(SPHERE, fur, [0, 0.02, 0.03], [0.042, 0.04, 0.048]),
      piece(SPHERE, belly, [0, 0.0, 0.065], [0.024, 0.02, 0.024]),
      piece(BALL, '#2a1a14', [0, 0.01, 0.088], [0.007, 0.006, 0.005]),
      piece(BALL, eye, [0.03, 0.032, 0.048], [0.01, 0.011, 0.01]),
      piece(BALL, eye, [-0.03, 0.032, 0.048], [0.01, 0.011, 0.01]),
      piece(CONE, fur, [0.022, 0.065, 0.012], [0.011, 0.03, 0.007]),
      piece(CONE, fur, [-0.022, 0.065, 0.012], [0.011, 0.03, 0.007]),
    ]),
    tailAt: [0, 0.07, -0.09],
    tail: merge(tail),
  };
}

function rat(fur: string): Model {
  const pink = '#c99488';
  const eye = '#0b0807';
  const pts: THREE.Vector3[] = [];
  for (let k = 0; k <= 8; k++) {
    const s = k / 8;
    pts.push(new THREE.Vector3(Math.sin(s * 3) * 0.04, 0.01 + Math.sin(s * Math.PI) * 0.02, -s * 0.2));
  }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 12, 0.006, 5);
  return {
    flat: true,
    body: merge([
      piece(FUZZ, fur, [0, 0.075, 0], [0.08, 0.075, 0.11], [0, 0, 0], 0.22),
      piece(FUZZ, '#a39280', [0, 0.065, 0.06], [0.06, 0.055, 0.06], [0, 0, 0], 0.2),
      piece(BALL, pink, [0.04, 0.008, 0.06], [0.014, 0.008, 0.02]),
      piece(BALL, pink, [-0.04, 0.008, 0.06], [0.014, 0.008, 0.02]),
      piece(BALL, pink, [0.045, 0.008, -0.06], [0.016, 0.008, 0.026]),
      piece(BALL, pink, [-0.045, 0.008, -0.06], [0.016, 0.008, 0.026]),
    ]),
    headAt: [0, 0.075, 0.1],
    head: merge([
      piece(FUZZ, fur, [0, 0.0, 0.03], [0.048, 0.044, 0.055], [0, 0, 0], 0.28),
      piece(CONE, '#7d6f60', [0, -0.008, 0.085], [0.024, 0.05, 0.022], [Math.PI / 2, 0, 0]),
      piece(BALL, pink, [0, -0.008, 0.112], [0.008, 0.007, 0.006]),
      piece(BALL, eye, [0.026, 0.018, 0.06], [0.009, 0.01, 0.009]),
      piece(BALL, eye, [-0.026, 0.018, 0.06], [0.009, 0.01, 0.009]),
      piece(CYL, pink, [0.034, 0.045, 0.02], [0.022, 0.006, 0.022], [Math.PI / 2 - 0.3, 0, -0.4]),
      piece(CYL, pink, [-0.034, 0.045, 0.02], [0.022, 0.006, 0.022], [Math.PI / 2 - 0.3, 0, 0.4]),
    ]),
    tailAt: [0, 0.03, -0.1],
    tail: merge([piece(tube, pink, [0, 0, 0])]),
  };
}

// ------------------------------------------------------------------ behaviour

const MODES = ['hidden', 'idle', 'move', 'flee', 'watch', 'climb', 'perch', 'descend', 'dead', 'hurt'] as const;
type Mode = (typeof MODES)[number];
const ACTS = ['graze', 'sniff', 'groom', 'eat', 'look'] as const;
/** One animal as the session host sends it: pool index, x, z, yaw, mode, act, speed, hp. */
export type CritterSnap = [number, number, number, number, number, number, number, number];
/** What an animal does while standing still: the pauses are what make them readable. */
type Act = 'graze' | 'sniff' | 'groom' | 'eat' | 'look';

type Critter = {
  kind: Kind;
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Object3D;
  tail: THREE.Object3D;
  x: number;
  z: number;
  yaw: number;
  mode: Mode;
  act: Act;
  timer: number;
  tx: number;
  tz: number;
  speed: number;
  gait: number;
  phase: number;
  look: number;
  spot: Spot | null;
  climb: number;
  climbTo: number;
  active: boolean;
  snowy: boolean;
  /** Short dashes left before the next long pause; 0 on a flight to cover. */
  hops: number;
  /** The animated Sketchfab model, once loaded (until then the simple stand-in shows). */
  rig: AnimalRig | null;
  hp: number;
  /** Seconds left of being spooked: keeps moving away from the player, won't settle near them. */
  wary: number;
  /** Seconds left frozen and staring at the player before it bolts (0 = not alarmed). */
  alarm: number;
  /** Time of death (carcass lies until gathered), and earliest time a new one may take its place. */
  diedAt: number;
  respawnAt: number;
  /** When it was last struck, and from where (it flinches, then runs from there). */
  hurtAt: number;
  hurtX: number;
  hurtZ: number;
  /** Which side it falls to when killed (+1 its right, -1 its left), and how fast it was going. */
  fallSide: number;
  fallSpeed: number;
};

const SPEC: Record<Kind, { walk: number; run: number; scare: number; hz: number; hop: number; scale: [number, number]; acts: Act[] }> = {
  rabbit: { walk: 1.4, run: 5.5, scare: 4.5, hz: 2.6, hop: 0.12, scale: [1.5, 1.8], acts: ['graze', 'graze', 'groom', 'sniff', 'look'] },
  squirrel: { walk: 2.6, run: 4.2, scare: 4, hz: 5.5, hop: 0.06, scale: [1.6, 1.9], acts: ['eat', 'eat', 'sniff', 'look', 'groom'] },
  rat: { walk: 1.8, run: 3.6, scare: 3, hz: 11, hop: 0.016, scale: [1.5, 1.8], acts: ['sniff', 'sniff', 'groom', 'eat', 'graze'] },
  deer: { walk: 1.3, run: 8, scare: 16, hz: 0, hop: 0, scale: [0.9, 1.1], acts: ['graze', 'graze', 'graze', 'look', 'sniff'] },
};

/** Which model each kind wears, and how big it is relative to the model's real size. */
/** Health per kind (fists hit for 9, a sword 16, an axe 20, the great sword 28). */
const HP: Record<Kind, number> = { rabbit: 12, squirrel: 9, rat: 7, deer: 55 };
export const GAME_NAMES: Record<Kind, string> = { rabbit: 'Hare', squirrel: 'Chipmunk', rat: 'Rat', deer: 'Elk' };

const RIG: Record<Kind, { model: AnimalName; scale: [number, number] }> = {
  rabbit: { model: 'hare', scale: [0.95, 1.15] },
  squirrel: { model: 'chipmunk', scale: [0.95, 1.15] },
  rat: { model: 'rat', scale: [0.9, 1.15] },
  deer: { model: 'elk', scale: [0.85, 1.1] },
};

/**
 * Small animals that live around the bushes and trees near the player. They move in short dashes
 * and spend most of their time stopped doing something you can watch: squirrels sit up and nibble a
 * nut, rabbits graze and wash their faces, woolly rats sniff about. Startled, they dash a few metres
 * and turn to watch; only when you keep coming do rabbits and rats dive into a bush (rustling it) and
 * squirrels scramble up a trunk.
 */
export function createCritters(
  world: WildWorld,
  bushes: SpotIndex,
  trees: SpotIndex,
  clearings: THREE.Vector3[],
  onRustle: (x: number, y: number, z: number, r: number) => void,
) {
  const group = new THREE.Group();
  const furMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const fuzzMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true });
  const models = {
    rabbit: rabbit('#8a6d4c', '#cdbb9c'),
    hare: rabbit('#e6e9ee', '#f4f5f7'),
    squirrel: squirrel(),
    rat: [rat('#8a7663'), rat('#9b8670'), rat('#77695c')],
  };

  function build(kind: Kind, model: Model): Critter {
    const mat = model.flat ? fuzzMat : furMat;
    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    const body = new THREE.Group();
    const bodyMesh = new THREE.Mesh(model.body, mat);
    const head = new THREE.Mesh(model.head, mat);
    head.position.set(...model.headAt);
    const tail = new THREE.Mesh(model.tail, mat);
    tail.position.set(...model.tailAt);
    for (const m of [bodyMesh, head, tail]) m.castShadow = true;
    body.add(bodyMesh, head, tail);
    root.add(body);
    root.visible = false;
    root.scale.setScalar(rand(...SPEC[kind].scale));
    group.add(root);
    const c: Critter = { kind, root, body, head, tail, x: 0, z: 0, yaw: 0, mode: 'hidden', act: 'graze', timer: 0, tx: 0, tz: 0, speed: 0, gait: 0, phase: rand(0, 10), look: 0, spot: null, climb: 0, climbTo: 0, active: false, snowy: false, hops: 0, rig: null, hp: HP[kind], wary: 0, alarm: 0, diedAt: 0, respawnAt: 0, hurtAt: -10, hurtX: 0, hurtZ: 0, fallSide: 1, fallSpeed: 0 };
    // swap the stand-in for the real animated model as soon as it has streamed in
    void makeAnimal(RIG[kind].model)
      .then((rig) => {
        body.clear();
        body.add(rig.object);
        root.scale.setScalar(rand(...RIG[kind].scale));
        c.rig = rig;
        rig.play('idle');
      })
      .catch((e) => console.warn('animal model failed', kind, e));
    return c;
  }

  const critters: Critter[] = [];
  for (let i = 0; i < 7; i++) critters.push(build('rabbit', models.rabbit));
  for (let i = 0; i < 3; i++) {
    const h = build('rabbit', models.hare);
    h.snowy = true;
    critters.push(h);
  }
  for (let i = 0; i < 7; i++) critters.push(build('squirrel', models.squirrel));
  for (let i = 0; i < 7; i++) critters.push(build('rat', models.rat[i % 3]));
  // deer have no stand-in: they only appear once their model is in
  const noModel: Model = { body: new THREE.BufferGeometry(), head: new THREE.BufferGeometry(), headAt: [0, 0, 0], tail: new THREE.BufferGeometry(), tailAt: [0, 0, 0] };
  for (let i = 0; i < 6; i++) critters.push(build('deer', noModel));

  const groundAt = (x: number, z: number) => world.heightAt(x, z);
  const dry = (x: number, z: number) => groundAt(x, z) > world.waterLevel + 0.5;
  const climateOk = (c: Critter, x: number, z: number) => {
    const s = world.snow(x, z);
    if (c.kind === 'rabbit') return c.snowy ? s > 0.4 : s < 0.4;
    if (c.kind === 'deer') return s < 0.4 && world.meadow(x, z) > 0.25;
    return s < 0.35;
  };

  function pause(c: Critter, min = 2.5, max = 6) {
    c.mode = 'idle';
    const acts = SPEC[c.kind].acts;
    c.act = acts[Math.floor(Math.random() * acts.length)];
    c.timer = rand(min, max);
    c.look = rand(-0.7, 0.7);
  }

  /** Somewhere the player isn't looking (or far enough off that popping in can't be seen). */
  const unseen = (f: WildFrame) => (x: number, z: number) => {
    const dx = x - f.focus.x;
    const dz = z - f.focus.z;
    const d = Math.hypot(dx, dz) || 1;
    return d > 55 || (dx * f.view.x + dz * f.view.y) / d < 0.2;
  };

  function spawn(c: Critter, f: WildFrame) {
    const focus = f.focus;
    const day = f.day;
    const hiddenOk = unseen(f);
    c.active = false;
    c.root.visible = false;
    c.hp = HP[c.kind];
    c.wary = 0;
    if (c.kind === 'deer') {
      // herds: join a deer that is already out, else start a new herd in open country
      if (!c.rig) return;
      const mate = critters.find((o) => o !== c && o.kind === 'deer' && o.active && o.mode !== 'dead' && o.wary <= 0);
      const p = mate
        ? ringPoint(mate.x, mate.z, 2, 7, (x, z) => dry(x, z) && hiddenOk(x, z))
        : ringPoint(focus.x, focus.z, 45, 75, (x, z) => climateOk(c, x, z) && dry(x, z) && hiddenOk(x, z));
      if (!p) return;
      c.spot = null;
      c.x = p.x;
      c.z = p.z;
      c.yaw = mate ? mate.yaw + rand(-0.6, 0.6) : rand(0, Math.PI * 2);
      pause(c);
      c.active = true;
      return;
    }
    if (c.kind === 'squirrel') {
      if (day < 0.4) return;
      // squirrels forage on the ground around a tree
      const t = trees.ring(focus.x, focus.z, 28, 50, (s) => climateOk(c, s.x, s.z) && dry(s.x, s.z) && hiddenOk(s.x, s.z));
      if (!t) return;
      const a = rand(0, Math.PI * 2);
      const r = t.r + rand(0.6, 2.5);
      c.spot = t;
      c.x = t.x + Math.sin(a) * r;
      c.z = t.z + Math.cos(a) * r;
      if (!dry(c.x, c.z)) return;
      c.yaw = rand(0, Math.PI * 2);
      pause(c);
    } else {
      const b = bushes.ring(focus.x, focus.z, 22, 48, (s) => climateOk(c, s.x, s.z) && dry(s.x, s.z));
      if (b) {
        c.spot = b;
        c.x = b.x;
        c.z = b.z;
        c.mode = 'hidden';
        c.timer = rand(0.5, 4);
      } else {
        const p = ringPoint(focus.x, focus.z, 28, 50, (x, z) => climateOk(c, x, z) && dry(x, z) && world.meadow(x, z) > 0.3 && hiddenOk(x, z));
        if (!p) return;
        c.spot = null;
        c.x = p.x;
        c.z = p.z;
        pause(c);
      }
    }
    c.active = true;
  }

  /** A short dash: a metre or three, then a stop. */
  function dash(c: Critter) {
    const r = c.kind === 'deer' ? rand(3, 8) : c.kind === 'rabbit' ? rand(0.8, 2.5) : c.kind === 'rat' ? rand(0.8, 2.2) : rand(1, 3);
    let a = c.yaw + rand(-1.4, 1.4);
    if (c.wary > 0) a = Math.atan2(c.x - lastFocus.x, c.z - lastFocus.z) + rand(-0.8, 0.8);
    else if (c.spot && Math.hypot(c.x - c.spot.x, c.z - c.spot.z) > 6) a = Math.atan2(c.spot.x - c.x, c.spot.z - c.z) + rand(-0.6, 0.6);
    const tx = c.x + Math.sin(a) * r;
    const tz = c.z + Math.cos(a) * r;
    if (!dry(tx, tz)) return false;
    c.tx = tx;
    c.tz = tz;
    c.mode = 'move';
    c.speed = SPEC[c.kind].walk * rand(0.85, 1.2);
    return true;
  }

  /** Startled: dash a few metres away, then stop and watch. */
  function startle(c: Critter, focus: THREE.Vector3) {
    c.alarm = 0;
    const away = Math.atan2(c.x - focus.x, c.z - focus.z) + rand(-0.5, 0.5);
    const r = c.kind === 'deer' ? rand(18, 30) : rand(5, 9);
    // it won't wander back to the bush it came from, toward the player
    if (c.kind !== 'squirrel') c.spot = null;
    c.wary = rand(25, 40);
    c.tx = c.x + Math.sin(away) * r;
    c.tz = c.z + Math.cos(away) * r;
    c.mode = 'flee';
    c.speed = SPEC[c.kind].run;
    c.hops = 1;
  }

  /** Pressed again while watching: make for real cover. */
  function bolt(c: Critter, focus: THREE.Vector3) {
    const away = Math.atan2(c.x - focus.x, c.z - focus.z);
    const ahead = (s: Spot) => Math.hypot(s.x - c.x, s.z - c.z) > 2 && Math.abs(wrapAngle(Math.atan2(s.x - c.x, s.z - c.z) - away)) < 1.2;
    if (c.kind === 'deer') return startle(c, focus);
    c.wary = rand(25, 40);
    const cover = c.kind === 'squirrel' ? trees.nearest(c.x, c.z, 12, ahead) : bushes.nearest(c.x, c.z, 14, ahead);
    if (!cover) return startle(c, focus);
    c.spot = cover;
    const a = Math.atan2(cover.x - focus.x, cover.z - focus.z);
    const edge = c.kind === 'squirrel' ? cover.r : 0;
    c.tx = cover.x + Math.sin(a) * edge;
    c.tz = cover.z + Math.cos(a) * edge;
    c.mode = 'flee';
    c.speed = SPEC[c.kind].run * 1.15;
    c.hops = 0;
  }

  function step(c: Critter, f: WildFrame) {
    const { dt } = f;
    const spec = SPEC[c.kind];
    const d = Math.hypot(c.x - f.focus.x, c.z - f.focus.z);
    if (c.mode === 'dead') return poseDead(c, f);
    c.wary = Math.max(0, c.wary - dt);
    const scare = f.sneaking ? spec.scare * 0.4 : spec.scare * (c.wary > 0 ? 1.6 : 1) + (f.threat > 4.5 ? 3 : 0);
    // a calm animal that notices you freezes and stares for a moment before it bolts: the hunter's window
    if ((c.mode === 'idle' || c.mode === 'move') && d < scare) {
      c.alarm = c.kind === 'deer' ? rand(0.55, 0.85) : rand(0.45, 0.75);
      c.mode = 'watch';
      c.timer = 99;
    }
    if (c.alarm > 0) {
      c.alarm -= dt;
      c.yaw += wrapAngle(Math.atan2(f.focus.x - c.x, f.focus.z - c.z) - c.yaw) * Math.min(1, dt * 8);
      if (c.alarm <= 0) {
        c.alarm = 0;
        startle(c, f.focus);
      }
    } else if (c.mode === 'watch' && d < scare * 0.8) bolt(c, f.focus);
    c.timer -= dt;
    c.phase += dt;

    let moving = false;
    switch (c.mode) {
      case 'hidden':
        if (c.timer <= 0) {
          if (d > 14 && c.spot) {
            // peek out on the side facing the player
            const a = Math.atan2(f.focus.x - c.spot.x, f.focus.z - c.spot.z) + rand(-1.2, 1.2);
            c.x = c.spot.x + Math.sin(a) * (c.spot.r + 0.25);
            c.z = c.spot.z + Math.cos(a) * (c.spot.r + 0.25);
            c.yaw = a;
            pause(c, 1.5, 3.5);
            c.act = 'look';
            onRustle(c.spot.x, groundAt(c.spot.x, c.spot.z), c.spot.z, c.spot.r);
          } else c.timer = rand(2, 5);
        }
        break;
      case 'idle':
        if (c.timer <= 0) {
          // a burst of 1-3 dashes with quick stops between, then a long activity pause
          if (c.hops <= 0) c.hops = Math.floor(rand(1, 4));
          if (!dash(c)) pause(c, 1, 2);
        }
        break;
      case 'watch':
        if (c.timer <= 0) pause(c);
        break;
      case 'hurt':
        // the flinch is over: run from where the blow came
        if (c.timer <= 0) bolt(c, new THREE.Vector3(c.hurtX, 0, c.hurtZ));
        break;
      case 'move':
      case 'flee': {
        const dx = c.tx - c.x;
        const dz = c.tz - c.z;
        const dist = Math.hypot(dx, dz);
        c.yaw += wrapAngle(Math.atan2(dx, dz) - c.yaw) * Math.min(1, dt * (c.mode === 'flee' ? 12 : 7));
        moving = true;
        const stepLen = Math.min(dist, c.speed * dt);
        const nx = c.x + Math.sin(c.yaw) * stepLen;
        const nz = c.z + Math.cos(c.yaw) * stepLen;
        if (dry(nx, nz)) {
          c.x = nx;
          c.z = nz;
        } else {
          c.tx = c.x;
          c.tz = c.z;
        }
        if (dist < 0.15) {
          if (c.mode === 'flee' && c.hops === 0 && c.spot) {
            if (c.kind === 'squirrel') {
              c.mode = 'climb';
              c.climb = 0;
              c.climbTo = rand(2.5, 5);
            } else {
              c.mode = 'hidden';
              c.timer = rand(5, 12);
              onRustle(c.spot.x, groundAt(c.spot.x, c.spot.z), c.spot.z, c.spot.r);
            }
          } else if (c.mode === 'flee') {
            // turn round and keep an eye on the player
            c.mode = 'watch';
            c.yaw = Math.atan2(f.focus.x - c.x, f.focus.z - c.z);
            c.timer = rand(3, 6);
          } else {
            c.hops--;
            if (c.hops > 0) {
              c.mode = 'idle';
              c.act = 'look';
              c.timer = rand(0.4, 1.2);
            } else pause(c);
          }
        }
        break;
      }
      case 'climb':
        c.climb += dt * 2.2;
        moving = true;
        if (c.climb >= c.climbTo) {
          c.climb = c.climbTo;
          c.mode = 'perch';
          c.timer = rand(5, 12);
        }
        break;
      case 'perch':
        if (c.timer <= 0) {
          if (d > 8) c.mode = 'descend';
          else c.timer = rand(2, 4);
        }
        break;
      case 'descend':
        c.climb -= dt * 1.8;
        moving = true;
        if (c.climb <= 0 && c.spot) {
          const a = Math.atan2(c.x - c.spot.x, c.z - c.spot.z);
          c.climb = 0;
          c.yaw = a;
          c.x = c.spot.x + Math.sin(a) * (c.spot.r + 0.35);
          c.z = c.spot.z + Math.cos(a) * (c.spot.r + 0.35);
          pause(c, 1.5, 3);
          c.act = 'look';
        }
        break;
    }

    pose(c, f, moving);
  }

  /** Place and animate an animal for what it is doing (also used for animals another player's game runs). */
  function pose(c: Critter, f: WildFrame, moving: boolean) {
    const { dt } = f;
    const spec = SPEC[c.kind];
    const g = groundAt(c.x, c.z);
    if (c.rig) {
      // the model's own animation does the moving: pick the clip for what the animal is doing
      if (moving) {
        // played at the pace the animal really covers ground, so its feet do not skate
        const gait = c.mode === 'flee' ? 'run' : 'walk';
        const natural = c.rig.speedOf(gait);
        c.rig.play(gait, natural ? Math.min(2, Math.max(0.5, c.speed / natural)) : c.mode === 'climb' || c.mode === 'descend' ? 1.6 : 1);
      }
      else if (c.mode !== 'hurt') c.rig.play(c.mode === 'idle' && (c.act === 'graze' || c.act === 'eat') ? 'eat' : 'idle');
      c.rig.update(dt, Math.hypot(c.x - f.focus.x, c.z - f.focus.z));
    }
    c.gait = moving ? c.gait + dt * spec.hz * (c.mode === 'flee' ? 1.4 : 1) : 0;
    const cycle = Math.sin(c.gait * Math.PI * 2);
    const bounce = moving ? Math.abs(cycle) * spec.hop * (c.mode === 'flee' ? 1.5 : 1) : 0;
    const onTrunk = c.mode === 'climb' || c.mode === 'perch' || c.mode === 'descend';
    c.root.visible = c.mode !== 'hidden';
    const t = c.phase;
    if (onTrunk && c.spot) {
      const a = Math.atan2(c.x - c.spot.x, c.z - c.spot.z);
      c.root.position.set(c.spot.x + Math.sin(a) * (c.spot.r + 0.08), g + c.climb + 0.1, c.spot.z + Math.cos(a) * (c.spot.r + 0.08));
      // feet against the bark: nose up while climbing or perched, nose down coming down
      if (c.mode === 'descend') c.root.rotation.set(Math.PI / 2, a, 0);
      else c.root.rotation.set(-Math.PI / 2, a + Math.PI, 0);
      c.body.position.set(0, 0, 0);
      c.body.rotation.set(0, 0, 0);
      if (c.rig) return;
      c.head.rotation.set(c.mode === 'perch' ? -0.5 : 0, c.mode === 'perch' ? Math.sin(t * 0.8) * 0.6 : 0, 0);
      c.tail.rotation.set(0.4 + Math.sin(t * (c.mode === 'perch' ? 3 : 10)) * 0.25, 0, 0);
      return;
    }
    c.root.position.set(c.x, g, c.z);
    c.root.rotation.set(0, c.yaw, 0);
    flinch(c, f.t);
    if (c.rig) {
      c.body.position.set(0, 0, 0);
      c.body.rotation.set(0, 0, 0);
      return;
    }
    c.body.position.y = bounce;
    let bodyPitch = moving ? -cycle * (c.kind === 'rabbit' ? 0.25 : 0.12) : 0;
    let headPitch = 0;
    let headYaw = 0;
    let headRoll = 0;
    let tailFlick = 0;
    const upright = c.kind === 'rabbit' ? -0.6 : c.kind === 'squirrel' ? -1.0 : -0.5;
    if (c.mode === 'watch') {
      bodyPitch = upright;
      c.body.position.y = 0.02;
      headPitch = 0.4;
      headYaw = Math.sin(t * 0.9) * 0.15;
      tailFlick = Math.sin(t * 9) * 0.2;
    } else if (c.mode === 'idle') {
      switch (c.act) {
        case 'graze':
          // head down in the grass chewing, looking up now and then
          headPitch = Math.sin(t * 0.7) > -0.6 ? 0.55 + Math.sin(t * 9) * 0.05 : 0;
          bodyPitch = 0.08;
          break;
        case 'eat':
          // sit up holding food, rapid nibbling
          bodyPitch = upright;
          c.body.position.y = 0.015;
          headPitch = 0.45 + Math.max(0, Math.sin(t * 16)) * 0.12;
          tailFlick = Math.sin(t * 2.2) * 0.15;
          break;
        case 'sniff':
          // nose twitching, head lifting and turning in small jerks
          headPitch = -0.15 + Math.sin(t * 22) * 0.04;
          headYaw = Math.round(Math.sin(t * 1.3) * 3) * 0.2;
          bodyPitch = -0.12;
          break;
        case 'groom':
          // wash the face: sit up, head tucked, rubbing side to side
          bodyPitch = upright * 0.8;
          headPitch = 0.8;
          headRoll = Math.sin(t * 7) * 0.3;
          headYaw = Math.sin(t * 3.5) * 0.25;
          break;
        case 'look':
          bodyPitch = upright * 0.6;
          headPitch = 0.25;
          headYaw = c.look * Math.sin(t * 0.8);
          tailFlick = Math.sin(t * 6) * 0.15;
          break;
      }
    }
    c.body.rotation.x = bodyPitch;
    c.head.rotation.set(headPitch, headYaw, headRoll);
    const wag = c.kind === 'squirrel' ? Math.sin(t * (moving ? 12 : 2.5)) * (moving ? 0.25 : 0.12) + tailFlick : 0;
    c.tail.rotation.set(c.kind === 'squirrel' ? wag : 0, c.kind === 'rat' ? Math.sin(t * 3) * 0.3 : c.kind === 'rabbit' ? tailFlick : 0, 0);
  }

  const lastFocus = new THREE.Vector3();
  // online: the host also runs animals around the other players; a follower mirrors the host's animals
  let others: { x: number; z: number }[] = [];
  let follower: { hit(i: number, dmg: number, from: { x: number; z: number }): void; gather(i: number): void } | null = null;
  const targets = critters.map(() => ({ x: 0, z: 0, yaw: 0 }));
  const otherFocus = new THREE.Vector3();
  /** The frame as seen from the player nearest this animal (the host or one of `others`). */
  function frameFor(c: Critter, f: WildFrame): WildFrame {
    let best = Math.hypot(c.x - f.focus.x, c.z - f.focus.z);
    let o: { x: number; z: number } | null = null;
    for (const p of others) {
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < best) {
        best = d;
        o = p;
      }
    }
    return o ? { ...f, focus: otherFocus.set(o.x, 0, o.z), sneaking: false, threat: 2 } : f;
  }

  /** Struck but alive: jerk away from the blow with a little hop, shaken off within half a second. */
  function flinch(c: Critter, t: number) {
    const s = t - c.hurtAt;
    if (s < 0 || s > 0.6) return;
    const dx = c.x - c.hurtX;
    const dz = c.z - c.hurtZ;
    const away = Math.sign(dx * Math.cos(c.yaw) - dz * Math.sin(c.yaw)) || 1;
    const k = Math.exp(-s * 7) * Math.sin(Math.min(Math.PI / 2, s * 30) + s * 14);
    const big = c.kind === 'deer' ? 0.25 : 1;
    c.root.rotation.z = -away * 0.4 * big * k;
    c.root.rotation.x = -0.25 * big * k;
    c.root.position.y += Math.max(0, k) * (c.kind === 'deer' ? 0.05 : 0.07);
  }

  /**
   * Fall and lie still. The elk plays its own death; the small animals' legs give, then they keel over
   * onto their side away from the shot (rolling about the edge they land on, so they settle on the
   * ground rather than sink into it), bounce once and lie there. Running, they skid on a little.
   */
  function poseDead(c: Critter, f: WildFrame) {
    const s = f.t - c.diedAt;
    if (c.rig) c.rig.update(s < 3 ? f.dt : 0, Math.hypot(c.x - f.focus.x, c.z - f.focus.z));
    if (c.fallSpeed > 0.05 && s < 1) {
      const v = c.fallSpeed * Math.exp(-s * 5);
      const nx = c.x + Math.sin(c.yaw) * v * f.dt;
      const nz = c.z + Math.cos(c.yaw) * v * f.dt;
      if (dry(nx, nz)) {
        c.x = nx;
        c.z = nz;
      }
    }
    const g = world.heightAt(c.x, c.z);
    c.root.visible = true;
    if (c.kind === 'deer' && c.rig) {
      c.root.position.set(c.x, g, c.z);
      c.root.rotation.set(0, c.yaw, 0);
      return;
    }
    const scale = c.rig ? c.root.scale.x : 1;
    const w = BODY[c.kind].w * scale * 0.3;
    const h = BODY[c.kind].h * scale;
    // legs buckle (0-0.1 s), then it topples under gravity, lands, bounces once and settles
    const k = Math.min(1, Math.max(0, (s - 0.08) / 0.38));
    let tip = (Math.PI / 2) * k * k;
    if (s > 0.46) tip -= 0.22 * Math.exp(-(s - 0.46) * 6) * Math.abs(Math.sin((s - 0.46) * 11));
    const sink = 0.14 * h * Math.min(1, s / 0.1) * (1 - k);
    const side = c.fallSide;
    // roll about the edge it falls onto: that edge stays on the ground
    const px = side * w * (1 - Math.cos(tip));
    const py = w * Math.sin(tip);
    c.root.position.set(c.x + Math.cos(c.yaw) * px, g + py - sink, c.z - Math.sin(c.yaw) * px);
    c.root.rotation.set(0.12 * k, c.yaw, -side * tip);
  }

  /** The wildlife's own clock (the world's time of day, not the game's): every time stamp on an animal is on it. */
  let clock = 0;
  const hittable = (c: Critter) => c.active && c.root.visible && c.mode !== 'dead' && c.mode !== 'hidden' && c.mode !== 'climb' && c.mode !== 'perch' && c.mode !== 'descend';
  /** The box an arrow has to enter to strike `c`, as it stands now. */
  function bodyOf(c: Critter): Body {
    const k = c.rig ? c.root.scale.x : 1;
    const d = BODY[c.kind];
    return { x: c.x, z: c.z, ground: groundAt(c.x, c.z), yaw: c.yaw, w: d.w * k, h: d.h * k, l: d.l * k };
  }
  /** Index of the first animal the line a→b enters, or -1. */
  function firstAlong(a: THREE.Vector3, b: THREE.Vector3) {
    let best = -1;
    let bu = Infinity;
    critters.forEach((c, i) => {
      if (!hittable(c)) return;
      const u = enterBody(a, b, bodyOf(c));
      if (u >= 0 && u < bu) {
        bu = u;
        best = i;
      }
    });
    return best;
  }

  return {
    group,
    /** Host: the other players, so animals live around them too. */
    setPlayers(list: { x: number; z: number }[]) {
      others = list;
    },
    /** Follower: mirror the host's animals and send this player's blows and catches to it. */
    setFollower(f: { hit(i: number, dmg: number, from: { x: number; z: number }): void; gather(i: number): void } | null) {
      follower = f;
    },
    /** Host: every animal, for the other players. */
    snapshot(): CritterSnap[] {
      const r = (v: number) => Math.round(v * 100) / 100;
      return critters.map((c, i) => [i, r(c.x), r(c.z), r(c.yaw), c.active ? MODES.indexOf(c.mode) : 0, ACTS.indexOf(c.act), r(c.speed), Math.max(0, Math.round(c.hp))]);
    },
    /** Follower: take the host's animals. (`_t` is the caller's clock; the animals keep their own.) */
    apply(list: CritterSnap[], _t?: number) {
      const t = clock;
      for (const [i, x, z, yaw, mode, act, speed, hp] of list) {
        const c = critters[i];
        if (!c) continue;
        const m = MODES[mode] ?? 'hidden';
        const wasDead = c.mode === 'dead';
        if (m === 'hidden') {
          c.active = false;
          c.mode = 'hidden';
          continue;
        }
        if (!c.active) {
          // appears where it is rather than sliding in
          c.x = x;
          c.z = z;
          c.yaw = yaw;
        }
        c.active = true;
        c.mode = m;
        c.act = ACTS[act] ?? 'graze';
        c.speed = speed;
        c.hp = hp;
        if (m === 'dead' && !wasDead) {
          c.diedAt = t;
          c.fallSpeed = 0;
          if (c.rig) c.rig.play('die');
        }
        if (m === 'hurt' && c.hurtAt < t - 0.6) {
          c.hurtAt = t;
          c.rig?.play('hit');
        }
        targets[i].x = x;
        targets[i].z = z;
        targets[i].yaw = yaw;
      }
    },
    /** Host: another player's blow on animal `i`. Returns what died. */
    hitAt(i: number, damage: number, _t: number, from: { x: number; z: number }) {
      const c = critters[i];
      return c ? this.hit((a) => a === c, damage, clock, from) : { struck: 0, killed: [] as Kind[] };
    },
    /** Host: another player took the carcass of animal `i`. */
    gatheredAt(i: number, _t?: number) {
      const c = critters[i];
      if (!c || c.mode !== 'dead') return;
      animalSounds.forget(c);
      c.active = false;
      c.root.visible = false;
      c.mode = 'hidden';
      c.respawnAt = clock + rand(60, 120);
    },
    /** An arrow's flight from a to b this step: strike the first animal it enters, if any. */
    shoot(a: THREE.Vector3, b: THREE.Vector3, damage: number, _t?: number) {
      const i = firstAlong(a, b);
      return i < 0 ? { struck: 0, killed: [] as Kind[] } : this.hit((x) => x === critters[i], damage, clock, a);
    },
    /** How far along the ray from `o` (unit `dir`) the first animal is, up to `max`; Infinity if none. */
    ray(o: THREE.Vector3, dir: THREE.Vector3, max: number) {
      const end = o.clone().addScaledVector(dir, max);
      const i = firstAlong(o, end);
      return i < 0 ? Infinity : enterBody(o, end, bodyOf(critters[i])) * max;
    },
    /**
     * Strike every animal `test` accepts. Returns how many were struck and which kinds died.
     * `_t` (the game's clock) is not used: the animals run on the world's time of day, minutes off the
     * game's, and a death stamped on the game's clock read as long over, so nothing fell.
     */
    hit(test: (a: { x: number; z: number; kind: Kind }) => boolean, damage: number, _t: number, from: { x: number; z: number }) {
      const t = clock;
      const killed: Kind[] = [];
      let struck = 0;
      for (const [i, c] of critters.entries()) {
        if (!hittable(c) || !test(c)) continue;
        struck++;
        if (follower) {
          // the host's game decides; it sends the result back with its next update
          follower.hit(i, damage, from);
          continue;
        }
        c.hp -= damage;
        onRustle(c.x, world.heightAt(c.x, c.z), c.z, 0.3);
        c.hurtAt = t;
        c.hurtX = from.x;
        c.hurtZ = from.z;
        if (c.hp > 0) {
          // wounded: a flinch on the spot, then it bolts
          c.mode = 'hurt';
          c.alarm = 0;
          c.timer = c.kind === 'deer' ? 0.45 : 0.22;
          c.rig?.play('hit');
          continue;
        }
        const away = (c.x - from.x) * Math.cos(c.yaw) - (c.z - from.z) * Math.sin(c.yaw);
        c.fallSide = away < 0 ? -1 : 1;
        c.fallSpeed = c.mode === 'move' || c.mode === 'flee' ? c.speed : 0;
        c.mode = 'dead';
        c.diedAt = t;
        if (c.rig) c.rig.play('die');
        killed.push(c.kind);
      }
      return { struck, killed };
    },
    /** Nearest living animal within `r` (for turning to face prey when attacking). */
    nearest(x: number, z: number, r: number) {
      let best: { x: number; z: number } | null = null;
      let bd = r;
      for (const c of critters) {
        if (!c.active || c.mode === 'dead' || c.mode === 'hidden' || !c.root.visible) continue;
        const d = Math.hypot(c.x - x, c.z - z);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
      return best;
    },
    /** Dev: every animal's state, and put one of `kind` standing at x, z (returns its index). */
    debugList() {
      return critters.map((c, i) => ({ i, kind: c.kind, x: c.x, z: c.z, yaw: c.yaw, mode: c.mode, hp: c.hp, active: c.active, visible: c.root.visible, rig: !!c.rig, scale: c.root.scale.x, diedAt: c.diedAt, hurtAt: c.hurtAt, clock }));
    },
    debugBox(i: number) {
      const c = critters[i];
      c.root.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(c.root, true);
      return { x: c.x, z: c.z, g: groundAt(c.x, c.z), min: b.min.toArray(), max: b.max.toArray() };
    },
    debugPlace(kind: Kind, x: number, z: number, yaw = 0, hp = HP[kind]) {
      const i = critters.findIndex((c) => c.kind === kind && !!c.rig && (!c.active || c.mode !== 'dead'));
      const c = critters[i];
      if (!c) return -1;
      Object.assign(c, { x, z, yaw, active: true, spot: null, hp, wary: 0, alarm: 0, respawnAt: 0 });
      pause(c, 30, 40);
      c.act = 'look';
      return i;
    },
    /** Gather any carcass within reach of the player. Returns what was gathered. */
    gather(x: number, z: number, _t?: number) {
      const t = clock;
      const got: string[] = [];
      for (const [i, c] of critters.entries()) {
        if (c.mode !== 'dead' || t - c.diedAt < 0.9 || Math.hypot(c.x - x, c.z - z) > 1.8) continue;
        got.push(GAME_NAMES[c.kind]);
        follower?.gather(i);
        animalSounds.forget(c);
        c.active = false;
        c.root.visible = false;
        c.mode = 'hidden';
        c.respawnAt = t + rand(60, 120);
      }
      return got;
    },
    update(f: WildFrame) {
      clock = f.t;
      const ready = bushes.count > 0 || trees.count > 0;
      lastFocus.copy(f.focus);
      if (follower) {
        const k = Math.min(1, f.dt * 10);
        critters.forEach((c, i) => {
          if (!c.active) return void (c.root.visible = false);
          const tg = targets[i];
          c.x += (tg.x - c.x) * k;
          c.z += (tg.z - c.z) * k;
          c.yaw += Math.atan2(Math.sin(tg.yaw - c.yaw), Math.cos(tg.yaw - c.yaw)) * k;
          c.phase += f.dt;
          if (c.mode === 'dead') poseDead(c, f);
          else pose(c, f, c.speed > 0.05 && (c.mode === 'move' || c.mode === 'flee' || c.mode === 'climb' || c.mode === 'descend'));
        });
      } else
        for (const c of critters) {
          const fc = others.length ? frameFor(c, f) : f;
          const far = Math.hypot(c.x - fc.focus.x, c.z - fc.focus.z) > 90;
          if (!c.active || far) {
            c.active = false;
            c.root.visible = false;
            // new animals arrive slowly, out of sight, and never straight after one was taken
            if (ready && f.t > c.respawnAt && Math.random() < f.dt * 0.25) {
              // online: around any of the players
              const pick = others.length ? Math.floor(Math.random() * (others.length + 1)) : 0;
              spawn(c, pick === 0 ? f : { ...f, focus: otherFocus.set(others[pick - 1].x, 0, others[pick - 1].z) });
            }
            if (!c.active) continue;
          }
          step(c, fc);
        }
      // each animal on the ground flattens a little patch of grass so it stays in view
      critters.forEach((c, i) => {
        const slot = clearings[i];
        if (!slot) return;
        const onGround = c.active && c.root.visible && c.mode !== 'climb' && c.mode !== 'perch' && c.mode !== 'descend';
        slot.set(c.root.position.x, c.root.position.z, onGround ? (c.kind === 'deer' ? 1.6 : c.rig ? 0.8 : 1.2 * c.root.scale.x) : -1);
      });
      // voices: the carcass reports from the ground it lies on, not the height its fall lifts it to
      animalSounds.track(critters.filter((c) => c.active).map((c) => ({ id: c, kind: c.kind, x: c.x, y: (c.mode === 'dead' ? groundAt(c.x, c.z) : c.root.position.y) + 0.3, z: c.z, mode: c.mode, hp: c.hp })), f.t);
    },
  };
}
