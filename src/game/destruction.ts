import * as THREE from 'three/webgpu';
import { logGeometry, plankGeometry, rubbleGeometry, rubbleSize, shardGeometry, sodGeometry, splinterGeometry } from './rubble';
import { MEND_AFTER } from '../world/deform';
import type { Colliders } from '../world/colliders';
import type { Deform } from '../world/deform';
import { splitByGrid, splitByHeight, type Chunk } from './fracture';
import { createPhysics, type Body, type Sphere } from './physics';
import type { SpellFx } from './spellFx';
import { inLine } from './spells';

/**
 * The world coming apart: craters and trenches torn in the ground, trees uprooted, sliced, knocked
 * flat and burnt, farmhouses broken into their own pieces, and earth, rock and timber thrown about to
 * land and pile up. Everything that breaks becomes a body in a small physics world; standing trees and
 * houses stay as they were until something reaches them.
 */

type Forest = {
  near(x: number, z: number, r: number): { model: number; i: number; x: number; z: number; height: number }[];
  give(model: number, i: number): void;
  take(model: number, i: number): { bark: THREE.BufferGeometry; leaves: THREE.BufferGeometry | null; barkMat: THREE.Material; leafMat: THREE.Material; matrix: THREE.Matrix4; colour: THREE.Color; height: number } | null;
};
type Prop = { obj: THREE.Object3D; x: number; z: number; r: number; kind: 'campfire'; settle(y: number): void };
type World = {
  forests: Forest[];
  houses: THREE.Group[];
  props?: Prop[];
  scar(x: number, z: number, r: number, kind: 'char' | 'earth', k?: number): void;
};

export type DestructionDeps = {
  scene: THREE.Scene;
  world: World;
  ground: Deform;
  heightAt: (x: number, z: number) => number;
  colliders: Colliders;
  fx: SpellFx;
  low: boolean;
  /** A heavy thing landed near the player: shake by this much. */
  thud: (amount: number, at: THREE.Vector3) => void;
};

type Kind = 'dirt' | 'sod' | 'rock' | 'shard' | 'wood' | 'log' | 'splinter' | 'ice';
const KIND_COLOURS: Record<Kind, number[]> = {
  dirt: [0x4e3a28, 0x5f4630, 0x3d2d1f, 0x46603a],
  // sod and logs carry their own colours (grass and earth, bark and bare wood): these only vary them
  sod: [0xffffff, 0xe2e2e2, 0xf2f2f2, 0xd0d0d0],
  rock: [0x6b665e, 0x7d766a, 0x58534b, 0x8a8174],
  shard: [0x77716a, 0x8f877b, 0x605b53, 0x9a9184],
  log: [0xffffff, 0xe6e0d8, 0xd8d0c4, 0xf4ece0],
  splinter: [0xd9b77a, 0xc9a364, 0xe8cc94, 0xb88f52],
  wood: [0x6a4a2c, 0x7d5934, 0x5a3c22, 0x8c6a44],
  ice: [0xd6f1ff, 0xb2e0ff, 0xeef9ff, 0x9fd2f2],
};

/** A tree pulled out of its forest: drawn on its own, moving with a body or standing still. */
type Tree = {
  bark: THREE.InstancedMesh;
  leaves: THREE.InstancedMesh | null;
  body: Body | null;
  /** Body frame to the tree's own (scaled) frame. */
  offset: THREE.Matrix4;
  /** Where it stands, when it has no body. */
  fixed: THREE.Matrix4 | null;
  /** Where it stood in its forest. */
  orig: THREE.Matrix4;
  colour: THREE.Color;
  burn: number;
  burnt: boolean;
  height: number;
  base: THREE.Vector3;
  landed: boolean;
  bornAt: number;
};

