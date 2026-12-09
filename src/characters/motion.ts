import * as THREE from 'three/webgpu';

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

/**
 * Blend weights for a ground speed across gaits ordered by the speed each one is made for (`refs`, ascending,
 * idle first at 0): neighbouring gaits cross-fade between their speeds, so the body never snaps between loops.
 */
export function gaitBlend(speed: number, refs: number[]): number[] {
  const w = refs.map(() => 0);
  const s = Math.max(0, speed);
  let i = 0;
  while (i < refs.length - 1 && s > refs[i + 1]) i++;
  if (i === refs.length - 1) {
    w[i] = 1;
    return w;
  }
  const k = THREE.MathUtils.smootherstep(s, refs[i], refs[i + 1]);
  w[i] = 1 - k;
  w[i + 1] = k;
  return w;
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
  /** How much of the pose is the looping gait (1) rather than an attack or emote played over it (0). */
  gait?: number;
  /** Swimming: the stroke lies along the water, so the torso is left as the clip has it. */
  swimming?: boolean;
};

/** Share of the gait clips' chest-against-hips twist that is kept: the library jog swings the shoulders ±38°. */
export const TWIST_KEEP = 0.4;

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
  const pelvis = bone('pelvis');
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const clav = [bone('clavicle_l'), bone('clavicle_r')];
  const thighs = [bone('thigh_l'), bone('thigh_r')];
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
      sm.lean += (Math.max(-0.06, Math.min(0.08, d.speed * 0.008 + d.accel * 0.01)) - sm.lean) * k;
      sm.bank += (Math.max(-0.2, Math.min(0.2, -d.turn * 0.05 * Math.min(1, d.speed / 3))) - sm.bank) * k;
      sm.look += (Math.max(-0.9, Math.min(0.9, d.look)) - sm.look) * Math.min(1, dt * 4);
      const idle = 1 - sm.move;

      // posture: library clips (mutant, great-weapon, sprint) bend far forward; pull the torso back toward a
      // natural lean for this speed, keeping a little of the clip's own character
      if (pelvis && head && !d.airborne && !d.swimming) {
        const target = THREE.MathUtils.degToRad(4 + 12 * Math.min(1, d.speed / 9));
        for (let pass = 0; pass < 3; pass++) {
          model.updateMatrixWorld(true);
          const a = model.worldToLocal(pelvis.getWorldPosition(pa));
          const b = model.worldToLocal(head.getWorldPosition(pb));
          const excess = Math.atan2(b.z - a.z, b.y - a.y) - target;
          if (excess < 0.02) break;
          spine.forEach((sb, i) => turn(sb, AXIS_X, -excess * 0.9 * [0.55, 0.3, 0.15][i]));
        }
      }

      // twist: damp how far the chest turns against the hips in the gait clips (arms ride the chest, so
      // their side-to-side sweep shrinks too); attacks and emotes keep their full turn
      const g = d.gait ?? 1;
      if (g > 0.01 && clav[0] && clav[1] && thighs[0] && thighs[1]) {
        model.updateMatrixWorld(true);
        const line = (l: THREE.Object3D, r: THREE.Object3D) => {
          const a = model.worldToLocal(l.getWorldPosition(pa));
          const b = model.worldToLocal(r.getWorldPosition(pb));
          return Math.atan2(a.z - b.z, a.x - b.x);
        };
        const twist = Math.atan2(Math.sin(line(clav[0], clav[1]) - line(thighs[0], thighs[1])), Math.cos(line(clav[0], clav[1]) - line(thighs[0], thighs[1])));
        // turning about +y by a lowers this angle by the same amount
        const fix = twist * (1 - TWIST_KEEP) * g;
        spine.forEach((sb, i) => turn(sb, up, fix * [0.3, 0.35, 0.35][i]));
      }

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
        const swing = noise(j, t) * (0.04 - sm.move * 0.025);
        turn(a.upper, AXIS_X, swing);
        turn(a.upper, AXIS_Z, a.side * noise(j + 1, t) * 0.04 * idle);
        turn(a.lower, AXIS_X, -Math.abs(noise(j + 2, t)) * (0.05 + sm.move * 0.03));
        turn(a.hand, AXIS_X, noise(j + 3, t * 1.3) * 0.12);
      }
    },
  };
}
