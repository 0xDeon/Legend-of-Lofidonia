import * as THREE from 'three/webgpu';
import type { Character } from '../characters/character';
import { createHorseRig, type HorseRig } from './horseRig';
import { lerpAngle } from './movement';

/** Where the stables stand: Frostfall Meadows, just outside the village, gate facing it. */
export const STABLES = { x: 4, z: 46 };

export type Horse = {
  rig: HorseRig;
  body: HorseBody;
  x: number;
  z: number;
  yaw: number;
  home: { x: number; z: number };
  ridden: boolean;
  next: number;
  /** whistled for: running to the player at `speed`, for `callTime` seconds so far */
  called: boolean;
  speed: number;
  callTime: number;
};

/** A called horse stops this far from the player, on the side it came from. */
export const CALL_STOP = 2.5;
/** Further than this and the horse is brought in from just out of sight behind the player. */
export const CALL_RANGE = 250;
const CALL_GALLOP = 11;
const CALL_ACCEL = 5;
const CALL_BRAKE = 4;
/** A horse that has not arrived in this long (caught on a fence or rock) is brought to the player. */
const CALL_GIVE_UP = 30;

/** Where a called horse stops: `CALL_STOP` short of the player, along the line it is coming in on. */
export function callSpot(horse: { x: number; z: number }, player: { x: number; z: number; yaw: number }) {
  const dx = horse.x - player.x;
  const dz = horse.z - player.z;
  const d = Math.hypot(dx, dz);
  // right on top of the player: stand at their right hand
  const ux = d > 1e-3 ? dx / d : Math.cos(player.yaw);
  const uz = d > 1e-3 ? dz / d : -Math.sin(player.yaw);
  return { x: player.x + ux * CALL_STOP, z: player.z + uz * CALL_STOP };
}

/**
 * One step of a called horse running to `target`: it gathers speed up to a gallop, then eases down so it
 * comes to a stop right there, facing the way it ran.
 */
export function stepCalledHorse(h: { x: number; z: number; yaw: number; speed: number }, target: { x: number; z: number }, dt: number) {
  const dx = target.x - h.x;
  const dz = target.z - h.z;
  const d = Math.hypot(dx, dz);
  if (d < 0.05) return { x: target.x, z: target.z, yaw: h.yaw, speed: 0, arrived: true };
  // fastest speed it can still brake from in the distance left
  const want = Math.min(CALL_GALLOP, Math.sqrt(2 * CALL_BRAKE * d));
  const speed = want > h.speed ? Math.min(want, h.speed + CALL_ACCEL * dt) : want;
  const step = Math.min(Math.max(speed, 0.3) * dt, d);
  const arrived = step >= d;
  return {
    x: h.x + (dx / d) * step,
    z: h.z + (dz / d) * step,
    yaw: d > 0.3 ? lerpAngle(h.yaw, Math.atan2(dx, dz), Math.min(1, dt * 6)) : h.yaw,
    speed: arrived ? 0 : speed,
    arrived,
  };
}

const wood = new THREE.MeshStandardMaterial({ color: '#7a5634', roughness: 0.9 });
const darkWood = new THREE.MeshStandardMaterial({ color: '#4f3720', roughness: 0.9 });
const roofMat = new THREE.MeshStandardMaterial({ color: '#6e2f22', roughness: 0.8 });
const leather = new THREE.MeshStandardMaterial({ color: '#6b3d1c', roughness: 0.55, side: THREE.DoubleSide });
const darkLeather = new THREE.MeshStandardMaterial({ color: '#3b2210', roughness: 0.6, side: THREE.DoubleSide });
const wool = new THREE.MeshStandardMaterial({ color: '#8e2a22', roughness: 0.95, side: THREE.DoubleSide });
const iron = new THREE.MeshStandardMaterial({ color: '#9aa0a6', roughness: 0.35, metalness: 0.8 });

/** How high the horse's back stands at the saddle: sized for our (tall) heroes. */
const BACK_HEIGHT = 1.62;
/** A standing horse's body for collisions: half its length along the spine and its girth. */
const HALF_LENGTH = 0.95;
const BODY_RADIUS = 0.42;
/** How far below the seat the stirrups hang (the built saddle's). */
const STIRRUP_DROP = 0.56;
/** The horse's withers at BACK_HEIGHT, as measured on the model. */
const BASE_WITHERS = 1.6;

