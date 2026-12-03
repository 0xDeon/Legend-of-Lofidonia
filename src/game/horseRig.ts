import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * The riding horse ("Horse" by LostBoyz2078, CC-BY-NC, see docs/models.md). The model comes rigged but
 * without animation, so its gaits are made here, from speed: a four-beat walk, a diagonal trot and a
 * transverse gallop, blended as the horse speeds up, plus breathing, grazing and a swishing tail.
 */
const URL = '/models/animals/horse/scene.gltf';
let loading: Promise<GLTF> | null = null;

type Leg = { upper: THREE.Object3D; mid: THREE.Object3D; low: THREE.Object3D; end: THREE.Object3D | null; hind: boolean; key: 'LF' | 'RF' | 'LH' | 'RH' };

/** Footfall pattern of a gait: when in the cycle each leg lifts, how long it stays down, how far it swings. */
type Gait = { offset: Record<Leg['key'], number>; duty: number; swing: number; flex: number; stride: number; bob: number; rock: number };
const WALK: Gait = { offset: { LH: 0, LF: 0.25, RH: 0.5, RF: 0.75 }, duty: 0.62, swing: 0.3, flex: 0.55, stride: 1.8, bob: 0.025, rock: 0.015 };
const TROT: Gait = { offset: { LH: 0, RF: 0, RH: 0.5, LF: 0.5 }, duty: 0.45, swing: 0.38, flex: 0.95, stride: 2.9, bob: 0.045, rock: 0.02 };
// gallop: the hind pair lands close together, then the front pair; then all four hooves leave the ground
const GALLOP: Gait = { offset: { LH: 0, RH: 0.08, LF: 0.36, RF: 0.44 }, duty: 0.3, swing: 0.62, flex: 1.25, stride: 5.6, bob: 0.11, rock: 0.16 };

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

/** How much of each gait at a ground speed (m/s): they cross-fade so the horse never snaps between them. */
export function gaitMix(speed: number) {
  const trot = smooth(2.2, 3.6, speed) * (1 - smooth(7, 9, speed));
  const gallop = smooth(7, 9, speed);
  return { walk: Math.max(0, 1 - trot - gallop), trot, gallop };
}

/**
 * Hoof travel for one leg at its cycle phase `p` (0..1): `angle` swings it (+ forward), `lift` is how far
 * the lower joints fold. Down for the first `duty` of the cycle, sweeping back; then lifted and carried forward.
 */
export function legPose(p: number, g: Gait) {
  const q = ((p % 1) + 1) % 1;
  if (q < g.duty) return { angle: g.swing * (1 - (2 * q) / g.duty), lift: 0 };
  const s = (q - g.duty) / (1 - g.duty);
  return { angle: g.swing * (2 * THREE.MathUtils.smootherstep(s, 0, 1) - 1), lift: Math.sin(Math.PI * s) };
}

export type HorseRig = {
  object: THREE.Group;
  /** speed in m/s drives the gait */
  drive(speed: number): void;
  play(what: 'idle' | 'walk' | 'trot' | 'run' | 'eat' | 'die', rate?: number): void;
  update(dt: number): void;
  /** In the air (vertical speed, m/s) or back on the ground (null): legs tuck, body pitches with the arc. */
  leap(vy: number | null): void;
  speedOf(): null;
};

