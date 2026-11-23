import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();
const _v = new THREE.Vector3();

/**
 * Facing of the hips (degrees, 0 = rest facing +Z) for a pelvis local rotation `q`, given the pelvis
 * parent's model-space rotation and the pelvis rest rotation.
 */
export function hipsYaw(q: THREE.Quaternion, parent: THREE.Quaternion, rest: THREE.Quaternion): number {
  // delta = world * inverse(restWorld)
  _a.copy(parent).multiply(q);
  _b.copy(parent).multiply(rest).invert();
  _a.multiply(_b);
  _v.set(0, 0, 1).applyQuaternion(_a);
  return THREE.MathUtils.radToDeg(Math.atan2(_v.x, _v.z));
}

/**
 * Library clips converted from Mixamo keep their source facing, so some idles and stances stand
 * sideways or even backwards. Turn the whole body so the clip's average hip direction faces forward,
 * keeping its natural sway. Spinning clips (dances, flips) and clips already facing forward are untouched.
 */
export function faceForward(clip: THREE.AnimationClip, parent: THREE.Quaternion, rest: THREE.Quaternion, minDeg = 12, maxSpread = 150) {
  const track = clip.tracks.find((t) => t.name === 'pelvis.quaternion') as THREE.QuaternionKeyframeTrack | undefined;
  if (!track) return clip;
  const q = new THREE.Quaternion();
  let sx = 0;
  let sz = 0;
  const yaws: number[] = [];
  for (let i = 0; i < track.times.length; i++) {
    const y = hipsYaw(q.fromArray(track.values, i * 4), parent, rest);
    yaws.push(y);
    sx += Math.sin(THREE.MathUtils.degToRad(y));
    sz += Math.cos(THREE.MathUtils.degToRad(y));
  }
  const mean = THREE.MathUtils.radToDeg(Math.atan2(sx, sz));
  const dev = (y: number) => Math.abs(((y - mean + 540) % 360) - 180);
  if (Math.abs(mean) < minDeg || Math.max(...yaws.map(dev)) * 2 > maxSpread || Math.hypot(sx, sz) / yaws.length < 0.5) return clip;
  // newLocal = parent^-1 * R * parent * local
  const r = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(-mean));
  const pre = parent.clone().invert().multiply(r).multiply(parent);
  const values = track.values.slice();
  for (let i = 0; i < track.times.length; i++) {
    q.fromArray(values, i * 4);
    q.premultiply(pre).normalize();
    q.toArray(values, i * 4);
  }
  const fixed = new THREE.QuaternionKeyframeTrack(track.name, track.times.slice(), values);
  // root motion (if kept) must turn with the body
  const tracks = clip.tracks.map((t) => {
    if (t === track) return fixed;
    if (t.name !== 'pelvis.position') return t;
    const c = t.clone();
    const rot = new THREE.Quaternion().copy(parent).invert().multiply(r).multiply(parent);
    for (let i = 0; i < c.values.length; i += 3) {
      _v.fromArray(c.values, i).applyQuaternion(rot).toArray(c.values, i);
    }
    return c;
  });
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

/** Idle/walk/run blend weights for a ground speed: a continuous gait, no snapping between loops. */
export function gaitWeights(speed: number, walk: number, run: number) {
  const s = Math.max(0, speed);
  if (s <= walk) {
    const k = THREE.MathUtils.smootherstep(s, 0, walk);
    return { idle: 1 - k, walk: k, run: 0 };
  }
  const k = THREE.MathUtils.smootherstep(Math.min(s, run), walk, run);
  return { idle: 0, walk: 1 - k, run: k };
}

/** What the body is doing this frame, fed to the secondary-motion layer. */
export type Drive = {
  /** Ground speed (m/s). */
  speed: number;
  /** Turn rate (rad/s, positive = turning left). */
  turn: number;
  /** Forward acceleration (m/s^2). */
  accel: number;
  /** Where to look, relative to the body (rad, positive = left). */
  look: number;
  airborne: boolean;
};

const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Z = new THREE.Vector3(0, 0, 1);

/**
 * Procedural layer on top of the clips so motion never looks canned: the torso leans into speed and
 * acceleration and banks into turns, the head follows the camera, the chest breathes, and arms, torso
 * and head carry slow per-character drift so no two steps or idle seconds look the same.
 */