/**
 * Withers height (m) of the horse a rider of `height` gets: a riding horse comes up to about the
 * rider's shoulder, so the pair look right together; from a pony to a draft horse at most.
 */
export function horseWithers(height: number) {
  return THREE.MathUtils.clamp(height * 0.9, 1.5, 1.8);
}

/** How far below the seat the stirrups hang for a rider of `height`: the legs bent a little. */
export function stirrupDrop(height: number) {
  return height * 0.27;
}

/**
 * A sheet draped over the horse's back like a saddle or blanket: `length` along the spine, wrapping `span`
 * radians round a barrel of radius `r`, with `lift(u, side)` raising parts of it (pommel, cantle).
 * Built along +z (front) with the top of the back at y = 0.
 */
function drape(length: number, span: number, r: number, lift: (u: number, side: number) => number, U = 24, V = 18) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= U; i++)
    for (let j = 0; j <= V; j++) {
      const u = i / U;
      const v = j / V;
      const side = v * 2 - 1;
      const th = side * (span / 2);
      // rounded corners: the sides are a little shorter than the middle
      const z = (u - 0.5) * length * Math.sqrt(1 - 0.35 * side * side);
      const rr = r + lift(u, side);
      pos.push(rr * Math.sin(th), rr * Math.cos(th) - r, z);
    }
  for (let i = 0; i < U; i++)
    for (let j = 0; j < V; j++) {
      const a = i * (V + 1) + j;
      const b = a + V + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** A saddle for a back of half-width `r`: seat with pommel and cantle, skirts, blanket, girth, stirrups. */
function buildSaddle(r: number) {
  const g = new THREE.Group();
  const top = (side: number) => Math.max(0, 1 - Math.abs(side) * 2.2);
  // wool blanket, longer and wider, under everything
  g.add(new THREE.Mesh(drape(0.95, 2.3, r + 0.01, () => 0), wool));
  // skirts: the broad leather panels down the sides
  g.add(new THREE.Mesh(drape(0.72, 2.0, r + 0.03, () => 0), darkLeather));
  // the seat: dips in the middle, the cantle rises behind and the pommel in front
  const seat = drape(0.62, 1.05, r + 0.05, (u, side) => {
    const cantle = Math.pow(Math.max(0, (0.28 - u) / 0.28), 2) * 0.14;
    const pommel = Math.pow(Math.max(0, (u - 0.8) / 0.2), 2) * 0.12;
    return (cantle + pommel) * top(side) - 0.015 * Math.sin(Math.PI * u) * top(side);
  });
  g.add(new THREE.Mesh(seat, leather));
  // girth strap round the belly
  const girth = new THREE.Mesh(new THREE.TorusGeometry(r + 0.04, 0.012, 6, 40, Math.PI * 1.9), darkLeather);
  girth.rotation.set(0, Math.PI / 2, -Math.PI / 2 + Math.PI * 0.05);
  girth.position.set(0, -r - 0.02, 0.08);
  g.add(girth);
  // stirrup leathers and irons, hanging from under the skirts on each side
  const stirrups: THREE.Object3D[] = [];
  for (const side of [-1, 1]) {
    const hangX = side * (r + 0.04);
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.035, STIRRUP_DROP - 0.06, 0.008), darkLeather);
    strap.position.set(hangX, -(STIRRUP_DROP - 0.06) / 2 - 0.04, 0.05);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.065, 0.011, 8, 20), iron);
    ring.position.set(hangX, -STIRRUP_DROP, 0.05);
    const tread = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.014, 0.05), iron);
    tread.position.set(hangX, -STIRRUP_DROP - 0.058, 0.05);
    ring.rotation.y = Math.PI / 2;
    const foot = new THREE.Object3D();
    foot.position.set(hangX + side * 0.02, -STIRRUP_DROP - 0.02, 0.08);
    g.add(strap, ring, tread, foot);
    stirrups.push(foot);
  }
  g.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.castShadow = m.receiveShadow = true;
  });
  return { group: g, left: stirrups[1], right: stirrups[0] };
}

/** The bits of a horse a rider needs, each frame, in world space. */
export type HorseBody = {
  /** where the rider's hips go (top of the seat), forward along the spine, and the two stirrups */
  frame(): { seat: THREE.Vector3; forward: THREE.Vector3; l: THREE.Vector3; r: THREE.Vector3 };
  /** keep the saddle on the back as the body moves in its gait */
  update(): void;
  /** size the horse to its rider (height in m) */
  fit(riderHeight: number): void;
};

