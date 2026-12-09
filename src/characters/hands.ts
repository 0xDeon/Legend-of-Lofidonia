import * as THREE from 'three/webgpu';

const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb'] as const;
export type Finger = (typeof FINGERS)[number];
/** Bend per joint (radians, knuckle to tip) for each finger; 0 is the model's rest pose. */
export type HandShape = Record<Finger, [number, number, number]>;

/** Wrapped round a bow grip or a weapon haft. */
export const FIST: HandShape = {
  index: [1.15, 1.35, 0.85],
  middle: [1.3, 1.45, 0.9],
  ring: [1.35, 1.45, 0.9],
  pinky: [1.4, 1.45, 0.9],
  thumb: [0.35, 0.55, 0.45],
};
/** Three fingers hooked on a bowstring at the first crease, the pinky and thumb tucked away. */
export const HOOK: HandShape = {
  index: [0.3, 1.35, 0.55],
  middle: [0.35, 1.4, 0.55],
  ring: [0.45, 1.4, 0.6],
  pinky: [1.2, 1.45, 0.9],
  thumb: [0.55, 0.7, 0.5],
};
/** Just let go: fingers spring open and soft. */
export const OPEN: HandShape = {
  index: [0.12, 0.2, 0.12],
  middle: [0.15, 0.25, 0.15],
  ring: [0.2, 0.3, 0.15],
  pinky: [0.25, 0.35, 0.2],
  thumb: [0.1, 0.15, 0.1],
};

export function mixShape(a: HandShape, b: HandShape, k: number): HandShape {
  const out = {} as HandShape;
  for (const f of FINGERS) out[f] = [0, 1, 2].map((i) => a[f][i] + (b[f][i] - a[f][i]) * k) as [number, number, number];
  return out;
}

const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const m1 = new THREE.Matrix4();
const m2 = new THREE.Matrix4();

/**
 * One hand of a UE-style skeleton (hand_l, index_01_l ...): curls its fingers about their real hinge axes and turns
 * the whole hand to a world-space frame, both measured from the rest pose so they work on any body built on it.
 */