const UP = new THREE.Vector3(0, 1, 0);
/** How much further every blast reaches and how much harder it throws than the spell asks for. */
const RUIN_REACH = 1.8;
const RUIN_FORCE = 1.6;
/** And how much more of the ground it throws. */
const RUIN_COUNT = 1.8;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export function createDestruction(d: DestructionDeps) {
  const { scene, fx, low } = d;
  const physics = createPhysics(d.heightAt, low ? 170 : 820);
  let now = 0;

  // --- loose chunks of earth, rock, timber and ice: one instanced mesh per kind ---
  const CHUNKS = low ? 100 : 420;
  // a few lumpy shapes per kind, so a pile of rubble is never the same stone stamped out
  const SHAPES = low ? 3 : 8;
  // lumps and shards of earth and stone, clods of turf, boards, splinters and logs: each piece looks like what it broke off
  const shapes: Record<Kind, THREE.BufferGeometry[]> = {
    dirt: Array.from({ length: SHAPES }, (_, i) => rubbleGeometry(i + 1)),
    rock: Array.from({ length: SHAPES }, (_, i) => rubbleGeometry(i + 21)),
    shard: Array.from({ length: SHAPES }, (_, i) => shardGeometry(i + 1)),
    log: Array.from({ length: SHAPES }, (_, i) => logGeometry(i + 1)),
    splinter: Array.from({ length: SHAPES }, (_, i) => splinterGeometry(i + 1)),
    ice: Array.from({ length: SHAPES }, (_, i) => rubbleGeometry(i + 31)),
    sod: Array.from({ length: SHAPES }, (_, i) => sodGeometry(i + 1)),
    wood: Array.from({ length: SHAPES }, (_, i) => plankGeometry(i + 1)),
  };
  const pools = new Map<Kind, { meshes: THREE.InstancedMesh[]; free: number[] }>();
  for (const kind of Object.keys(KIND_COLOURS) as Kind[]) {
    const mat = new THREE.MeshStandardMaterial({ roughness: kind === 'ice' ? 0.15 : 0.95, metalness: 0, flatShading: true, transparent: kind === 'ice', opacity: kind === 'ice' ? 0.85 : 1, vertexColors: kind === 'sod' || kind === 'log' });
    const meshes = shapes[kind].map((geo) => {
      // the pool's slots are shared out across its shapes: slot s is instance floor(s / shapes) of shape s % shapes
      const total = kind === 'dirt' || kind === 'rock' || kind === 'shard' ? CHUNKS : Math.round(CHUNKS * (kind === 'log' ? 0.2 : 0.5));
      const mesh = new THREE.InstancedMesh(geo, mat, Math.ceil(total / SHAPES));
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = !low;
      mesh.receiveShadow = true;
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      const c = new THREE.Color();
      for (let i = 0; i < mesh.count; i++) {
        mesh.setMatrixAt(i, zero);
        mesh.setColorAt(i, c.set(KIND_COLOURS[kind][i % 4]).multiplyScalar(0.8 + Math.random() * 0.4));
      }
      scene.add(mesh);
      return mesh;
    });
    const n = meshes[0].count * meshes.length;
    pools.set(kind, { meshes, free: Array.from({ length: n }, (_, i) => n - 1 - i) });
  }
  const meshOf = (kind: Kind, slot: number) => {
    const m = pools.get(kind)!.meshes;
    return m[slot % m.length];
  };
  type ChunkData = { chunk: Kind; slot: number; size: number; shape: THREE.Vector3; bornAt: number };
  type PieceData = { piece: THREE.Mesh; offset: THREE.Matrix4 };
  type TreeData = { tree: Tree };

  const trees: Tree[] = [];
  /**
   * What the world needs to put itself back: each felled tree and broken house, undone a while after
   * the last damage near it (the ground itself mends in world/deform on the same clock).
   */
  const mends: { x: number; z: number; due: number; undo: () => void }[] = [];
  const mend = (x: number, z: number, undo: () => void) => mends.push({ x, z, due: now + MEND_AFTER, undo });
  /** Fresh damage near old damage starts its clock again: nothing mends while you are still fighting. */
  const stir = (x: number, z: number, r: number) => {
    for (const m of mends) if (Math.hypot(m.x - x, m.z - z) < r + 25) m.due = now + MEND_AFTER;
  };
  const MAX_TREES = low ? 20 : 80;

  physics.onRemove((b) => {
    const data = b.data as ChunkData | PieceData | TreeData | undefined;
    if (!data) return;
    if ('chunk' in data) {
      const pool = pools.get(data.chunk)!;
      meshOf(data.chunk, data.slot).setMatrixAt(Math.floor(data.slot / SHAPES), new THREE.Matrix4().makeScale(0, 0, 0));
      pool.free.push(data.slot);
    } else if ('piece' in data) scene.remove(data.piece);
    else if ('tree' in data) data.tree.body = null;
  });

  function chunk(kind: Kind, at: THREE.Vector3, v: THREE.Vector3, size: number) {
    const pool = pools.get(kind)!;
    let slot = pool.free.pop();
    if (slot === undefined) {
      // full: recycle the oldest chunk of this kind
      const old = physics.bodies.find((b) => (b.data as ChunkData | undefined)?.chunk === kind);
      if (!old) return;
      physics.remove(old);
      slot = pool.free.pop();
      if (slot === undefined) return;
    }
    // a lump flatter than it is wide: several balls across it, so it lies on its flat side
    const slab = kind === 'sod';
    const long = kind === 'wood' || kind === 'log' || kind === 'splinter' || kind === 'shard';
    const shape = (slab || long ? new THREE.Vector3(rnd(0.85, 1.2), rnd(0.85, 1.1), rnd(0.85, 1.2)) : new THREE.Vector3(rnd(0.7, 1.4), rnd(0.45, 1), rnd(0.7, 1.3))).multiplyScalar(size);
    let spheres: Sphere[];
    if (long) {
      // a row of balls down its length, so it lands lengthways and rolls about its own axis
      const rr = kind === 'log' ? 0.5 * shape.x : kind === 'shard' ? 0.26 * shape.y + 0.03 : kind === 'splinter' ? 0.05 * shape.x + 0.02 : 0.12 * shape.x + 0.04;
      const reach = kind === 'shard' ? 0.85 : kind === 'log' ? 1.15 : 1.1;
      spheres = [[0, 0, -reach * shape.z, rr], [0, 0, 0, rr], [0, 0, reach * shape.z, rr]];
    } else if (slab) {
      // a ball at each corner of the slab's footprint and one in the middle: it lies flat, never rolls
      const rr = Math.max(0.05, shape.y * 0.42);
      const dx = Math.max(0.02, shape.x * 0.95 - rr);
      const dz = Math.max(0.02, shape.z * 0.85 - rr);
      spheres = [[0, 0, 0, rr], [dx, 0, dz, rr], [-dx, 0, dz, rr], [dx, 0, -dz, rr], [-dx, 0, -dz, rr]];
    } else {
      const rr = Math.max(0.05, shape.y * 0.65);
      const dx = Math.max(0, shape.x * 0.95 - rr);
      const dz = Math.max(0, shape.z * 0.8 - rr);
      spheres = [[0, 0, 0, rr]];
      if (dx > 0.05) spheres.push([dx, 0, 0, rr], [-dx, 0, 0, rr]);
      if (dz > 0.05) spheres.push([0, 0, dz, rr], [0, 0, -dz, rr]);
    }
    physics.add({
      at,
      spheres,
      rough: true,
      mass: shape.x * shape.y * shape.z * (kind === 'rock' || kind === 'shard' ? 2600 : kind === 'log' ? 500 : kind === 'wood' || kind === 'splinter' ? 300 : 1600),
      q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6))),
      v,
      w: new THREE.Vector3(rnd(-14, 14), rnd(-14, 14), rnd(-14, 14)).multiplyScalar(Math.min(1, 0.6 / size)),
      data: { chunk: kind, slot, size, shape, bornAt: now } satisfies ChunkData,
    });
  }

  /** A spray of physical chunks from `at`. */
  function spray(kind: Kind, at: THREE.Vector3, n: number, speed: number, size: [number, number], dir?: THREE.Vector3) {
    const count = Math.max(1, Math.round(n * (low ? 0.35 : 1)));
    for (let i = 0; i < count; i++) {
      const v = dir
        ? dir.clone().multiplyScalar(speed * rnd(0.5, 1.1)).add(new THREE.Vector3(rnd(-1, 1), rnd(0.4, 1.2), rnd(-1, 1)).multiplyScalar(speed * 0.4))
        : new THREE.Vector3(rnd(-1, 1), rnd(0.6, 1.6), rnd(-1, 1)).normalize().multiplyScalar(speed * rnd(0.45, 1.1));
      const s = kind === 'wood' || kind === 'log' || kind === 'splinter' || kind === 'sod' ? rnd(size[0], size[1]) : rubbleSize(size[0], size[1]);
      // the big pieces are heavy: they heave up and drop close, the grit flies far
      chunk(kind, at.clone().add(new THREE.Vector3(rnd(-1, 1), rnd(0, 0.6), rnd(-1, 1)).multiplyScalar(1 + s)), v.multiplyScalar(Math.min(1, 0.45 / s + 0.35)), s);
    }
    if (kind === 'wood' || kind === 'sod' || kind === 'log' || kind === 'splinter') return;
    // grit and gravel too fine to be worth a body, and a cloud of dust
    fx.debris(at, Math.round(n * 1.5), speed * 0.9, kind === 'ice' ? 'ice' : 'dirt', { up: 1, size: 0.09 });
    fx.smoke(at, Math.max(1, Math.round(n / 5)), 1.5 + speed * 0.12, kind === 'rock' || kind === 'shard' ? 0x8a8278 : 0x7d6c58);
  }

  // --- trees ---
  const tmpM = new THREE.Matrix4();
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();

  function treeMesh(geo: THREE.BufferGeometry, mat: THREE.Material, colour: THREE.Color) {
    const m = new THREE.InstancedMesh(geo, mat, 1);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.setColorAt(0, colour);
    scene.add(m);
    return m;
  }

  function dropTree(t: Tree) {
    scene.remove(t.bark);
    if (t.leaves) scene.remove(t.leaves);
    if (t.body) physics.remove(t.body);
    trees.splice(trees.indexOf(t), 1);
  }

  /** Pull a tree out and give it a body of spheres from `from` metres up its trunk to its top. */
  function free(f: Forest, hit: { model: number; i: number }, from: number) {
    return freePieces(f, hit, from, []).at(-1) ?? null;
  }

  /**
   * Pull a tree out cut through at `from` (0: whole, from the roots) and again at each height in
   * `more`: what stands below the first cut stays as a stump, and every length between cuts becomes a
   * piece of its own, falling on its own. Pieces come back bottom first.
   */
  function freePieces(f: Forest, hit: { model: number; i: number }, from: number, more: number[]) {
    const got = f.take(hit.model, hit.i);
    if (!got) return [];
    got.matrix.decompose(tmpP, tmpQ, tmpS);
    const base = tmpP.clone();
    const q = tmpQ.clone();
    const scale = tmpS.clone();
    const h = got.height;
    const gone = d.colliders.removeNear(base.x, base.z, 0.6);
    let stumpBody: Body | null = null;
    let stump: Tree | null = null;
    const pieces: Tree[] = [];
    mend(base.x, base.z, () => {
      for (const x of [stump, ...pieces]) if (x && trees.includes(x)) dropTree(x);
      if (stumpBody) physics.remove(stumpBody);
      for (const g of gone) d.colliders.add(g.x, g.z, g.r);
      f.give(hit.model, hit.i);
    });
    let barkGeo = got.bark;
    let leafGeo = got.leaves;
    if (from > 0) {
      // sliced: what stands below the cut stays as a stump
      const cutLocal = from / scale.y;
      const bark = splitByHeight(got.bark, cutLocal);
      barkGeo = bark.above;
      if (got.leaves) leafGeo = splitByHeight(got.leaves, cutLocal).above;
      stump = {
        bark: treeMesh(bark.below, got.barkMat, got.colour),
        leaves: null,
        body: null,
        offset: new THREE.Matrix4(),
        fixed: got.matrix.clone(),
        orig: got.matrix.clone(),
        colour: got.colour.clone(),
        burn: 0,
        burnt: false,
        height: from,
        base,
        landed: true,
        bornAt: now,
      };
      stump.bark.setMatrixAt(0, got.matrix);
      trees.push(stump);
      stumpBody = physics.add({ at: base, spheres: [[0, from - 0.4, 0, 0.42]], mass: Infinity, data: undefined });
      // a fresh cut: bright wood chips fly from it
      spray('splinter', base.clone().setY(base.y + from), 5, 5, [0.2, 0.45]);
      fx.sparks(base.clone().setY(base.y + from), 14, 0xffe2b0, 5, { life: 0.5 });
    }
    // the whole tree's balls, shared out among the pieces by height
    const all: Sphere[] = [];
    const trunkTop = from + (h - from) * 0.55;
    for (let y = from + 0.4; y < trunkTop; y += 1.1) all.push([0, y, 0, Math.max(0.28, 0.06 * h)]);
    const crown = Math.max(1.2, h * 0.16);
    for (let y = trunkTop; y < h - crown * 0.5; y += crown) all.push([0, y, 0, crown]);
    const cuts = [from, ...more.filter((c) => c > from + 0.6 && c < h - 0.6).sort((x, y) => x - y), Infinity];
    for (let k = 0; k < cuts.length - 1; k++) {
      const lo = cuts[k];
      const hi = cuts[k + 1];
      let bark = barkGeo;
      let leaves = leafGeo;
      if (hi < Infinity) {
        const split = splitByHeight(barkGeo, hi / scale.y);
        bark = split.below;
        barkGeo = split.above;
        if (leafGeo) {
          const lsplit = splitByHeight(leafGeo, hi / scale.y);
          leaves = lsplit.below;
          leafGeo = lsplit.above;
        }
        spray('splinter', base.clone().setY(base.y + hi), 3, 6, [0.2, 0.4]);
      }
      const top = Math.min(hi, h);
      const spheres = all.filter((sp) => sp[1] >= lo && sp[1] < top);
      if (!spheres.length) spheres.push([0, (lo + top) / 2, 0, Math.max(0.3, Math.min(0.06 * h, (top - lo) / 2))]);
      const centre = new THREE.Vector3(0, lo + (top - lo) * 0.45, 0);
      const offset = new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z).multiply(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z));
      const t: Tree = {
        bark: treeMesh(bark, got.barkMat, got.colour),
        leaves: leaves ? treeMesh(leaves, got.leafMat, got.colour) : null,
        body: null,
        offset,
        fixed: null,
        orig: got.matrix.clone(),
        colour: got.colour.clone(),
        burn: 0,
        burnt: false,
        height: h,
        base,
        landed: false,
        bornAt: now,
      };
      t.bark.setMatrixAt(0, got.matrix);
      t.leaves?.setMatrixAt(0, got.matrix);
      const len = top - lo;
      t.body = physics.add({ at: base, q, spheres, centre, mass: 120 * h * Math.max(1, len), data: { tree: t } satisfies TreeData });
      trees.push(t);
      pieces.push(t);
    }
    while (trees.filter((x) => x.body || !x.fixed).length > MAX_TREES) {
      const old = trees.find((x) => !x.fixed && !pieces.includes(x));
      if (!old) break;
      dropTree(old);
    }
    return pieces;
  }

  /**
   * A tree caught close in a blast: it does not fall, it comes apart. Its trunk snaps into logs flung
   * end over end, splinters and chips burst out of the breaks, and its crown goes up as a cloud of leaves.
   */
  function shatterTree(f: Forest, hit: { model: number; i: number; x: number; z: number; height: number }, at: THREE.Vector3, force: number) {
    const got = f.take(hit.model, hit.i);
    if (!got) return;
    const gone = d.colliders.removeNear(hit.x, hit.z, 0.6);
    mend(hit.x, hit.z, () => {
      for (const g of gone) d.colliders.add(g.x, g.z, g.r);
      f.give(hit.model, hit.i);
    });
    const h = got.height;
    const g = d.heightAt(hit.x, hit.z);
    const away = new THREE.Vector3(hit.x - at.x, 0, hit.z - at.z).normalize();
    const thick = Math.max(0.3, 0.11 * h);
    const logs = Math.max(2, Math.min(5, Math.round(h / 3)));
    for (let i = 0; i < logs; i++) {
      const y = g + (h * 0.6 * (i + 0.5)) / logs;
      const v = away.clone().multiplyScalar(force * rnd(0.6, 1.1)).add(new THREE.Vector3(rnd(-3, 3), force * rnd(0.5, 0.9) + 3, rnd(-3, 3)));
      chunk('log', new THREE.Vector3(hit.x, y, hit.z), v, thick * rnd(0.85, 1.15));
    }
    const top = new THREE.Vector3(hit.x, g + h * 0.65, hit.z);
    spray('splinter', new THREE.Vector3(hit.x, g + h * 0.3, hit.z), 10, force * 0.9, [0.35, 0.8], away.clone().setY(0.6).normalize());
    spray('wood', top, 5, force * 0.7, [0.15, 0.35]);
    fx.debris(top, low ? 30 : 90, force * 0.6, 'leaf', { up: 1.4, size: 0.14 });
    fx.smoke(top, 2, h * 0.25, 0x5a6a3a);
  }

  /** Light a tree: its crown burns through, its bark goes black. */
  function ignite(t: Tree, k = 1) {
    if (t.burnt) return;
    t.burn = Math.max(t.burn, 0.01 + 0.2 * k);
  }

  /** Every standing tree near x, z, from every forest. */
  function standing(x: number, z: number, r: number) {
    const out: { f: Forest; hit: { model: number; i: number; x: number; z: number; height: number } }[] = [];
    for (const f of d.world.forests) for (const hit of f.near(x, z, r)) out.push({ f, hit });
    return out;
  }

  /** Standing trees already pulled out (stumps, burnt ones) near x, z. */
  const loose = (x: number, z: number, r: number) => trees.filter((t) => (t.body ? t.body.p : t.base).distanceToSquared(tmpP.set(x, (t.body ? t.body.p : t.base).y, z)) < r * r);

  // --- houses: broken into pieces of their own model ---
  const splits = new WeakMap<THREE.BufferGeometry, Chunk[]>();
  const broken = new WeakSet<THREE.Group>();
  function breakHouse(house: THREE.Group, at: THREE.Vector3, power: number, dir?: THREE.Vector3) {
    if (broken.has(house)) return;
    broken.add(house);
    house.updateMatrixWorld(true);
    const s = house.scale.x;
    const pos = new THREE.Vector3();
    house.getWorldPosition(pos);
    const gone = d.colliders.removeNear(pos.x, pos.z, 8);
    const bits: Body[] = [];
    mend(pos.x, pos.z, () => {
      for (const b of bits) physics.remove(b);
      for (const g of gone) d.colliders.add(g.x, g.z, g.r);
      house.visible = true;
      broken.delete(house);
    });
    const q = house.getWorldQuaternion(new THREE.Quaternion());
    const parts = house.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
    const budget = low ? 40 : 160;
    let made = 0;
    for (const part of parts) {
      let pieces = splits.get(part.geometry);
      if (!pieces) {
        pieces = splitByGrid(part.geometry, 2.4 / s, s);
        splits.set(part.geometry, pieces);
      }
      for (const c of pieces) {
        if (made++ > budget) break;
        const world = c.centre.clone().applyMatrix4(part.matrixWorld);
        const mesh = new THREE.Mesh(c.geo, part.material);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.frustumCulled = false;
        scene.add(mesh);
        const local = part.matrix.clone();
        const offset = new THREE.Matrix4().makeScale(s, s, s).multiply(local).multiply(new THREE.Matrix4().makeTranslation(-c.centre.x, -c.centre.y, -c.centre.z));
        const away = world.clone().sub(at);
        const dist = away.length();
        away.setY(0).normalize();
        const k = Math.max(0, 1 - dist / (14 * power));
        const v = (dir ? dir.clone().multiplyScalar(18 * power * k) : away.multiplyScalar(16 * power * k)).add(new THREE.Vector3(rnd(-1, 1), rnd(0.5, 1.5) * 9 * power * k, rnd(-1, 1)));
        const r = Math.min(c.radius * 0.75, 1.6);
        const piece = physics.add({ at: world, q, spheres: [[0, 0, 0, r]], rough: true, mass: 900 * r * r * r, v, w: new THREE.Vector3(rnd(-3, 3), rnd(-3, 3), rnd(-3, 3)).multiplyScalar(k + 0.2), data: { piece: mesh, offset } satisfies PieceData });
        bits.push(piece);
      }
    }
    house.visible = false;
    fx.smoke(pos.clone().setY(pos.y + 3), 18, 4.5, 0x6b6258);
    spray('wood', pos.clone().setY(pos.y + 3), 30, 12 * power, [0.25, 0.5]);
    spray('splinter', pos.clone().setY(pos.y + 2), 16, 14 * power, [0.3, 0.7]);
    d.thud(1.6, pos);
  }
  // --- small things in the world: smashed apart, never left hanging over a hole ---
  const smashed = new Set<Prop>();
  function smash(p: Prop, from: THREE.Vector3, force: number) {
    if (smashed.has(p)) return;
    smashed.add(p);
    p.obj.visible = false;
    const gone = d.colliders.removeNear(p.x, p.z, p.r);
    mend(p.x, p.z, () => {
      for (const g of gone) d.colliders.add(g.x, g.z, g.r);
      p.settle(d.heightAt(p.x, p.z));
      p.obj.visible = true;
      smashed.delete(p);
    });
    const g = d.heightAt(p.x, p.z);
    const at = new THREE.Vector3(p.x, g + 0.3, p.z);
    const away = new THREE.Vector3(p.x - from.x, 0, p.z - from.z);
    if (away.lengthSq() < 1e-4) away.set(rnd(-1, 1), 0, rnd(-1, 1));
    away.normalize().setY(0.8).normalize();
    // the fire's own logs and ring of stones, flung apart still burning
    for (let i = 0; i < 5; i++) chunk('log', at.clone().add(new THREE.Vector3(rnd(-0.4, 0.4), rnd(0, 0.3), rnd(-0.4, 0.4))), away.clone().multiplyScalar(force * rnd(0.5, 1)).add(new THREE.Vector3(rnd(-2, 2), rnd(1, 3), rnd(-2, 2))), rnd(0.18, 0.26));
    spray('rock', at, 9, force * 0.6, [0.12, 0.25], away);
    spray('splinter', at, 6, force * 0.7, [0.12, 0.3], away);
    fx.sparks(at, low ? 30 : 90, 0xff8a2a, force * 0.5, { life: 2, g: -2, drag: 1, up: 1 });
    fires.push({ at: at.clone().addScaledVector(away, 2.5), r: 2, until: now + 10 });
  }
  const propsNear = (x: number, z: number, r: number) => (d.world.props ?? []).filter((p) => !smashed.has(p) && Math.hypot(p.x - x, p.z - z) < r + p.r);

  const housesNear = (x: number, z: number, r: number) =>
    d.world.houses.filter((h) => !broken.has(h) && h.visible && Math.hypot(h.position.x - x, h.position.z - z) < r + 7);

  const fires: { at: THREE.Vector3; r: number; until: number }[] = [];
  const api = {
    physics,
    /**
     * An explosion at `at`: a crater `radius` across (power 1 is the bomb), trees within reach
     * uprooted and thrown, those beyond knocked flat and set alight, houses blown apart, and earth
     * and rock flung out to land in heaps.
     */
    blast(at: THREE.Vector3, radius: number, power: number, o: { burn?: boolean; ice?: boolean } = {}) {
      // everything hits far harder than it looks on paper: reach and force well past the spell's own numbers
      const R = radius * RUIN_REACH;
      const F = power * RUIN_FORCE;
      stir(at.x, at.z, R * 2);
      const g = d.heightAt(at.x, at.z);
      d.ground.shatter(at.x, at.z, R * 0.62, Math.min(5.5, 0.4 * R * power));
      d.world.scar(at.x, at.z, R * 0.95, 'earth', 1);
      if (o.burn !== false) d.world.scar(at.x, at.z, R * 1.3, 'char', o.ice ? 0 : 0.95);
      if (o.burn !== false && !o.ice) {
        // embers left glowing on the floor, cooling and going out one by one
        for (let i = 0, n = low ? 16 : 70; i < n; i++) {
          const a = rnd(0, Math.PI * 2);
          const r = Math.sqrt(Math.random()) * R * 0.9;
          const x = at.x + Math.cos(a) * r;
          const z = at.z + Math.sin(a) * r;
          fx.mote(new THREE.Vector3(x, d.heightAt(x, z) + 0.08, z), new THREE.Vector3(0, 0.05, 0), rnd(3, 9), rnd(0.08, 0.2), i % 3 ? 0xff5a14 : 0xffa040, 0, 0, -0.1);
        }
      }
      const mid = new THREE.Vector3(at.x, g + 0.6, at.z);
      const n = Math.min(power, 3) * RUIN_COUNT;
      spray(o.ice ? 'ice' : 'dirt', mid, 26 * n, 15 * F, [0.18, 0.5]);
      spray('rock', mid, 8 * n, 13 * F, [0.2, 0.55]);
      // the bedrock under it cracks into long sharp splinters of stone
      spray('shard', mid, 9 * n, 14 * F, [0.25, 0.6]);
      // the top of the ground comes up in whole slabs of turf, heaved out and tipped over round the rim
      spray('sod', mid, 8 * n, 9 * F, [0.22, 0.5]);
      // a ring of earth thrown out low and fast, so the rim is a wall of flying ground, not one fountain
      for (let i = 0, ring = low ? 4 : 10; i < ring; i++) {
        const a = (i / ring) * Math.PI * 2 + rnd(-0.2, 0.2);
        const out = new THREE.Vector3(Math.cos(a), 0.55, Math.sin(a)).normalize();
        const p = new THREE.Vector3(at.x + out.x * R * 0.4, g + 0.4, at.z + out.z * R * 0.4);
        spray(i % 2 ? 'dirt' : 'shard', p, 2 * n, 16 * F, [0.2, 0.5], out);
      }
      physics.blast(at, R * 2.2, 16 * F);
      for (const { f, hit } of standing(at.x, at.z, R * 2.2)) {
        const dist = Math.hypot(hit.x - at.x, hit.z - at.z);
        const k = 1 - dist / (R * 2.2);
        if (dist < R * 0.55) {
          shatterTree(f, hit, at, 16 * F * (0.5 + k));
          continue;
        }
        const t = free(f, hit, 0);
        if (!t?.body) continue;
        const away = new THREE.Vector3(hit.x - at.x, 0, hit.z - at.z).normalize();
        if (dist < R * 1.2) {
          // uprooted and thrown, spinning
          t.body.v.copy(away).multiplyScalar(14 * F * k).setY(10 * F * k + 4);
          t.body.w.set(away.z, 0, -away.x).multiplyScalar(-2.5 * F).add(new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)));
          spray('dirt', new THREE.Vector3(hit.x, d.heightAt(hit.x, hit.z) + 0.3, hit.z), 6, 6, [0.15, 0.3]);
        } else {
          // knocked flat, away from the blast
          t.body.w.set(away.z, 0, -away.x).multiplyScalar(-1.6 * k - 0.35);
          t.body.v.copy(away).multiplyScalar(2 * k);
        }
        if (o.burn !== false && !o.ice && dist < R * 1.6) ignite(t, k);
      }
      for (const t of loose(at.x, at.z, R * 2)) if (o.burn !== false && !o.ice) ignite(t, 0.6);
      for (const h of housesNear(at.x, at.z, R * 1.3)) breakHouse(h, at, F);
      for (const p of propsNear(at.x, at.z, R * 1.6)) smash(p, at, 14 * F);
    },
    /**
     * A cut along a line (Sever, Crimson Domain): every tree it crosses is sliced through at `height`
     * and falls along the cut, houses in its path are split and slide apart, and the ground is gouged.
     */
    slice(from: THREE.Vector3, dir: THREE.Vector3, len: number, half: number, height: number, gouge = true) {
      stir(from.x + dir.x * len * 0.5, from.z + dir.z * len * 0.5, len * 0.5);
      for (const { f, hit } of standing(from.x + dir.x * len * 0.5, from.z + dir.z * len * 0.5, len * 0.5 + half)) {
        if (!inLine(from, dir, len, half + 0.6, hit)) continue;
        const cut = Math.min(hit.height * 0.7, Math.max(0.5, height - d.heightAt(hit.x, hit.z)));
        // a blade that cuts a tree cuts it through again and again: it comes down in lengths
        const rest = hit.height - cut;
        const more = [cut + rest * rnd(0.22, 0.32), cut + rest * rnd(0.45, 0.55), cut + rest * rnd(0.68, 0.78)];
        const pieces = freePieces(f, hit, cut, low ? more.slice(0, 1) : more);
        pieces.forEach((t, k) => {
          if (!t.body) return;
          // each length slides off the one under it the way the cut was moving, a little sideways
          const side = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(rnd(-0.5, 0.5));
          const fall = dir.clone().add(side).normalize();
          t.body.w.copy(new THREE.Vector3().crossVectors(UP, fall)).multiplyScalar(0.5 + k * 0.4).add(new THREE.Vector3(rnd(-0.6, 0.6), rnd(-0.6, 0.6), rnd(-0.6, 0.6)));
          t.body.v.copy(fall).multiplyScalar(2 + k * 2.2).setY(k * 1.2);
        });
      }
      for (const p of propsNear(from.x + dir.x * len * 0.5, from.z + dir.z * len * 0.5, len * 0.5 + half)) if (inLine(from, dir, len, half + p.r + 0.6, p)) smash(p, from, 6);
      for (const h of housesNear(from.x + dir.x * len * 0.5, from.z + dir.z * len * 0.5, len * 0.5)) {
        if (inLine(from, dir, len, half + 6, h.position)) breakHouse(h, from, 1.4, dir.clone().multiplyScalar(0.9));
      }
      if (gouge) {
        const bx = from.x + dir.x * len;
        const bz = from.z + dir.z * len;
        d.ground.trench(from.x, from.z, bx, bz, 1.4, 1.1);
        for (let s = 0; s < len; s += 2) d.world.scar(from.x + dir.x * s, from.z + dir.z * s, 1.3, 'earth', 0.9);
        // the ground splits along the cut and throws up stone and earth to both sides
        const m = new THREE.Vector3(from.x + dir.x * len * 0.5, 0, from.z + dir.z * len * 0.5);
        m.y = d.heightAt(m.x, m.z) + 0.3;
        const side = new THREE.Vector3(dir.z, 0.8, -dir.x).normalize();
        spray(Math.random() < 0.5 ? 'shard' : 'dirt', m, 2, 9, [0.15, 0.4], Math.random() < 0.5 ? side : side.set(-side.x, side.y, -side.z));
      }
    },
    /**
     * A trench torn from a to b (Eclipse): w wide, depth deep, everything in it erased or flung aside.
     * `start`: where the blast set out; nothing behind it is torn up.
     */
    tear(a: THREE.Vector3, b: THREE.Vector3, w0: number, depth0: number, start?: THREE.Vector3) {
      const w = w0 * 1.5;
      const depth = depth0 * 1.8;
      stir(b.x, b.z, w * 3);
      d.ground.trench(a.x, a.z, b.x, b.z, w, depth, start);
      const dir = new THREE.Vector3(b.x - a.x, 0, b.z - a.z);
      const len = dir.length();
      dir.divideScalar(len || 1);
      for (let s = 0; s < len; s += 2) {
        const x = a.x + dir.x * s;
        const z = a.z + dir.z * s;
        const room = start ? (x - start.x) * dir.x + (z - start.z) * dir.z : Infinity;
        if (room <= 0) continue;
        d.world.scar(x, z, Math.min(w * 1.3, room), 'char', 0.9);
        d.world.scar(x, z, Math.min(w * 0.8, room), 'earth', 1);
      }
      for (const { f, hit } of standing(a.x + dir.x * len * 0.5, a.z + dir.z * len * 0.5, len * 0.5 + w * 3)) {
        if (!inLine(a, dir, len, w * 3, hit)) continue;
        const side = new THREE.Vector3(hit.x - a.x, 0, hit.z - a.z);
        if (Math.abs(side.x * dir.z - side.z * dir.x) < w * 1.2) {
          shatterTree(f, hit, new THREE.Vector3(hit.x, 0, hit.z).addScaledVector(dir, -2), 22);
          continue;
        }
        const t = free(f, hit, 0);
        if (!t?.body) continue;
        const off = side.x * dir.z - side.z * dir.x;
        const out = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(Math.sign(off) || 1);
        t.body.v.copy(out).multiplyScalar(16).addScaledVector(dir, 12).setY(14);
        t.body.w.set(rnd(-4, 4), rnd(-4, 4), rnd(-4, 4));
        ignite(t, 1);
      }
      for (const h of housesNear(a.x + dir.x * len * 0.5, a.z + dir.z * len * 0.5, len * 0.5 + w)) if (inLine(a, dir, len, w + 7, h.position)) breakHouse(h, a, 3, dir);
      for (const p of propsNear(a.x + dir.x * len * 0.5, a.z + dir.z * len * 0.5, len * 0.5 + w * 3)) if (inLine(a, dir, len, w * 3 + p.r, p)) smash(p, a, 20);
      physics.blast(b, w * 4, 30);
    },
    /** Sprays of earth or ice along the way of a moving blast (Eclipse's path). */
    plough(at: THREE.Vector3, dir: THREE.Vector3, power: number) {
      const side = new THREE.Vector3(dir.z, 0, -dir.x);
      const g = d.heightAt(at.x, at.z);
      for (const s of [-1, 1]) spray(['dirt', 'rock', 'shard', 'sod'][Math.floor(Math.random() * 4)] as Kind, new THREE.Vector3(at.x, g + 0.5, at.z), 6 * power, 15 * power, [0.2, 0.55], side.clone().multiplyScalar(s).setY(0.9).normalize());
    },
    /** Set fire to everything burnable within r of at. */
    burn(at: THREE.Vector3, r0: number) {
      const r = r0 * 1.4;
      stir(at.x, at.z, r);
      for (const { f, hit } of standing(at.x, at.z, r)) {
        const t = free(f, hit, 0);
        if (!t?.body) continue;
        // a burning tree that has not been knocked over stays standing: pin it where it is
        physics.remove(t.body);
        t.body = null;
        t.fixed = t.orig;
        t.bark.setMatrixAt(0, t.orig);
        t.bark.instanceMatrix.needsUpdate = true;
        if (t.leaves) {
          t.leaves.setMatrixAt(0, t.orig);
          t.leaves.instanceMatrix.needsUpdate = true;
        }
        ignite(t, 1);
      }
      for (const t of loose(at.x, at.z, r)) ignite(t, 1);
      d.world.scar(at.x, at.z, r, 'char', 0.8);
    },
    /**
     * Tear the world up into a field round `centre` for one frame (a black hole, a whirlwind): trees
     * near its foot are uprooted, houses there break apart, clods are ripped out of the ground, and
     * every loose body is drawn in, swirled and lifted.
     */
    vortex(centre: THREE.Vector3, foot: THREE.Vector3, radius0: number, dt: number, o: { pull: number; swirl: number; lift: number; rip: number; dig?: number }) {
      const radius = radius0 * 1.5;
      stir(foot.x, foot.z, radius);
      physics.pull(centre, radius, o.pull, o.swirl, o.lift, dt);
      const reach = radius * 0.6;
      for (const { f, hit } of standing(foot.x, foot.z, reach)) {
        if (Math.random() > dt * 3) continue;
        // right in the heart of it a tree is torn to pieces; further out it is pulled up whole
        if (Math.hypot(hit.x - foot.x, hit.z - foot.z) < reach * 0.45) {
          shatterTree(f, hit, foot, 10);
          continue;
        }
        const t = free(f, hit, 0);
        if (t?.body) t.body.v.set(0, 6, 0);
      }
      for (const h of housesNear(foot.x, foot.z, reach * 0.6)) breakHouse(h, foot, 0.9);
      for (const p of propsNear(foot.x, foot.z, reach)) smash(p, foot, 8);
      for (let rips = o.rip * 3 * dt * (low ? 0.4 : 1); rips > 0; rips--) {
        if (rips < 1 && Math.random() > rips) break;
        const a = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random()) * reach;
        const x = foot.x + Math.cos(a) * r;
        const z = foot.z + Math.sin(a) * r;
        const g = d.heightAt(x, z);
        chunk((['dirt', 'dirt', 'rock', 'shard', 'sod'] as Kind[])[Math.floor(Math.random() * 5)], new THREE.Vector3(x, g + 0.3, z), new THREE.Vector3(0, rnd(4, 9), 0), rnd(0.2, 0.6));
        if (o.dig && Math.random() < 0.15) {
          d.ground.crater(x, z, rnd(2, 4), o.dig * 1.8);
          d.world.scar(x, z, 3, 'earth', 0.8);
        }
      }
    },
    /** Flames left burning on the ground round `at` for `secs`, setting light to anything in reach. */
    blaze(at: THREE.Vector3, r: number, secs: number) {
      fires.push({ at: at.clone(), r, until: now + secs });
      api.burn(at, r * 0.8);
    },
    /** Ground cracked open round `at` (a power-up's burst). */
    quake(at: THREE.Vector3, r0: number) {
      const r = r0 * 2;
      stir(at.x, at.z, r);
      d.ground.crater(at.x, at.z, r * 0.5, 0.7);
      d.world.scar(at.x, at.z, r * 0.8, 'earth', 0.7);
      spray('shard', new THREE.Vector3(at.x, d.heightAt(at.x, at.z) + 0.3, at.z), 20, 9, [0.2, 0.45]);
      physics.blast(at, r * 1.5, 9);
      for (const { f, hit } of standing(at.x, at.z, r)) {
        const t = free(f, hit, 0);
        if (!t?.body) continue;
        const away = new THREE.Vector3(hit.x - at.x, 0, hit.z - at.z).normalize();
        t.body.w.set(away.z, 0, -away.x).multiplyScalar(-1.2);
      }
    },
    update(dt: number, t: number) {
      now = t;
      // whatever still stands sits on the ground as it is now, not where the ground was
      for (const p of d.world.props ?? []) if (!smashed.has(p)) p.settle(d.heightAt(p.x, p.z));
      // the world puts itself back: trees stand again, houses rebuild, the rubble is cleared away
      for (let i = mends.length - 1; i >= 0; i--)
        if (now >= mends[i].due) {
          const m = mends[i];
          mends.splice(i, 1);
          m.undo();
        }
      if (Math.floor(now) !== Math.floor(now - dt))
        for (const b of [...physics.bodies]) {
          const c = b.data as ChunkData | undefined;
          if (c && 'chunk' in c && now - c.bornAt > MEND_AFTER && !mends.some((m) => Math.hypot(m.x - b.p.x, m.z - b.p.z) < 30)) physics.remove(b);
        }
      physics.step(dt);
      // draw every body where it is
      for (const b of physics.bodies) {
        const data = b.data as ChunkData | PieceData | TreeData | undefined;
        if (!data) continue;
        if ('chunk' in data) {
          tmpM.compose(b.p, b.q, data.shape);
          // a heavy lump slamming down kicks up dust
          if (data.size > 0.28 && b.v.y < -8 && Math.random() < (low ? 0.15 : 0.5) && b.p.y - d.heightAt(b.p.x, b.p.z) < data.size + 0.3)
            fx.smoke(tmpP.set(b.p.x, b.p.y, b.p.z), 1, 1.2 + data.size * 3, data.chunk === 'rock' ? 0x8a8278 : 0x7a6a56);
          meshOf(data.chunk, data.slot).setMatrixAt(Math.floor(data.slot / SHAPES), tmpM);
        } else if ('piece' in data) {
          data.piece.matrix.compose(b.p, b.q, tmpS.setScalar(1)).multiply(data.offset);
        } else if ('tree' in data) {
          const tr = data.tree;
          tmpM.compose(b.p, b.q, tmpS.setScalar(1)).multiply(tr.offset);
          tr.bark.setMatrixAt(0, tmpM);
          tr.bark.instanceMatrix.needsUpdate = true;
          if (tr.leaves) {
            tr.leaves.setMatrixAt(0, tmpM);
            tr.leaves.instanceMatrix.needsUpdate = true;
          }
          // a falling tree hitting the ground: dust and a thud
          if (!tr.landed && b.v.y < -6 && b.p.y - d.heightAt(b.p.x, b.p.z) < 2.5) {
            tr.landed = true;
            fx.smoke(b.p.clone().setY(d.heightAt(b.p.x, b.p.z) + 0.5), 6, 3, 0x7a6e5c);
            spray('wood', b.p.clone(), 4, 5, [0.15, 0.3]);
            d.thud(0.9, b.p);
          }
        }
      }
      for (const pool of pools.values()) for (const m of pool.meshes) m.instanceMatrix.needsUpdate = true;
      // fires on the ground: tongues of flame and smoke over the burnt patch
      for (let i = fires.length - 1; i >= 0; i--) {
        const f = fires[i];
        if (now > f.until) {
          fires.splice(i, 1);
          continue;
        }
        const n = Math.ceil(f.r * (low ? 0.3 : 1));
        for (let j = 0; j < n; j++) {
          const a = Math.random() * Math.PI * 2;
          const r = Math.sqrt(Math.random()) * f.r;
          const x = f.at.x + Math.cos(a) * r;
          const z = f.at.z + Math.sin(a) * r;
          fx.mote(tmpP.set(x, d.heightAt(x, z) + 0.2, z), new THREE.Vector3(rnd(-0.4, 0.4), rnd(2, 4.5), rnd(-0.4, 0.4)), rnd(0.35, 0.8), rnd(0.4, 1), j % 3 ? 0xff6a1a : 0xffb030, -1, 0.8, -0.4);
        }
        // a thick column of smoke rising off the burning ground
        if (Math.random() < dt * (low ? 4 : 10)) fx.smoke(tmpP.set(f.at.x + rnd(-f.r, f.r) * 0.6, d.heightAt(f.at.x, f.at.z) + rnd(1, 4), f.at.z + rnd(-f.r, f.r) * 0.6), 1, f.r * rnd(0.35, 0.6), Math.random() < 0.5 ? 0x1e1b19 : 0x3a332d);
      }
      // burning trees: flames climb through the crown, it blackens, the leaves go, embers rise
      for (const tr of trees) {
        if (tr.burn <= 0 || tr.burnt) continue;
        tr.burn = Math.min(1, tr.burn + dt / 7);
        const at = tr.body ? tr.body.p : tr.base;
        const top = tr.body ? at : tmpP.set(tr.base.x, tr.base.y + tr.height * 0.6, tr.base.z);
        const flames = low ? 1 : 4;
        for (let i = 0; i < flames; i++) {
          const p = new THREE.Vector3(top.x + rnd(-1, 1) * tr.height * 0.12, top.y + rnd(-0.3, 0.4) * tr.height * 0.3, top.z + rnd(-1, 1) * tr.height * 0.12);
          fx.mote(p, new THREE.Vector3(rnd(-0.5, 0.5), rnd(2.5, 5), rnd(-0.5, 0.5)), rnd(0.4, 0.9), rnd(0.5, 1.1), i % 3 ? 0xff7a1c : 0xffc24a, -1, 0.8, -0.3);
        }
        if (Math.random() < 0.4) fx.smoke(top.clone().setY(top.y + tr.height * 0.25), 1, 3.4, 0x1e1b19);
        const k = 1 - tr.burn * 0.92;
        const c = tr.colour.clone().multiplyScalar(k);
        tr.bark.setColorAt(0, c);
        if (tr.bark.instanceColor) tr.bark.instanceColor.needsUpdate = true;
        if (tr.leaves) {
          tr.leaves.setColorAt(0, c.clone().lerp(new THREE.Color(0x1a0d05), tr.burn));
          if (tr.leaves.instanceColor) tr.leaves.instanceColor.needsUpdate = true;
        }
        if (tr.burn >= 1) {
          tr.burnt = true;
          if (tr.leaves) tr.leaves.visible = false;
          fx.sparks(top, 30, 0xffa040, 5, { g: -2, life: 2, drag: 1 });
        }
      }
    },
    dispose() {
      for (const t of [...trees]) dropTree(t);
      for (const b of [...physics.bodies]) physics.remove(b);
      for (const pool of pools.values()) scene.remove(...pool.meshes);
    },
  };
  return api;
}

export type Destruction = ReturnType<typeof createDestruction>;