/**
 * A riding horse: the model scaled so its back suits our heroes, a saddle fitted to the measured shape of
 * its back and riding the spine as it moves.
 */
export async function makeHorse(): Promise<{ rig: HorseRig; body: HorseBody }> {
  const rig = await createHorseRig();
  const o = rig.object;
  // measure the back from the bind-pose skin: height and half-width around the middle of the spine
  o.updateMatrixWorld(true);
  const pts: THREE.Vector3[] = [];
  o.traverse((m) => {
    const sm = m as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh || !sm.visible) return;
    sm.skeleton.update();
    const n = sm.geometry.attributes.position.count;
    for (let i = 0; i < n; i += 3) pts.push(sm.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(sm.matrixWorld));
  });
  const box = new THREE.Box3().setFromPoints(pts);
  const midZ = (box.min.z + box.max.z) / 2 + (box.max.z - box.min.z) * 0.02;
  const slice = pts.filter((p) => Math.abs(p.z - midZ) < (box.max.z - box.min.z) * 0.06);
  let backTop = Math.max(...slice.map((p) => p.y));
  const barrel = slice.filter((p) => p.y > backTop - (backTop - box.min.y) * 0.35);
  let half = Math.max(...barrel.map((p) => Math.abs(p.x - (box.min.x + box.max.x) / 2)));
  // grow the animal so the back sits at riding height for our heroes
  const grow = BACK_HEIGHT / backTop;
  o.scale.multiplyScalar(grow);
  backTop *= grow;
  half *= grow;
  const midZWorld = midZ * grow;
  o.updateMatrixWorld(true);

  // the spine bone nearest the saddle carries it through the gait
  let spine: THREE.Object3D | null = null;
  let best = Infinity;
  const wp = new THREE.Vector3();
  o.traverse((b) => {
    if (!(b as THREE.Bone).isBone || !/spine|back/i.test(b.name)) return;
    const d = Math.abs(b.getWorldPosition(wp).z - midZWorld);
    if (d < best) {
      best = d;
      spine = b;
    }
  });
  const restSpineY = spine ? (spine as THREE.Object3D).getWorldPosition(wp).y : backTop;
  const baseScale = o.scale.x;
  let k = 1;
  let fitted = 0;
  let drop = STIRRUP_DROP;
  // a model that comes saddled has a rider's point; it keeps its own saddle and the rider sits there
  let passenger: THREE.Object3D | null = null;
  o.traverse((b) => {
    if (!passenger && /^passenger/i.test(b.name)) passenger = b;
  });
  const saddle = passenger ? null : buildSaddle(half * 1.02);
  // the saddle lives in world units on the horse's (scaled) root
  const holder = new THREE.Group();
  if (saddle) holder.add(saddle.group);
  holder.scale.setScalar(1 / o.scale.x);
  o.add(holder);
  const right = new THREE.Vector3();

  const spinePos = new THREE.Vector3();
  const local = new THREE.Vector3();
  const seat = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const l = new THREE.Vector3();
  const r = new THREE.Vector3();
  const body: HorseBody = {
    update() {
      // follow the spine's rise and fall (and any sway) in the gait
      const dy = spine ? (spine as THREE.Object3D).getWorldPosition(spinePos).y - o.position.y - restSpineY * k : 0;
      local.set(0, (backTop * k + dy) / o.scale.x, (midZWorld * k) / o.scale.x);
      holder.position.copy(local);
    },
    frame() {
      o.updateMatrixWorld(true);
      holder.updateMatrixWorld(true);
      fwd.set(Math.sin(o.rotation.y), 0, Math.cos(o.rotation.y));
      if (saddle) {
        saddle.group.localToWorld(seat.set(0, 0.05, -0.02));
        saddle.left.getWorldPosition(l);
        saddle.right.getWorldPosition(r);
      } else {
        // the model's own saddle: sit on its rider's point; stirrups hang either side of the barrel
        (passenger as unknown as THREE.Object3D).getWorldPosition(seat);
        seat.y += 0.04;
        right.set(fwd.z, 0, -fwd.x);
        l.copy(seat).addScaledVector(right, -(half * k + 0.12)).addScaledVector(fwd, 0.14);
        l.y -= drop;
        r.copy(seat).addScaledVector(right, half * k + 0.12).addScaledVector(fwd, 0.14);
        r.y -= drop;
      }
      return { seat, forward: fwd, l, r };
    },
    fit(riderHeight) {
      if (riderHeight === fitted) return;
      fitted = riderHeight;
      k = horseWithers(riderHeight) / BASE_WITHERS;
      o.scale.setScalar(baseScale * k);
      holder.scale.setScalar(1 / o.scale.x);
      drop = stirrupDrop(riderHeight);
    },
  };
  return { rig, body };
}

