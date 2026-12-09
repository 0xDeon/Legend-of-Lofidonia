import * as THREE from 'three/webgpu';

/** Mixamo joint (three strips the ':' from "mixamorig:Hips") to the game's skeleton names. */
const MAP: Record<string, string> = {
  Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'Head', HeadTop_End: 'head_leaf',
};
for (const [side, s] of [['Left', 'l'], ['Right', 'r']] as const) {
  Object.assign(MAP, {
    [`${side}Shoulder`]: `clavicle_${s}`, [`${side}Arm`]: `upperarm_${s}`, [`${side}ForeArm`]: `lowerarm_${s}`, [`${side}Hand`]: `hand_${s}`,
    [`${side}UpLeg`]: `thigh_${s}`, [`${side}Leg`]: `calf_${s}`, [`${side}Foot`]: `foot_${s}`, [`${side}ToeBase`]: `ball_${s}`, [`${side}Toe_End`]: `ball_leaf_${s}`,
  });
  for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
    for (const i of [1, 2, 3]) MAP[`${side}Hand${f}${i}`] = `${f.toLowerCase()}_0${i}_${s}`;
    MAP[`${side}Hand${f}4`] = `${f.toLowerCase()}_04_leaf_${s}`;
  }
}

/** Where each bone points in rest pose (its next joint), used to line up the two rests before copying motion. */
const NEXT: Record<string, string> = { spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'Head' };
for (const s of ['l', 'r']) {
  Object.assign(NEXT, {
    [`clavicle_${s}`]: `upperarm_${s}`, [`upperarm_${s}`]: `lowerarm_${s}`, [`lowerarm_${s}`]: `hand_${s}`, [`hand_${s}`]: `middle_01_${s}`,
    [`thigh_${s}`]: `calf_${s}`, [`calf_${s}`]: `foot_${s}`, [`foot_${s}`]: `ball_${s}`, [`ball_${s}`]: `ball_leaf_${s}`,
  });
  for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) Object.assign(NEXT, { [`${f}_01_${s}`]: `${f}_02_${s}`, [`${f}_02_${s}`]: `${f}_03_${s}`, [`${f}_03_${s}`]: `${f}_04_leaf_${s}` });
}

export const isMixamo = (o: THREE.Object3D) => !!o.getObjectByName('mixamorigHips');

/** Give a Mixamo rig the game's bone names, so weapon mounts, aiming, riding and the shared clips all find its joints. */
export function adoptMixamoNames<T extends THREE.Object3D>(o: T): T {
  o.traverse((b) => {
    const n = b.name.startsWith('mixamorig') ? MAP[b.name.slice(9)] : undefined;
    if (n) b.name = n;
  });
  return o;
}

