import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BowPose } from '../characters/archer';

/** Arrow speed (m/s) at no draw and at full draw. */
export const ARROW_SPEED: [number, number] = [22, 62];
export const ARROW_DAMAGE = 36;
const GRAVITY = 9.8;
const MAX_ARROWS = 40;
const STUCK_SECONDS = 25;

const wood = new THREE.MeshStandardMaterial({ color: '#7a4f2a', roughness: 0.7 });
const darkWood = new THREE.MeshStandardMaterial({ color: '#4a2e18', roughness: 0.75 });
const leather = new THREE.MeshStandardMaterial({ color: '#3b2518', roughness: 0.95 });
const steel = new THREE.MeshStandardMaterial({ color: '#b9bec4', roughness: 0.35, metalness: 0.85 });
const feather = new THREE.MeshStandardMaterial({ color: '#d9d2c3', roughness: 0.9, side: THREE.DoubleSide });
const featherRed = new THREE.MeshStandardMaterial({ color: '#a8322a', roughness: 0.9, side: THREE.DoubleSide });
const tracer = new THREE.MeshBasicMaterial({ color: '#ffd98a', transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false });

/**
 * Bow space: the centre of the grip at the origin, the bow up +y, shooting along +z, the string behind at -z.
 * A recurve about 1.5 m tip to tip for a grown man (scaled to each archer's arms).
 */
const STRING_TIP = new THREE.Vector3(0, 0.725, -0.205);
/** Braced string's distance behind the grip. */
const BRACE = STRING_TIP.z;
/** How far the tips flex back at full draw, and how much a full draw is (bow-space metres behind the brace). */
const FLEX_BACK = 0.1;
const FULL_DRAW = 0.55;

/** One limb's centre line (y, z) from the riser to the tip. */
const LIMB: [number, number][] = [
  [0.2, -0.012], [0.32, -0.042], [0.44, -0.088], [0.55, -0.135], [0.635, -0.172], [0.69, -0.19], [0.725, -0.183], [0.752, -0.158], [0.768, -0.128],
];

/**
 * Recurve limbs: flat and wide at the riser, tapering to narrow tips that sweep back toward the archer and then
 * curl forward again. Each vertex remembers how far along its limb it is (`along`) so the limb can flex.
 */
function limbGeometry() {
  const RING = 10;
  const SEG = 28;
  const pos: number[] = [];
  const along: number[] = [];
  const idx: number[] = [];
  const t = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const sign of [1, -1]) {
    const c = new THREE.CatmullRomCurve3(LIMB.map(([y, z]) => new THREE.Vector3(0, y * sign, z)));
    const base = pos.length / 3;
    for (let i = 0; i <= SEG; i++) {
      const u = i / SEG;
      const p = c.getPoint(u);
      c.getTangent(u, t);
      n.set(0, -t.z, t.y).normalize();
      const w = 0.021 * (1 - u * 0.62);
      const th = 0.0075 * (1 - u * 0.35);
      for (let k = 0; k < RING; k++) {
        const a = (k / RING) * Math.PI * 2;
        pos.push(Math.cos(a) * w, p.y + n.y * Math.sin(a) * th, p.z + n.z * Math.sin(a) * th);
        along.push(u);
      }
    }
    for (let i = 0; i < SEG; i++)
      for (let k = 0; k < RING; k++) {
        const a = base + i * RING + k;
        const b = base + i * RING + ((k + 1) % RING);
        if (sign < 0) idx.push(a, a + RING, b, b, a + RING, b + RING);
        else idx.push(a, b, a + RING, b, b + RING, a + RING);
      }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { geo: g, base: Float32Array.from(pos), along: Float32Array.from(along) };
}

/** Riser: the stiff handle above and below the grip; the arrow is shot off the hand, over the index knuckle. */
function riserGeometry() {
  const upper = new THREE.BoxGeometry(0.02, 0.15, 0.038).translate(-0.005, 0.13, 0.004);
  const lower = new THREE.BoxGeometry(0.026, 0.15, 0.038).translate(0, -0.13, 0.004);
  return mergeGeometries([upper, lower]);
}

/** An arrow along +z, its nock at the origin: shaft, steel broadhead, three fletches. */
function arrowObject() {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.72, 6).rotateX(Math.PI / 2).translate(0, 0, 0.36), darkWood);
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.07, 4).rotateX(Math.PI / 2).translate(0, 0, 0.755), steel);
  g.add(shaft, head);
  // a faint golden streak behind it while it flies, so a shot can be followed by eye
  const trail = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.018, 2.4, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, -1.2), tracer);
  trail.name = 'trail';
  g.add(trail);
  const vane = new THREE.Shape();
  vane.moveTo(0, 0);
  vane.lineTo(0.11, 0);
  vane.quadraticCurveTo(0.06, 0.03, 0.0, 0.028);
  vane.closePath();
  const vg = new THREE.ShapeGeometry(vane).rotateY(-Math.PI / 2).translate(0, 0, 0.03);
  for (let k = 0; k < 3; k++) {
    const v = new THREE.Mesh(vg, k === 0 ? featherRed : feather);
    v.rotation.z = (k / 3) * Math.PI * 2;
    g.add(v);
  }
  g.traverse((o) => (o.castShadow = true));
  return g;
}