const hip = new THREE.Vector3();
const rootAt = new THREE.Vector3();
const reinL = new THREE.Vector3();
const reinR = new THREE.Vector3();
/** Each rider's torso spring: how fast the saddle was moving and where the torso is in its swing. */
const springs = new WeakMap<Character, { y: number; pitch: number; vel: number }>();

/** How far a rider leans forward at a ground speed: upright at a walk, low over the neck at a gallop. */
export function riderLean(speed: number) {
  return 0.03 + 0.09 * THREE.MathUtils.smoothstep(speed, 0.5, 5) + 0.22 * THREE.MathUtils.smoothstep(speed, 6, 11);
}

/**
 * Sit `rider` in the saddle of `body`, facing `yaw`, at the horse's `speed`: hips on the seat, legs astride
 * with the feet in the stirrups, hands on the reins, the torso leaning into speed and swinging on a spring as
 * the horse's back rises and falls under it.
 */
export function seatRider(rider: Character, body: HorseBody, yaw: number, speed = 0, dt = 1 / 60) {
  body.fit(rider.height);
  const f = body.frame();
  rider.root.rotation.set(0, yaw, 0);
  rider.setGrounding(false);
  // upright idle as the base; the legs, hands and lean are posed on top of it
  rider.setOverride('Idle_Loop');
  rider.play('idle');
  let sp = springs.get(rider);
  if (!sp) springs.set(rider, (sp = { y: f.seat.y, pitch: riderLean(speed), vel: 0 }));
  const vy = dt > 0 ? (f.seat.y - sp.y) / dt : 0;
  sp.y = f.seat.y;
  // the saddle rising pitches the torso forward a touch, dropping throws it back; the spring lags and settles
  const target = riderLean(speed) + THREE.MathUtils.clamp(vy * 0.09, -0.12, 0.12);
  sp.vel += (70 * (target - sp.pitch) - 9 * sp.vel) * dt;
  sp.pitch += sp.vel * dt;
  rider.root.position.copy(f.seat);
  const pelvis = rider.root.getObjectByName('pelvis');
  if (pelvis) {
    rider.root.updateMatrixWorld(true);
    pelvis.getWorldPosition(hip);
    rider.root.getWorldPosition(rootAt);
    // root = seat - (pelvis - root): the hips land on the seat, a little above the leather
    rider.root.position.sub(hip.sub(rootAt)).add(hip.set(0, 0.07, 0));
  }
  // the reins: hands low and close, a fist apart just over the pommel
  const rx = f.forward.z;
  const rz = -f.forward.x;
  reinL.copy(f.seat).addScaledVector(f.forward, 0.34).add(hip.set(-rx * 0.09, 0.07, -rz * 0.09));
  reinR.copy(f.seat).addScaledVector(f.forward, 0.34).add(hip.set(rx * 0.09, 0.07, rz * 0.09));
  rider.setStirrups({ l: f.l, r: f.r, forward: f.forward, handL: reinL, handR: reinR, lean: sp.pitch });
}

/** Off the horse: back on the rider's own feet. */
export function unseatRider(rider: Character) {
  rider.setStirrups(null);
  rider.setOverride(null);
}

/** The horse's gait follows its ground speed: walk, trot and gallop blend as it speeds up. */
export function horseGait(rig: HorseRig, speed: number, drag = 1) {
  rig.drive(speed, drag);
}

/** The stables: a paddock with a stall shed and three saddled horses to ride. */
/** Tints for the eight coats a Sui horse can have. */
const COATS = ['#ffffff', '#7a4a2a', '#2b2522', '#d9c7a4', '#9a9a9e', '#b5652e', '#f3efe6', '#5a3a2a'];