export async function createHorseRig(): Promise<HorseRig> {
  loading ??= new GLTFLoader().loadAsync(URL);
  const gltf = await loading;
  const model = SkeletonUtils.clone(gltf.scene);
  model.traverse((o) => {
    o.frustumCulled = false;
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  const bone = (part: string) => {
    let found: THREE.Object3D | null = null;
    model.traverse((o) => {
      if (!found && o.name.startsWith(part)) found = o;
    });
    return found as THREE.Object3D | null;
  };

  // stand on y = 0, centred, facing +z (the model faces +x)
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const centre = box.getCenter(new THREE.Vector3());
  model.position.set(-centre.x, -box.min.y, -centre.z);
  const bobber = new THREE.Group();
  bobber.add(model);
  const turn = new THREE.Group();
  turn.rotation.y = -Math.PI / 2;
  turn.add(bobber);
  const object = new THREE.Group();
  // about 1.6 m at the withers to start with; the stables scale it to suit the riders
  object.scale.setScalar(1.6 / (box.max.y - box.min.y) * 1.55);
  object.add(turn);

  const legs: Leg[] = [];
  for (const [side, S] of [['L', 'L'], ['R', 'R']] as const) {
    const fu = bone(`Bip001_${side}_UpperArm`);
    const fm = bone(`Bip001_${side}_Forearm`);
    const fl = bone(`Bip001_${side}_Hand`);
    if (fu && fm && fl) legs.push({ upper: fu, mid: fm, low: fl, end: null, hind: false, key: `${S}F` });
    const hu = bone(`Bip001_${side}_Thigh`);
    const hm = bone(`Bip001_${side}_Calf`);
    const hl = bone(`Bip001_${side}_HorseLink`);
    const he = bone(`Bip001_${side}_Foot`);
    if (hu && hm && hl) legs.push({ upper: hu, mid: hm, low: hl, end: he, hind: true, key: `${S}H` });
  }
  const spine = [bone('Bip001_Spine_'), bone('Bip001_Spine1_')].filter(Boolean) as THREE.Object3D[];
  const pelvis = bone('Bip001_Pelvis_');
  const neck = [bone('Bip001_Neck_'), bone('Bip001_Neck1_')].filter(Boolean) as THREE.Object3D[];
  const head = bone('Bip001_Head_');
  const tail = [1, 2, 3, 4].map((i) => bone(`Tail_Bone00${i}`)).filter(Boolean) as THREE.Object3D[];
  const posed = [...legs.flatMap((l) => [l.upper, l.mid, l.low, l.end]), pelvis, ...spine, ...neck, head, ...tail].filter(Boolean) as THREE.Object3D[];
  const rest = new Map(posed.map((b) => [b, b.quaternion.clone()]));

  // turn a bone about an axis given in the model's own space (+x forward, +y up, +z the horse's right)
  const pq = new THREE.Quaternion();
  const mq = new THREE.Quaternion();
  const r = new THREE.Quaternion();
  const inv = new THREE.Quaternion();
  const SIDE = new THREE.Vector3(0, 0, 1);
  const UP = new THREE.Vector3(0, 1, 0);
  function turnBone(b: THREE.Object3D | null, axis: THREE.Vector3, angle: number) {
    if (!b?.parent || Math.abs(angle) < 1e-5) return;
    model.getWorldQuaternion(mq);
    b.parent.getWorldQuaternion(pq);
    pq.premultiply(mq.invert());
    inv.copy(pq).invert();
    r.setFromAxisAngle(axis, angle);
    b.quaternion.premultiply(inv.multiply(r).multiply(pq)).normalize();
  }

  let speed = 0;
  let phase = 0;
  let t = Math.random() * 10;
  let graze = 0;
  let grazeWant = 0;
  const seed = Math.random() * 10;
  let airborne = false;
  let airVy = 0;
  let air = 0;

  return {
    object,
    drive(v) {
      speed = v;
      if (v > 0.3) grazeWant = 0;
    },
    play(what, rate = 1) {
      // free horses: stand or graze; a gait name with a rate is treated as a speed
      if (what === 'eat') grazeWant = 1;
      else if (what === 'idle') {
        grazeWant = 0;
        speed = 0;
      } else speed = (what === 'walk' ? 1.7 : what === 'trot' ? 5 : 11) * rate;
    },
    speedOf: () => null,
    leap(vy) {
      airborne = vy !== null;
      if (vy !== null) airVy = vy;
    },
    update(dt) {
      t += dt;
      air += ((airborne ? 1 : 0) - air) * Math.min(1, dt * (airborne ? 12 : 9));
      // in a leap the hinds drive back on the way up and fold under on the way down
      const down = Math.min(1, Math.max(0, 0.5 - airVy * 0.12));
      graze += (grazeWant - graze) * Math.min(1, dt * 1.5);
      const mix = gaitMix(speed);
      // cycles per second, from the stride length of the gaits in play
      const stride = mix.walk * WALK.stride + mix.trot * TROT.stride + mix.gallop * GALLOP.stride;
      const moving = smooth(0.05, 0.6, speed);
      phase = (phase + (speed / stride) * dt) % 1;
      for (const b of posed) b.quaternion.copy(rest.get(b)!);
      model.updateMatrixWorld(true);

      // legs: the gaits blended
      for (const leg of legs) {
        let angle = 0;
        let lift = 0;
        for (const [g, w] of [[WALK, mix.walk], [TROT, mix.trot], [GALLOP, mix.gallop]] as const) {
          if (w < 1e-3) continue;
          const p = legPose(phase + g.offset[leg.key], g);
          angle += p.angle * w;
          lift += p.lift * w * g.flex;
        }
        // in the gallop the stride is long and uneven: fronts reach far and tuck high, hinds drive far back
        const gw = mix.gallop;
        if (gw > 0) {
          if (!leg.hind) angle *= 1 + gw * (angle > 0 ? 0.45 : 0.1);
          else angle *= 1 + gw * (angle < 0 ? 0.35 : 0.2);
          if (!leg.hind) lift *= 1 + gw * 0.35;
        }
        angle *= moving;
        lift *= moving;
        // a leap: fronts tuck up high, hinds push off then fold
        const tuckA = leg.hind ? -0.55 * (1 - down) + 0.3 * down : 0.6;
        const tuckL = leg.hind ? 0.35 * (1 - down) + 1.2 * down : 1.6;
        angle += (tuckA - angle) * air;
        lift += (tuckL - lift) * air;
        if (leg.hind) {
          // hip swing; the stifle and hock fold the leg up under the body; the fetlock curls
          turnBone(leg.upper, SIDE, angle * 0.9);
          turnBone(leg.mid, SIDE, lift * 0.45);
          turnBone(leg.low, SIDE, -lift * 0.85);
          turnBone(leg.end, SIDE, lift * 0.5);
        } else {
          // shoulder swing; the knee folds the cannon back and up; the fetlock curls under
          turnBone(leg.upper, SIDE, angle);
          turnBone(leg.mid, SIDE, -lift * 1.05);
          turnBone(leg.low, SIDE, -lift * 0.6);
        }
      }

      // body: up and down twice a stride in walk and trot, a rocking-horse pitch in the gallop
      // walk and trot rise twice a stride; the gallop rises once, highest in the moment all hooves are off the ground
      const bob = (mix.walk * WALK.bob + mix.trot * TROT.bob) * Math.abs(Math.sin(phase * Math.PI * 2)) + mix.gallop * GALLOP.bob * (0.5 + 0.5 * Math.sin((phase - 0.6) * Math.PI * 2));
      bobber.position.y = (bob * moving * (1 - air)) / object.scale.x / (turn.scale.x || 1);
      // nose up as it rises, down as it comes in to land
      bobber.rotation.z = Math.max(-0.22, Math.min(0.28, airVy * 0.05)) * air;
      const rock = mix.gallop * GALLOP.rock * Math.sin(phase * Math.PI * 2 + 0.6) * moving;
      // the back flexes: gathered under itself as the hinds land, stretched out as the fronts reach
      for (const s of spine) turnBone(s, SIDE, rock * 0.5);
      turnBone(pelvis, SIDE, -rock * 0.6);
      // neck: balances the gallop, nods in the walk, breathes at rest, comes down to graze
      const nod = mix.walk * Math.sin(phase * Math.PI * 4) * 0.06 * moving;
      const breathe = Math.sin(t * 1.3 + seed) * 0.02 * (1 - moving);
      turnBone(neck[0] ?? null, SIDE, -rock * 1.1 - nod + breathe - graze * 0.75);
      turnBone(neck[1] ?? null, SIDE, -graze * 0.35);
      turnBone(head, SIDE, nod * 0.5 - graze * 0.25 + Math.sin(t * 0.7 + seed) * 0.04 * (1 - moving));
      turnBone(head, UP, Math.sin(t * 0.37 + seed) * 0.12 * (1 - moving));
      // tail: an idle swish, carried higher at speed
      tail.forEach((b, i) => {
        turnBone(b, UP, Math.sin(t * (1.1 + i * 0.15) + seed + i * 0.6) * (0.12 + 0.06 * i) * (1 - 0.6 * moving));
        if (i === 0) turnBone(b, SIDE, 0.25 * mix.gallop * moving);
      });
    },
  };
}
