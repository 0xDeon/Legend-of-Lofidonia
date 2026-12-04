import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/**
 * The riding horse: "Horse" by henrysteve973 (CC-BY-4.0, see docs/models.md), built for the game by
 * tools/blender/prep_horse.py. It comes saddled, rigged and with its own animation: idles, grazing,
 * walk, gallop, jumps, bucking and death. Walk, trot and gallop are blended from the clips by ground speed.
 */
const URL = '/models/animals/stallion/scene.gltf';
let loading: Promise<GLTF> | null = null;

/** Ground speed (m/s) at which the walk and gallop clips play at their own pace, feet not sliding. */
export const WALK_SPEED = 1.8;
export const GALLOP_SPEED = 9;

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** How much of each gait at a ground speed (m/s): they cross-fade so the horse never snaps between them. */
export function gaitMix(speed: number) {
  const trot = smooth(2.2, 3.6, speed) * (1 - smooth(7, 9, speed));
  const gallop = smooth(7, 9, speed);
  return { walk: Math.max(0, 1 - trot - gallop), trot, gallop };
}

/**
 * Clip weights and play rates at a ground speed. There is no trot clip: a trot is the walk quickened,
 * handing over to a slow gallop.
 */
export function gaitClips(speed: number) {
  const moving = smooth(0.05, 0.6, speed);
  const g = smooth(3.5, 6, speed);
  return {
    idle: 1 - moving,
    walk: moving * (1 - g),
    gallop: moving * g,
    walkRate: clamp(speed / WALK_SPEED, 0.5, 2.2),
    gallopRate: clamp(speed / GALLOP_SPEED, 0.6, 1.4),
  };
}