export type ArrowEvent = 'loose' | 'flesh' | 'wood' | 'ground';
/** Set by the game's audio so the bow stays free of the audio engine (and testable in node). */
export const bowSounds: { on: ((e: ArrowEvent, at: THREE.Vector3) => void) | null } = { on: null };

type Flight = { obj: THREE.Group; pos: THREE.Vector3; vel: THREE.Vector3; flying: boolean; stuckAt: number; damage: number };

/**
 * The bow and its arrows. The bow is posed in the archer's left hand each frame (or slung across
 * the back), its string bending back to the drawing hand; loosed arrows fly on a ballistic arc,
 * turn to face where they're going, and stick where they land.
 */
export function createBow(scene: THREE.Scene) {
  const limb = limbGeometry();
  const bow = new THREE.Group();
  const limbs = new THREE.Mesh(limb.geo, wood);
  const riser = new THREE.Mesh(riserGeometry(), darkWood);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, 0.1, 10).scale(1, 1, 1.35), leather);
  for (const m of [limbs, riser, grip]) m.castShadow = true;
  const tip = STRING_TIP;
  const stringGeo = new THREE.BufferGeometry().setFromPoints([tip.clone(), new THREE.Vector3(0, 0, BRACE), tip.clone().setY(-tip.y)]);
  const string = new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: '#efe9d8' }));
  const nocked = arrowObject();
  nocked.getObjectByName('trail')!.visible = false;
  bow.add(limbs, riser, grip, string, nocked);
  bow.visible = false;
  scene.add(bow);

  const flights: Flight[] = [];
  let next = 0;
  let size = 1;
  let flexed = -1;
  let wasHeld = true;
  let twang = 1;
  const rest = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const x = new THREE.Vector3();
  const y = new THREE.Vector3();
  const z = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inv = new THREE.Matrix4();
  const FWD = new THREE.Vector3(0, 0, 1);

  /** Orient `o` with +z along `dir` and +y as close to `upHint` as that allows, scaled by `scale`. */
  function orient(o: THREE.Object3D, at: THREE.Vector3, dir: THREE.Vector3, upHint: THREE.Vector3, scale = 1) {
    z.copy(dir).normalize();
    x.crossVectors(upHint, z).normalize();
    y.crossVectors(z, x);
    m.makeBasis(x, y, z).scale(local.setScalar(scale)).setPosition(at);
    o.matrixAutoUpdate = false;
    o.matrix.copy(m);
    o.matrixWorldNeedsUpdate = true;
  }

  /** Bend the limbs back by `k` (0 braced, 1 full draw): the tips travel most, the string ends with them. */
  function flex(k: number) {
    if (Math.abs(k - flexed) < 0.004) return;
    flexed = k;
    const p = limb.geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = limb.along[i] ** 1.7;
      const by = limb.base[i * 3 + 1];
      p.setXYZ(i, limb.base[i * 3], by - Math.sign(by) * 0.035 * k * u, limb.base[i * 3 + 2] - FLEX_BACK * k * u);
    }
    p.needsUpdate = true;
    const s = stringGeo.attributes.position as THREE.BufferAttribute;
    for (const [i, sign] of [[0, 1], [2, -1]]) s.setXYZ(i, 0, sign * (tip.y - 0.035 * k), tip.z - FLEX_BACK * k);
    s.needsUpdate = true;
  }

  return {
    /** Bow in the archer's hand (see BowPose); the string drawn to the fingers, an arrow on it if `showArrow`. */
    hold(pose: BowPose, showArrow: boolean, dt = 1 / 60) {
      bow.visible = true;
      size = pose.scale;
      orient(bow, pose.grip, pose.forward, pose.up, size);
      bow.updateMatrixWorld(true);
      inv.copy(bow.matrixWorld).invert();
      // the drawing fingers set where the string is held (never in front of the braced string); let go, it
      // snaps home and hums for a moment
      if (wasHeld && !pose.held) twang = 0;
      wasHeld = pose.held;
      twang += dt;
      if (pose.held) local.copy(pose.nock).applyMatrix4(inv);
      else local.set(0, 0, BRACE + Math.sin(twang * 95) * 0.014 * Math.exp(-twang * 14));
      local.z = Math.min(BRACE + (pose.held ? 0 : 0.02), local.z);
      const k = THREE.MathUtils.clamp((BRACE - local.z) / FULL_DRAW, 0, 1);
      flex(k);
      // a braced string is straight; drawn, it follows the fingers
      const held = THREE.MathUtils.smoothstep(BRACE - local.z, 0, 0.03);
      const p = stringGeo.attributes.position as THREE.BufferAttribute;
      p.setXYZ(1, local.x * held, local.y * held, local.z);
      p.needsUpdate = true;
      nocked.visible = showArrow && pose.arrow;
      if (nocked.visible) {
        // nock on the string, shaft over the rest on the bow-hand side
        nocked.position.set(local.x * held, local.y * held, local.z);
        rest.copy(pose.rest).applyMatrix4(inv);
        z.copy(rest).sub(nocked.position).normalize();
        nocked.quaternion.setFromUnitVectors(FWD, z);
        nocked.scale.set(1, 1, pose.arrowLength / size / 0.79);
      }
    },
    /** Slung across the back: centred at `at`, with the archer facing `facing`. */
    sling(at: THREE.Vector3, facing: THREE.Vector3) {
      bow.visible = true;
      flex(0);
      const across = local.crossVectors(facing, y.set(0, 1, 0)).normalize();
      // diagonal over the shoulder, string toward the body
      orient(bow, at, z.copy(facing).negate(), y.set(0, 1, 0).addScaledVector(across, 0.7).normalize(), size);
      const p = stringGeo.attributes.position as THREE.BufferAttribute;
      p.setXYZ(1, 0, 0, BRACE);
      p.needsUpdate = true;
      nocked.visible = false;
    },
    hide() {
      bow.visible = false;
    },
    /** Loose an arrow from `from` along `dir` at `speed`. */
    fire(from: THREE.Vector3, dir: THREE.Vector3, speed: number, damage: number) {
      let f = flights[next % MAX_ARROWS];
      if (!f) {
        f = { obj: arrowObject(), pos: new THREE.Vector3(), vel: new THREE.Vector3(), flying: false, stuckAt: 0, damage: 0 };
        scene.add(f.obj);
        flights.push(f);
      }
      next++;
      f.pos.copy(from);
      f.vel.copy(dir).normalize().multiplyScalar(speed);
      f.flying = true;
      f.damage = damage;
      f.obj.visible = true;
      f.obj.getObjectByName('trail')!.visible = true;
      bowSounds.on?.('loose', from);
    },
    /**
     * Fly every loosed arrow. `strike(from, to, damage)` checks the stretch it covered this frame
     * for a target and returns true if it hit one (the arrow is spent). `solid(x, y, z)`, if given,
     * says whether a point is inside a tree trunk or post, where the arrow sticks.
     */
    update(
      t: number,
      dt: number,
      heightAt: (x: number, z: number) => number,
      strike: (from: THREE.Vector3, to: THREE.Vector3, damage: number) => boolean,
      solid?: (x: number, y: number, z: number) => boolean,
    ) {
      const from = new THREE.Vector3();
      for (const f of flights) {
        if (!f.obj.visible) continue;
        if (!f.flying) {
          if (t - f.stuckAt > STUCK_SECONDS) f.obj.visible = false;
          continue;
        }
        // a few sub-steps so fast arrows can't skip through a rabbit
        for (let s = 0; s < 3 && f.flying; s++) {
          const h = dt / 3;
          from.copy(f.pos);
          f.vel.y -= GRAVITY * h;
          f.pos.addScaledVector(f.vel, h);
          if (strike(from, f.pos, f.damage)) {
            f.flying = false;
            f.obj.visible = false;
            bowSounds.on?.('flesh', f.pos);
            break;
          }
          if (solid?.(f.pos.x, f.pos.y, f.pos.z)) {
            f.flying = false;
            f.stuckAt = t;
            f.obj.getObjectByName('trail')!.visible = false;
            bowSounds.on?.('wood', f.pos);
            break;
          }
          const ground = heightAt(f.pos.x, f.pos.z);
          if (f.pos.y <= ground + 0.02) {
            // bury the head a little and stay there
            f.pos.y = ground + 0.02;
            f.pos.addScaledVector(f.vel.clone().normalize(), 0.12);
            f.flying = false;
            f.stuckAt = t;
            f.obj.getObjectByName('trail')!.visible = false;
            bowSounds.on?.('ground', f.pos);
          }
        }
        if (Math.hypot(f.pos.x, f.pos.z) > 2000) f.obj.visible = false;
        // the arrow's tip leads: nock trails behind along the flight path
        const dir = f.vel.lengthSq() > 1e-6 ? f.vel : z.set(0, -1, 0);
        orient(f.obj, f.pos.clone().addScaledVector(dir.clone().normalize(), -0.76), dir, y.set(0, 1, 0));
      }
    },
  };
}

/** Closest distance in the ground plane between segment a-b and point p, and the height there. */
export function segmentNear(a: THREE.Vector3, b: THREE.Vector3, p: { x: number; z: number }) {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const len2 = vx * vx + vz * vz || 1e-9;
  const u = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / len2));
  return { dist: Math.hypot(a.x + vx * u - p.x, a.z + vz * u - p.z), y: a.y + (b.y - a.y) * u };
}