export function createSecondaryMotion(model: THREE.Object3D, seed: number) {
  const bone = (n: string) => model.getObjectByName(n) ?? null;
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(bone);
  const neck = bone('neck_01');
  const head = bone('Head');
  const arms = (['l', 'r'] as const).map((s) => ({ side: s === 'l' ? 1 : -1, upper: bone(`upperarm_${s}`), lower: bone(`lowerarm_${s}`), hand: bone(`hand_${s}`) }));
  if (!spine[0] || !head) return null;

  // Per-character rhythm: frequencies and phases differ, so each hero sways in its own way.
  let s = seed * 9301 + 49297;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const waves = Array.from({ length: 12 }, () => ({ f: 0.13 + rnd() * 0.55, p: rnd() * Math.PI * 2 }));
  const noise = (i: number, t: number) => {
    const a = waves[i % 12];
    const b = waves[(i + 5) % 12];
    return Math.sin(t * a.f * Math.PI * 2 + a.p) * 0.65 + Math.sin(t * b.f * Math.PI * 4.7 + b.p) * 0.35;
  };

  const inv = new THREE.Quaternion();
  const pq = new THREE.Quaternion();
  const r = new THREE.Quaternion();
  const mq = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  /** Rotate a bone about a model-space axis, whatever its own axes are. */
  function turn(b: THREE.Object3D | null, axis: THREE.Vector3, angle: number) {
    if (!b?.parent || Math.abs(angle) < 1e-5) return;
    model.getWorldQuaternion(mq);
    b.parent.getWorldQuaternion(pq);
    pq.premultiply(mq.invert()); // parent rotation in model space
    inv.copy(pq).invert();
    r.setFromAxisAngle(axis, angle);
    b.quaternion.premultiply(inv.multiply(r).multiply(pq)).normalize();
  }

  let t = seed * 3.1;
  const sm = { lean: 0, bank: 0, look: 0, move: 0 };
  return {
    apply(dt: number, d: Drive) {
      t += dt;
      const k = Math.min(1, dt * 6);
      const move = Math.min(1, d.speed / 4);
      sm.move += (move - sm.move) * k;
      sm.lean += (Math.max(-0.12, Math.min(0.22, d.speed * 0.022 + d.accel * 0.018)) - sm.lean) * k;
      sm.bank += (Math.max(-0.2, Math.min(0.2, -d.turn * 0.05 * Math.min(1, d.speed / 3))) - sm.bank) * k;
      sm.look += (Math.max(-0.9, Math.min(0.9, d.look)) - sm.look) * Math.min(1, dt * 4);
      const idle = 1 - sm.move;

      // torso: lean, bank, breathing and drift, spread down the spine
      const breathe = Math.sin(t * 1.55) * 0.022 * (0.4 + idle * 0.6);
      for (const [i, b] of spine.entries()) {
        turn(b, AXIS_X, sm.lean / 3 + (i === 2 ? breathe : 0) + noise(i, t) * 0.012 * (0.5 + sm.move));
        turn(b, AXIS_Z, sm.bank / 3 + noise(i + 3, t) * 0.01);
        turn(b, up, noise(i + 6, t) * 0.02 * idle);
      }
      // head: follows the look direction, counters part of the lean, drifts a little
      turn(neck, up, sm.look * 0.4);
      turn(head, up, sm.look * 0.55 + noise(9, t) * 0.06 * idle);
      turn(head, AXIS_X, -sm.lean * 0.5 + noise(10, t) * 0.03);
      turn(head, AXIS_Z, -sm.bank * 0.5 + noise(11, t) * 0.03 * idle);

      // arms: swing amplitude and elbow bend wander, more when moving; arms trail in the air
      for (const [i, a] of arms.entries()) {
        const j = i * 4;
        const swing = noise(j, t * (1 + sm.move)) * (0.04 + sm.move * 0.1);
        turn(a.upper, AXIS_X, swing);
        turn(a.upper, AXIS_Z, a.side * noise(j + 1, t) * 0.04);
        turn(a.lower, AXIS_X, -Math.abs(noise(j + 2, t)) * (0.05 + sm.move * 0.12));
        turn(a.hand, AXIS_X, noise(j + 3, t * 1.3) * 0.12);
      }
    },
  };
}