export type HorseRig = {
  object: THREE.Group;
  /** speed in m/s drives the gait */
  drive(speed: number): void;
  play(what: 'idle' | 'walk' | 'trot' | 'run' | 'eat' | 'die', rate?: number): void;
  update(dt: number): void;
  /** In the air (vertical speed, m/s) or back on the ground (null). */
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
  const bone = (re: RegExp) => {
    let found: THREE.Object3D | null = null;
    model.traverse((o) => {
      if (!found && re.test(o.name)) found = o;
    });
    return found as THREE.Object3D | null;
  };

  // measured standing in its idle (the bind pose holds the head low), from the skinned vertices (the
  // model's nodes are scaled, so plain bounding boxes are no use)
  const stand = gltf.animations.find((c) => c.name.endsWith('|1 Ilde'));
  if (stand) {
    const pose = new THREE.AnimationMixer(model);
    pose.clipAction(stand).play();
    pose.update(0);
    pose.stopAllAction();
  }
  const meshes: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });
  const skinBox = (list: THREE.SkinnedMesh[], step = 7) => {
    const b = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const m of list) {
      m.skeleton.update();
      const n = m.geometry.attributes.position.count;
      for (let i = 0; i < n; i += step) b.expandByPoint(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
    }
    return b;
  };
  model.updateMatrixWorld(true);
  // face +z
  const head = bone(/^BN_Head_00/)!.getWorldPosition(new THREE.Vector3());
  const tail = bone(/^BN_Tail_00/)!.getWorldPosition(new THREE.Vector3());
  const turn = new THREE.Group();
  turn.rotation.y = -Math.atan2(head.x - tail.x, head.z - tail.z);
  turn.add(model);
  const object = new THREE.Group();
  object.add(turn);
  object.updateMatrixWorld(true);
  // stand on y = 0, centred; about 1.6 m at the withers to start with (the stables scale it to suit the riders)
  const box = skinBox(meshes);
  const centre = box.getCenter(new THREE.Vector3());
  const k = (1.6 / (box.max.y - box.min.y)) * 1.55;
  turn.position.set(-centre.x, -box.min.y, -centre.z);
  object.scale.setScalar(k);
  object.updateMatrixWorld(true);

  let passenger: THREE.Object3D | null = null;
  // the spine under the saddle: the seat rises and falls with it through the gait
  const spine = bone(/^BN_Spine_02/);
  const sp = new THREE.Vector3();
  const spineRest = spine ? object.worldToLocal(spine.getWorldPosition(sp)).y : 0;
  // the rider sits on the model's own saddle: over the middle of the two stirrup leathers, on the top
  // of the back there plus the saddle's thickness; the point rides on the horse's root
  const sl = bone(/^BN_L_Stirrup_048_051$/);
  const sr = bone(/^BN_R_Stirrup_049_052$/);
  const body = meshes.find((m) => (m.material as THREE.Material).name === 'Horse');
  if (sl && sr && body) {
    const c = sl.getWorldPosition(new THREE.Vector3()).add(sr.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    const v = new THREE.Vector3();
    let back = -Infinity;
    const n = body.geometry.attributes.position.count;
    for (let i = 0; i < n; i++) {
      body.getVertexPosition(i, v).applyMatrix4(body.matrixWorld);
      if (Math.hypot(v.x - c.x, v.z - c.z) < 0.12) back = Math.max(back, v.y);
    }
    const seat = new THREE.Object3D();
    seat.name = 'passenger';
    seat.position.copy(object.worldToLocal(c.setY((Number.isFinite(back) ? back : c.y) + 0.08)));
    object.add(seat);
    passenger = seat;
  }
  const seatRest = passenger?.position.y ?? 0;

  // clips: in place (the game moves the horse), looped unless one-shot
  const clip = (name: string) => {
    const src = gltf.animations.find((a) => a.name.endsWith(`|${name}`) || a.name === name);
    if (!src) return null;
    const c = src.clone();
    for (const t of c.tracks) {
      if (!/^BN_Root_01_01\.position$/.test(t.name) && !/^_rootJoint\.position$/.test(t.name)) continue;
      for (let i = 3; i < t.values.length; i += 3) (t.values[i] = t.values[0]), (t.values[i + 2] = t.values[2]);
    }
    return c;
  };
  const mixer = new THREE.AnimationMixer(model);
  const act = (name: string, once = false) => {
    const c = clip(name);
    if (!c) return null;
    const a = mixer.clipAction(c);
    if (once) (a.loop = THREE.LoopOnce), (a.clampWhenFinished = true);
    a.enabled = true;
    a.setEffectiveWeight(0).play();
    return a;
  };
  const idle = act('1 Ilde');
  const walk = act('Walk');
  const gallop = act('Gallop');
  const eat = act('6 Eat');
  const jump = act('Jump_Run', true);
  const die = act('Death', true);
  if (jump) jump.stop();
  if (die) die.stop();

  let speed = 0;
  let grazeWant = 0;
  let graze = 0;
  let air = 0;
  let airborne = false;
  let dead = false;
  const w = (a: THREE.AnimationAction | null, weight: number, rate = 1) => {
    if (!a) return;
    a.setEffectiveWeight(weight);
    a.setEffectiveTimeScale(rate);
  };

  return {
    object,
    drive(v) {
      speed = v;
      if (v > 0.3) grazeWant = 0;
    },
    play(what, rate = 1) {
      // free horses: stand or graze; a gait name with a rate is treated as a speed
      if (what === 'eat') grazeWant = 1;
      else if (what === 'die') {
        dead = true;
        die?.reset().play();
      } else if (what === 'idle') {
        grazeWant = 0;
        speed = 0;
      } else speed = (what === 'walk' ? WALK_SPEED : what === 'trot' ? 4.5 : GALLOP_SPEED + 2) * rate;
    },
    speedOf: () => null,
    leap(vy) {
      if (vy !== null && !airborne) jump?.reset().play();
      airborne = vy !== null;
    },
    update(dt) {
      air += ((airborne ? 1 : 0) - air) * Math.min(1, dt * (airborne ? 12 : 6));
      graze += (grazeWant - graze) * Math.min(1, dt * 1.5);
      const g = gaitClips(speed);
      const live = dead ? 0 : 1 - air;
      w(idle, g.idle * (1 - graze) * live);
      w(eat, g.idle * graze * live);
      w(walk, g.walk * live, g.walkRate);
      w(gallop, g.gallop * live, g.gallopRate);
      w(jump, dead ? 0 : air);
      w(die, dead ? 1 : 0);
      mixer.update(dt);
      if (passenger && spine) {
        object.updateMatrixWorld(true);
        const dy = object.worldToLocal(spine.getWorldPosition(sp)).y - spineRest;
        passenger.position.y = seatRest + dy;
      }
    },
  };
}