export function renameMixamoClip(clip: THREE.AnimationClip): THREE.AnimationClip {
  const tracks = clip.tracks.map((t) => {
    const dot = t.name.indexOf('.');
    const bone = t.name.slice(0, dot);
    const n = bone.startsWith('mixamorig') ? MAP[bone.slice(9)] : undefined;
    if (!n) return t;
    const c = t.clone();
    c.name = n + t.name.slice(dot);
    return c;
  });
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

type Rest = { bones: THREE.Object3D[]; byName: Map<string, THREE.Object3D>; q: Map<string, THREE.Quaternion>; p: Map<string, THREE.Vector3> };

function restOf(rig: THREE.Object3D): Rest {
  rig.updateMatrixWorld(true);
  const bones: THREE.Object3D[] = [];
  rig.traverse((o) => (o as THREE.Bone).isBone && bones.push(o));
  const q = new Map<string, THREE.Quaternion>();
  const p = new Map<string, THREE.Vector3>();
  const s = new THREE.Vector3();
  for (const b of bones) {
    const qq = new THREE.Quaternion();
    const pp = new THREE.Vector3();
    b.matrixWorld.decompose(pp, qq, s);
    q.set(b.name, qq);
    p.set(b.name, pp);
  }
  return { bones, byName: new Map(bones.map((b) => [b.name, b])), q, p };
}

const FPS = 30;

/**
 * Build a retargeter from the shared animation library's rig onto another rig with the same joint names but
 * different bone axes and proportions (a Mixamo body). Each joint takes the library joint's world-space turn
 * away from its rest, applied over its own rest once the two rests are lined up bone by bone; the hips'
 * travel is scaled by hip height. Both rigs must be untouched clones in rest pose.
 */
export function libraryRetargeter(src: THREE.Object3D, dst: THREE.Object3D) {
  const S = restOf(src);
  const D = restOf(dst);
  const shared = D.bones.filter((b) => S.byName.has(b.name));
  // line up each target bone's rest direction with the library's (A-pose against T-pose, spine curve)
  const align = new Map<string, THREE.Quaternion>();
  for (const b of shared) {
    const n = NEXT[b.name];
    const a = new THREE.Quaternion();
    if (n && S.p.has(n) && D.p.has(n)) {
      const ds = S.p.get(n)!.clone().sub(S.p.get(b.name)!).normalize();
      const dd = D.p.get(n)!.clone().sub(D.p.get(b.name)!).normalize();
      a.setFromUnitVectors(dd, ds);
    }
    align.set(b.name, a);
  }
  // world rotation each target bone should take for a unit library turn: Align * rest
  const dstRest = new Map(shared.map((b) => [b.name, align.get(b.name)!.clone().multiply(D.q.get(b.name)!)]));
  const srcRestInv = new Map(shared.map((b) => [b.name, S.q.get(b.name)!.clone().invert()]));
  // static world rotation of each target bone's non-bone parent (the armature node)
  const parentStatic = new Map<string, THREE.Quaternion>();
  for (const b of D.bones) if (b.parent && !(b.parent as THREE.Bone).isBone) parentStatic.set(b.name, b.parent.getWorldQuaternion(new THREE.Quaternion()));

  const srcHips = S.byName.get('pelvis')!;
  const dstHips = D.byName.get('pelvis')!;
  const hipRatio = D.p.get('pelvis')!.y / Math.max(1e-6, S.p.get('pelvis')!.y);
  const dstHipsParentInv = dstHips.parent!.matrixWorld.clone().invert();

  const mixer = new THREE.AnimationMixer(src);
  const sq = new THREE.Quaternion();
  const sp = new THREE.Vector3();
  const ss = new THREE.Vector3();
  const world = new Map<string, THREE.Quaternion>();
  const tmp = new THREE.Quaternion();

  return (clip: THREE.AnimationClip): THREE.AnimationClip => {
    const n = Math.max(2, Math.ceil(clip.duration * FPS) + 1);
    const times = new Float32Array(n);
    const rot = new Map(shared.map((b) => [b.name, new Float32Array(n * 4)]));
    const pos = new Float32Array(n * 3);
    const hasPos = clip.tracks.some((t) => t.name === 'pelvis.position');
    const act = mixer.clipAction(clip);
    act.reset().play();
    for (let i = 0; i < n; i++) {
      const t = Math.min(clip.duration, i / FPS);
      times[i] = t;
      act.time = t;
      mixer.update(0);
      src.updateMatrixWorld(true);
      for (const b of D.bones) {
        const parentQ = b.parent && (b.parent as THREE.Bone).isBone ? world.get(b.parent.name)! : parentStatic.get(b.name)!;
        const sb = S.byName.get(b.name);
        let w: THREE.Quaternion;
        if (sb && dstRest.has(b.name)) {
          sb.matrixWorld.decompose(sp, sq, ss);
          w = sq.clone().multiply(srcRestInv.get(b.name)!).multiply(dstRest.get(b.name)!);
          tmp.copy(parentQ).invert().multiply(w);
          rot.get(b.name)!.set([tmp.x, tmp.y, tmp.z, tmp.w], i * 4);
        } else w = parentQ.clone().multiply(b.quaternion);
        world.set(b.name, w);
      }
      if (hasPos) {
        srcHips.matrixWorld.decompose(sp, sq, ss);
        const d = sp.sub(S.p.get('pelvis')!).multiplyScalar(hipRatio).add(D.p.get('pelvis')!).applyMatrix4(dstHipsParentInv);
        pos.set([d.x, d.y, d.z], i * 3);
      }
    }
    act.stop();
    mixer.uncacheAction(clip);
    const tracks: THREE.KeyframeTrack[] = [...rot].map(([name, v]) => new THREE.QuaternionKeyframeTrack(`${name}.quaternion`, times, v));
    if (hasPos) tracks.push(new THREE.VectorKeyframeTrack('pelvis.position', times, pos));
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
  };
}