export function createHand(model: THREE.Object3D, side: 'l' | 'r') {
  const get = (n: string) => model.getObjectByName(n) ?? null;
  const hand = get(`hand_${side}`);
  if (!hand) return null;
  const chains = FINGERS.map((f) => [1, 2, 3, 4].map((i) => get(i === 4 ? `${f}_04_leaf_${side}` : `${f}_0${i}_${side}`)));
  const knuckles = chains.slice(0, 4).map((c) => c[0]);
  if (knuckles.some((k) => !k)) return null;

  model.updateMatrixWorld(true);
  const pos = (o: THREE.Object3D, out = new THREE.Vector3()) => o.getWorldPosition(out);
  const wrist = pos(hand);
  const kmid = knuckles.reduce((s, k) => s.add(pos(k!, v1)), new THREE.Vector3()).divideScalar(4);
  // the hand's own frame at rest: along the fingers, across the knuckles toward the index, and out of the palm
  const along = kmid.clone().sub(wrist).normalize();
  const across = pos(knuckles[0]!).sub(pos(knuckles[3]!));
  across.addScaledVector(along, -across.dot(along)).normalize();
  const palm = side === 'l' ? new THREE.Vector3().crossVectors(along, across) : new THREE.Vector3().crossVectors(across, along);
  const handRest = hand.getWorldQuaternion(new THREE.Quaternion());
  const inv = handRest.clone().invert();
  const alongL = along.clone().applyQuaternion(inv);
  const acrossL = across.clone().applyQuaternion(inv);
  const palmL = palm.clone().applyQuaternion(inv);
  const palmLen = wrist.distanceTo(kmid);

  type Joint = { bone: THREE.Object3D; axis: THREE.Vector3; rest: THREE.Quaternion };
  const joints: Joint[][] = chains.map((c, fi) =>
    [0, 1, 2]
      .map((i) => {
        const b = c[i];
        const child = c[i + 1];
        if (!b || !child) return null;
        const dir = pos(child).sub(pos(b)).normalize();
        // fingers bend toward the palm; the thumb folds across it toward the little finger
        const toward = fi === 4 ? palm.clone().addScaledVector(across, -0.8).normalize() : palm;
        const axis = new THREE.Vector3().crossVectors(dir, toward).normalize();
        axis.applyQuaternion(b.getWorldQuaternion(q1).invert());
        return { bone: b, axis, rest: b.quaternion.clone() };
      })
      .filter((j): j is Joint => !!j),
  );
  const bones = [hand, ...joints.flat().map((j) => j.bone)];
  const tq = new THREE.Quaternion();

  return {
    hand,
    /** Every bone this hand moves (for pose blending). */
    bones,
    palmLength: palmLen,
    /** Fingers to `shape` (absolute, from the rest pose). */
    curl(shape: HandShape) {
      FINGERS.forEach((f, fi) => {
        for (const [i, j] of joints[fi].entries()) j.bone.quaternion.copy(j.rest).multiply(tq.setFromAxisAngle(j.axis, shape[f][i]));
      });
    },
    /**
     * Turn the hand so its fingers run along `fingers` and its knuckle line points `indexSide` (toward the index),
     * both world space (the second is made square to the first).
     */
    orient(fingers: THREE.Vector3, indexSide: THREE.Vector3) {
      const f = v1.copy(fingers).normalize();
      const a = v2.copy(indexSide).addScaledVector(f, -indexSide.dot(f)).normalize();
      const p = side === 'l' ? new THREE.Vector3().crossVectors(f, a) : new THREE.Vector3().crossVectors(a, f);
      m1.makeBasis(f, a, p);
      m2.makeBasis(alongL, acrossL, palmL);
      // world = target * localBasis^-1
      q1.setFromRotationMatrix(m1.multiply(m2.transpose()));
      hand.parent!.getWorldQuaternion(q2).invert();
      hand.quaternion.copy(q2.multiply(q1));
    },
    /** Out of the palm, world space, right now. */
    palm(out: THREE.Vector3) {
      return out.copy(palmL).applyQuaternion(hand.getWorldQuaternion(q1));
    },
    /** Where a grip held in the closed fist runs through it (world). */
    fist(out: THREE.Vector3) {
      hand.updateMatrixWorld(true);
      const k = v1.set(0, 0, 0);
      const m = v2.set(0, 0, 0);
      for (let i = 0; i < 4; i++) {
        k.add(pos(chains[i][0]!, out));
        m.add(pos(chains[i][1] ?? chains[i][0]!, out));
      }
      return out.copy(k).add(m).divideScalar(8);
    },
    /** Between the index and middle fingertips' first creases: where a hooked string sits (world). */
    hook(out: THREE.Vector3) {
      hand.updateMatrixWorld(true);
      const a = chains[0][1] ?? chains[0][0]!;
      const b = chains[1][1] ?? chains[1][0]!;
      return pos(a, out).add(pos(b, v1)).multiplyScalar(0.5);
    },
    /** How far the hand reaches past `from` along `dir` (world; bone centres, so add a finger's thickness). */
    extent(dir: THREE.Vector3, from: THREE.Vector3) {
      hand.updateMatrixWorld(true);
      let best = -Infinity;
      for (const b of bones) best = Math.max(best, pos(b, v1).sub(from).dot(dir));
      for (const c of chains) if (c[3]) best = Math.max(best, pos(c[3], v1).sub(from).dot(dir));
      return best;
    },
    /** Index-knuckle side of the hand, world (unit). */
    indexSide(out: THREE.Vector3) {
      return out.copy(acrossL).applyQuaternion(hand.getWorldQuaternion(q1));
    },
  };
}
export type Hand = NonNullable<ReturnType<typeof createHand>>;
