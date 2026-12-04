import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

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

/** Bow tips and string rest point in bow space: grip at the origin, bow up +y, shooting along +z. */
const TIP = new THREE.Vector3(0, 0.68, -0.08);
const BRACE = -0.17;

/** A recurve bow: tapered limbs bending away from the archer, tips curling back, a leather grip. */
function bowGeometry() {
  const limb = (s: number) =>
    new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.07 * s, 0.015),
      new THREE.Vector3(0, 0.22 * s, 0.045),
      new THREE.Vector3(0, 0.42 * s, 0.03),
      new THREE.Vector3(0, 0.58 * s, -0.035),
      new THREE.Vector3(0, 0.66 * s, -0.04),
      new THREE.Vector3(TIP.x, TIP.y * s, TIP.z),
    ]);
  const limbs: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) {
    const g = new THREE.TubeGeometry(limb(s), 24, 0.024, 8);
    // taper toward the tips: shrink each ring by how far along the limb it is
    const p = g.attributes.position;
    const c = limb(s);
    for (let i = 0; i < p.count; i++) {
      const ring = Math.floor(i / 7) / 24;
      const centre = c.getPoint(ring);
      const k = 1 - ring * 0.6;
      p.setXYZ(i, centre.x + (p.getX(i) - centre.x) * k, centre.y + (p.getY(i) - centre.y) * k, centre.z + (p.getZ(i) - centre.z) * k * 1.6);
    }
    g.computeVertexNormals();
    limbs.push(g);
  }
  const riser = new THREE.CylinderGeometry(0.022, 0.022, 0.16, 8);
  const grip = new THREE.CylinderGeometry(0.027, 0.027, 0.11, 10);
  return { limbs: mergeGeometries(limbs), riser, grip };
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
  const geo = bowGeometry();
  const bow = new THREE.Group();
  const limbs = new THREE.Mesh(geo.limbs, wood);
  const riser = new THREE.Mesh(geo.riser, darkWood);
  const grip = new THREE.Mesh(geo.grip, leather);
  for (const m of [limbs, riser, grip]) m.castShadow = true;
  const stringGeo = new THREE.BufferGeometry().setFromPoints([TIP.clone(), new THREE.Vector3(0, 0, BRACE), TIP.clone().setY(-TIP.y)]);
  const string = new THREE.Line(stringGeo, new THREE.LineBasicMaterial({ color: '#e8e2d0' }));
  const nocked = arrowObject();
  bow.add(limbs, riser, grip, string, nocked);
  bow.visible = false;
  scene.add(bow);

  const flights: Flight[] = [];
  let next = 0;
  const m = new THREE.Matrix4();
  const x = new THREE.Vector3();
  const y = new THREE.Vector3();
  const z = new THREE.Vector3();
  const local = new THREE.Vector3();
  const inv = new THREE.Matrix4();

  /** Orient `o` with +z along `dir` and +y as close to `upHint` as that allows. */
  function orient(o: THREE.Object3D, at: THREE.Vector3, dir: THREE.Vector3, upHint: THREE.Vector3) {
    z.copy(dir).normalize();
    x.crossVectors(upHint, z).normalize();
    y.crossVectors(z, x);
    m.makeBasis(x, y, z).setPosition(at);
    o.matrixAutoUpdate = false;
    o.matrix.copy(m);
    o.matrixWorldNeedsUpdate = true;
  }

  return {
    /** Bow in the hand: grip at `hand`, pointing along `dir`; the string pulled to `nock`. */
    hold(hand: THREE.Vector3, dir: THREE.Vector3, nock: THREE.Vector3 | null, showArrow: boolean) {
      bow.visible = true;
      // cant the bow a touch, as archers do
      orient(bow, hand, dir, y.set(0.18, 1, 0).normalize());
      bow.updateMatrixWorld(true);
      inv.copy(bow.matrixWorld).invert();
      // the drawing hand sets where the string meets the arrow (never in front of the brace)
      if (nock) local.copy(nock).applyMatrix4(inv);
      else local.set(0, 0, BRACE);
      local.set(0, 0, Math.min(BRACE, local.z));
      const p = stringGeo.attributes.position as THREE.BufferAttribute;
      p.setXYZ(1, local.x, local.y, local.z);
      p.needsUpdate = true;
      nocked.visible = showArrow;
      nocked.position.copy(local);
    },
    /** Slung across the back: centred at `at`, with the archer facing `facing`. */
    sling(at: THREE.Vector3, facing: THREE.Vector3) {
      bow.visible = true;
      const across = local.crossVectors(facing, y.set(0, 1, 0)).normalize();
      // diagonal over the shoulder, string toward the body
      orient(bow, at, z.copy(facing).negate(), y.set(0, 1, 0).addScaledVector(across, 0.7).normalize());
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
