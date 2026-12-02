import * as THREE from 'three';

/** Surface the character is climbing, in world space, plus how far along the climbing cycle it is. */
export type ClimbFrame = {
  /** Unit vector up the slope, along its surface. */
  up: THREE.Vector3;
  /** Unit surface normal, pointing out of the slope. */
  normal: THREE.Vector3;
  /** Climbing cycle in [0, 1): one hand-and-opposite-foot move per half cycle. */
  phase: number;
  /** 0..1 how hard the climber is moving (limbs reach further when moving). */
  effort: number;
};

const v = new THREE.Vector3();
const w = new THREE.Vector3();
const q = new THREE.Quaternion();
const pq = new THREE.Quaternion();

/** Turn `bone` (in world space) so the direction from it to `child` points along `want`. */
function aim(bone: THREE.Object3D, child: THREE.Object3D, want: THREE.Vector3) {
  const from = bone.getWorldPosition(new THREE.Vector3());
  const cur = child.getWorldPosition(new THREE.Vector3()).sub(from).normalize();
  q.setFromUnitVectors(cur, want.clone().normalize());
  // world rotation = parentWorld * local; so local' = parentWorld^-1 * q * world
  bone.getWorldQuaternion(pq);
  const parentInv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
  bone.quaternion.copy(parentInv.multiply(q.multiply(pq)));
  bone.updateMatrixWorld(true);
}

/**
 * Two-bone IK: bend upper -> lower -> end so `end` reaches `target`, with the middle joint (elbow or
 * knee) pushed toward `pole`. Works in world space, so it doesn't care how each skeleton's bones are
 * oriented.
 */
export function reach(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3) {
  const a = upper.getWorldPosition(new THREE.Vector3());
  const b = lower.getWorldPosition(new THREE.Vector3());
  const c = end.getWorldPosition(new THREE.Vector3());
  const l1 = a.distanceTo(b);
  const l2 = b.distanceTo(c);
  const toT = target.clone().sub(a);
  const d = THREE.MathUtils.clamp(toT.length(), Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-3);
  const axis = toT.normalize();
  const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const bendDir = pole.clone().sub(a);
  bendDir.sub(v.copy(axis).multiplyScalar(bendDir.dot(axis))).normalize();
  const joint = a.clone().addScaledVector(axis, l1 * cosA).addScaledVector(bendDir, l1 * Math.sqrt(1 - cosA * cosA));
  aim(upper, lower, joint.clone().sub(a));
  const reached = a.clone().addScaledVector(axis, d);
  aim(lower, end, reached.sub(lower.getWorldPosition(w)));
}

type Limb = { upper: THREE.Object3D; lower: THREE.Object3D; end: THREE.Object3D; side: 1 | -1; arm: boolean; len: number };

/**
 * Climbing on all fours: hands grip the slope above the shoulders and feet push off it below the
 * hips. Each half cycle one hand reaches up while the opposite foot steps up (left hand with right
 * foot, then right hand with left foot), the reaching limb lifting off the rock as it moves.
 * Runs after the animation clips each frame and overrides the limbs.
 */
export function createClimbRig(model: THREE.Object3D) {
  const get = (n: string) => model.getObjectByName(n);
  const names: [string, string, string, 1 | -1, boolean][] = [
    ['upperarm_l', 'lowerarm_l', 'hand_l', 1, true],
    ['upperarm_r', 'lowerarm_r', 'hand_r', -1, true],
    ['thigh_l', 'calf_l', 'foot_l', 1, false],
    ['thigh_r', 'calf_r', 'foot_r', -1, false],
  ];
  const limbs: Limb[] = [];
  for (const [u, l, e, side, arm] of names) {
    const upper = get(u);
    const lower = get(l);
    const end = get(e);
    if (upper && lower && end) {
      model.updateMatrixWorld(true);
      const [a, b, c] = [upper, lower, end].map((o) => o.getWorldPosition(new THREE.Vector3()));
      limbs.push({ upper, lower, end, side, arm, len: a.distanceTo(b) + b.distanceTo(c) });
    }
  }
  if (limbs.length < 4) return null;
  const across = new THREE.Vector3();
  const base = new THREE.Vector3();
  const target = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const fromClip = new THREE.Vector3();
  return {
    /** `weight` below 1 keeps some of the playing clip's own hand and foot placement. */
    apply(f: ClimbFrame, weight = 1) {
      model.updateMatrixWorld(true);
      across.crossVectors(f.up, f.normal).normalize();
      for (const limb of limbs) {
        // left hand moves with the right foot: arms and legs on opposite sides share a phase
        const lead = (limb.side === 1) === limb.arm ? 0 : 0.5;
        const p = (f.phase + lead) % 1;
        // 0..0.5 the limb is moving up (lifted off the rock), 0.5..1 it holds and slides down relative to the body
        const moving = p < 0.5;
        const slide = moving ? p / 0.5 : 1 - (p - 0.5) / 0.5;
        const travel = (slide - 0.5) * 0.6 * limb.len * f.effort;
        const lift = moving ? Math.sin(p * 2 * Math.PI) * 0.15 * limb.len * f.effort : 0;
        limb.upper.getWorldPosition(base);
        const side = limb.side * (limb.arm ? 0.3 : 0.16);
        // hands well above the shoulders, feet below the hips, both pressed against the slope
        // reach as a share of the limb's own length, so long and short limbs grip alike
        const along = (limb.arm ? 0.95 : -0.65) * limb.len + travel;
        const inward = (limb.arm ? 0.34 : 0.23) * limb.len;
        target.copy(base).addScaledVector(f.up, along).addScaledVector(across, side).addScaledVector(f.normal, -inward + lift);
        // elbows out and back from the rock; knees up the slope and a little out
        if (limb.arm) pole.copy(base).addScaledVector(f.up, -0.4).addScaledVector(across, limb.side * 0.6).addScaledVector(f.normal, 0.5);
        else pole.copy(base).addScaledVector(f.up, 0.6).addScaledVector(across, limb.side * 0.3).addScaledVector(f.normal, -0.1);
        if (weight < 1) target.lerp(limb.end.getWorldPosition(fromClip), 1 - weight);
        reach(limb.upper, limb.lower, limb.end, target, pole);
      }
    },
  };
}