export function createStables(
  scene: THREE.Scene,
  heightAt: (x: number, z: number) => number,
  colliders: { add(x: number, z: number, r: number): void; resolve(x: number, z: number, r: number): { x: number; z: number } },
  mine: { coat: number }[] = [],
) {
  const group = new THREE.Group();
  scene.add(group);
  const { x: cx, z: cz } = STABLES;
  const ground = (x: number, z: number) => heightAt(x, z);
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // paddock fence: posts and two rails, a gate gap toward the village (-z)
  const R = 11;
  const N = 22;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const b = ((i + 1) / N) * Math.PI * 2;
    const gate = (a0: number) => Math.abs(Math.atan2(Math.sin(a0 + Math.PI / 2), Math.cos(a0 + Math.PI / 2))) < 0.3;
    const px = cx + Math.cos(a) * R;
    const pz = cz + Math.sin(a) * R;
    box(0.16, 1.4, 0.16, darkWood, px, ground(px, pz) + 0.6, pz);
    colliders.add(px, pz, 0.25);
    if (gate(a) || gate(b)) continue;
    const qx = cx + Math.cos(b) * R;
    const qz = cz + Math.sin(b) * R;
    const len = Math.hypot(qx - px, qz - pz);
    const yaw = Math.atan2(qx - px, qz - pz);
    for (const h of [0.55, 1.05]) box(0.08, 0.1, len, wood, (px + qx) / 2, (ground(px, pz) + ground(qx, qz)) / 2 + h, (pz + qz) / 2, yaw);
    // rails are solid too
    for (let k = 1; k < 3; k++) colliders.add(px + ((qx - px) * k) / 3, pz + ((qz - pz) * k) / 3, 0.3);
  }

  // stall shed along the back (+z) of the paddock: back wall, dividers, a sloping roof
  const sz = cz + 6.5;
  const sy = ground(cx, sz);
  box(10, 2.6, 0.2, wood, cx, sy + 1.3, sz + 1.6);
  for (const dx of [-5, -1.7, 1.7, 5]) box(0.15, 1.5, 3.2, darkWood, cx + dx, sy + 0.75, sz);
  for (const dx of [-5, 5]) box(0.2, 2.6, 0.2, darkWood, cx + dx, sy + 1.3, sz - 1.6);
  const roof = box(10.8, 0.15, 4, roofMat, cx, sy + 2.75, sz);
  roof.rotation.x = -0.18;
  colliders.add(cx - 3.3, sz + 1.6, 1.8);
  colliders.add(cx, sz + 1.6, 1.8);
  colliders.add(cx + 3.3, sz + 1.6, 1.8);
  // a water trough and a hay bale
  box(1.8, 0.45, 0.6, darkWood, cx - 6, ground(cx - 6, cz - 2) + 0.23, cz - 2);
  const hay = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.9, 14), new THREE.MeshStandardMaterial({ color: '#c9a54a', roughness: 1 }));
  hay.rotation.z = Math.PI / 2;
  hay.position.set(cx + 6, ground(cx + 6, cz - 1) + 0.55, cz - 1);
  hay.castShadow = true;
  group.add(hay);

  const horses: Horse[] = [];
  let alive = true;
  [
    { x: cx - 3.4, z: sz - 0.4, yaw: Math.PI },
    { x: cx, z: sz - 0.4, yaw: Math.PI },
    { x: cx + 3.4, z: cz - 1, yaw: 0.6 },
    // the player's own horses from Sui graze inside the paddock
    ...mine.map((_, i) => ({ x: cx - 6 + (i % 5) * 3, z: cz - 6 + Math.floor(i / 5) * 3, yaw: (i * 2.4) % (Math.PI * 2) })),
  ].forEach((p, i) =>
    void makeHorse().then(({ rig, body }) => {
      if (!alive) return;
      const coat = i >= 3 ? COATS[mine[i - 3].coat % COATS.length] : null;
      if (coat) {
        rig.object.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const tint = (x: THREE.Material) => {
            const c = x.clone() as THREE.MeshStandardMaterial;
            c.color?.multiply(new THREE.Color(coat));
            return c;
          };
          m.material = Array.isArray(m.material) ? m.material.map(tint) : tint(m.material);
        });
      }
      scene.add(rig.object);
      horses.push({ rig, body, x: p.x, z: p.z, yaw: p.yaw, home: { x: p.x, z: p.z }, ridden: false, next: 0, called: false, speed: 0, callTime: 0 });
    }),
  );

  return {
    horses,
    /**
     * Keep something of radius `r` at (x, z) out of the standing horses: each body is a capsule along its
     * spine, nose to tail. Returns the corrected position.
     */
    pushOut(x: number, z: number, r: number) {
      for (const h of horses) {
        if (h.ridden) continue;
        const fx = Math.sin(h.yaw);
        const fz = Math.cos(h.yaw);
        // the closest point on the spine segment, then out to the body's surface
        const along = Math.max(-HALF_LENGTH, Math.min(HALF_LENGTH, (x - h.x) * fx + (z - h.z) * fz));
        const cx = h.x + fx * along;
        const cz = h.z + fz * along;
        const dx = x - cx;
        const dz = z - cz;
        const d = Math.hypot(dx, dz);
        const min = BODY_RADIUS + r;
        if (d < min) {
          const k = d > 1e-4 ? min / d : 0;
          x = d > 1e-4 ? cx + dx * k : cx + fz * min;
          z = d > 1e-4 ? cz + dz * k : cz - fx * min;
        }
      }
      return { x, z };
    },
    /** The closest horse nobody is riding, within `r` metres. */
    nearestFree(x: number, z: number, r: number): Horse | null {
      let best: Horse | null = null;
      let bd = r;
      for (const h of horses) {
        const d = Math.hypot(h.x - x, h.z - z);
        if (!h.ridden && d < bd) {
          bd = d;
          best = h;
        }
      }
      return best;
    },
    /**
     * Whistle for `horse` (or the nearest free one): it runs over to stand beside the player. One too far
     * away to hear is brought in from just out of sight behind them. Returns the horse that comes.
     */
    call(player: { x: number; z: number; yaw: number }, horse: Horse | null): Horse | null {
      const h = horse && !horse.ridden ? horse : this.nearestFree(player.x, player.z, Infinity);
      if (!h) return null;
      if (Math.hypot(h.x - player.x, h.z - player.z) > CALL_RANGE) {
        h.x = player.x - Math.sin(player.yaw) * 40;
        h.z = player.z - Math.cos(player.yaw) * 40;
        h.speed = CALL_GALLOP;
        h.yaw = player.yaw;
      }
      h.called = true;
      h.callTime = 0;
      return h;
    },
    /** `rider`: the horse being ridden, moved to where the player is; `player` is where called horses run to. */
    update(dt: number, t: number, rider: { horse: Horse; x: number; z: number; yaw: number; speed: number; y?: number; vy?: number; grounded?: boolean; drag?: number } | null, player?: { x: number; z: number; yaw: number }) {
      for (const h of horses) {
        if (rider && rider.horse === h) {
          h.x = rider.x;
          h.z = rider.z;
          h.yaw = rider.yaw;
          h.called = false;
          horseGait(h.rig, rider.speed, rider.drag);
        } else if (h.called && player) {
          const spot = callSpot(h, player);
          h.callTime += dt;
          const s = h.callTime > CALL_GIVE_UP ? { ...spot, yaw: h.yaw, speed: 0, arrived: true } : stepCalledHorse(h, spot, dt);
          const solid = colliders.resolve(s.x, s.z, BODY_RADIUS);
          h.x = solid.x;
          h.z = solid.z;
          h.yaw = s.yaw;
          h.speed = s.speed;
          horseGait(h.rig, s.speed);
          if (s.arrived) {
            h.called = false;
            h.rig.play('idle');
            h.next = t + 4 + Math.random() * 4;
          }
        } else if (t > h.next) {
          // free horses stand, graze, shift their weight
          h.next = t + 6 + Math.random() * 8;
          h.rig.play(Math.random() < 0.5 ? 'eat' : 'idle');
        }
        // a ridden horse leaps with its rider
        const ridden = rider && rider.horse === h;
        h.rig.leap(ridden && rider.grounded === false ? (rider.vy ?? 0) : null);
        h.rig.object.position.set(h.x, ridden && rider.y !== undefined ? Math.max(ground(h.x, h.z), rider.y) : ground(h.x, h.z), h.z);
        h.rig.object.rotation.y = h.yaw;
        h.rig.update(dt);
        h.body.update();
      }
    },
    dispose() {
      alive = false;
      group.removeFromParent();
      group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      for (const h of horses) h.rig.object.removeFromParent();
    },
  };
}
