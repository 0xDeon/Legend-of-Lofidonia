import * as THREE from 'three/webgpu';

/** How a body goes down: pushed along `push` (world, horizontal) with `force` (0 a tap .. 1 a heavy blow, more knocks it off its feet). */
export type DeathBlow = { push: THREE.Vector3; force: number; boss?: boolean; slope?: THREE.Vector3 };

const UP = new THREE.Vector3(0, 1, 0);
const JIGGLE: [string, number][] = [['spine_03', 0.07], ['Head', 0.16], ['upperarm_l', 0.22], ['upperarm_r', 0.22], ['lowerarm_l', 0.3], ['lowerarm_r', 0.3], ['hand_l', 0.35], ['hand_r', 0.35], ['calf_l', 0.12], ['calf_r', 0.12]];

const v = new THREE.Vector3();
const q = new THREE.Quaternion();
const wq = new THREE.Quaternion();

/**
 * The weight in a death, layered over the death clip. The blow whips the upper body away from it and the head
 * after it; a big one shoves the body back off its feet. Through the fall the body turns so it goes down along
 * the blow. No part of it goes through the ground: the body lands, bounces a little, its limbs flop and settle,
 * and then it lies still (and stops costing anything to animate).
 */
export function createDeathLayer(model: THREE.Object3D, root: THREE.Object3D, height: number) {
  const get = (n: string) => model.getObjectByName(n) ?? null;
  const pelvis = get('pelvis');
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(get).filter((b): b is THREE.Object3D => !!b);
  const head = get('Head');
  const s = height / 1.8;
  const toRoot = new THREE.Matrix4();
  // a few hundred points spread over the skin: none of them may go under the ground
  const skin: { mesh: THREE.SkinnedMesh; index: number }[] = [];
  const meshes: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && m.visible && (m.material as THREE.Material).side !== THREE.BackSide) meshes.push(m);
  });
  const total = meshes.reduce((n, m) => n + m.geometry.attributes.position.count, 0);
  const every = Math.max(1, Math.floor(total / 400));
  for (const m of meshes) for (let i = 0; i < m.geometry.attributes.position.count; i += every) skin.push({ mesh: m, index: i });
  const jiggle = JIGGLE.map(([n, a]) => ({ bone: get(n), a, axis: new THREE.Vector3() })).filter((j) => j.bone);
  root.updateMatrixWorld(true);
  const restPelvis = pelvis ? root.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3())).y : height * 0.5;

  let on = false;
  let t = 0;
  let force = 0;
  let boss = false;
  const push = new THREE.Vector3();
  const bend = new THREE.Vector3();
  // knock-back: the body's travel in root space, and its speed
  const slide = new THREE.Vector3();
  const slideV = new THREE.Vector3();
  let air = 0;
  let airV = 0;
  let twist = 0;
  let twistTo = 0;
  let impactAt = -1;
  let hop = 0;
  let hopV = 0;
  let prevPelvis = 0;
  let prevV = 0;
  let lift = 0;
  let floor = 0;
  let settled = false;
  const slope = new THREE.Vector3(0, 1, 0);
  const tilt = new THREE.Quaternion();

  /** Lowest a body part goes below where it should rest on the ground, root space (positive: it is under). */
  function deficit() {
    root.updateMatrixWorld(true);
    toRoot.copy(root.matrixWorld).invert();
    let d = -Infinity;
    for (const p of skin) d = Math.max(d, 0.005 - p.mesh.getVertexPosition(p.index, v).applyMatrix4(p.mesh.matrixWorld).applyMatrix4(toRoot).y);
    return d;
  }

  return {
    get active() {
      return on;
    },
    /** Nothing left to animate: the body lies still. */
    get settled() {
      return settled;
    },
    /**
     * Start. `fallHeading` is the way the death clip drops the body (radians about +y in model space, 0 = +z);
     * the body is turned through the fall so that it lands along the push.
     */
    start(blow: DeathBlow, fallHeading: number, baseLift: number) {
      on = true;
      settled = false;
      t = 0;
      boss = !!blow.boss;
      force = Math.max(0, blow.force);
      root.updateMatrixWorld(true);
      root.getWorldQuaternion(wq).invert();
      push.copy(blow.push).setY(0);
      if (push.lengthSq() < 1e-6) push.set(0, 0, -1).applyQuaternion(root.quaternion);
      push.normalize();
      // the push in root space
      const local = push.clone().applyQuaternion(wq).setY(0).normalize();
      bend.crossVectors(UP, push).normalize();
      const want = Math.atan2(local.x, local.z);
      const d = Math.atan2(Math.sin(want - fallHeading), Math.cos(want - fallHeading));
      twistTo = THREE.MathUtils.clamp(d, -1.9, 1.9);
      twist = 0;
      // only a heavy blow carries the body back; a very heavy one lifts it off its feet
      const shove = Math.max(0, force - 0.45) * 2.6 * s * (boss ? 0.5 : 1);
      slideV.copy(local).multiplyScalar(shove);
      slide.set(0, 0, 0);
      airV = force > 0.9 && !boss ? 1.2 * Math.min(1.5, force - 0.6) : 0;
      air = 0;
      impactAt = -1;
      hop = 0;
      hopV = 0;
      lift = baseLift;
      floor = Math.min(0, baseLift);
      prevPelvis = restPelvis;
      prevV = 0;
      if (blow.slope) slope.copy(blow.slope).applyQuaternion(wq).normalize();
      else slope.copy(UP);
      for (const j of jiggle) j.axis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      model.quaternion.identity();
    },
    stop() {
      on = false;
      settled = false;
      model.quaternion.identity();
      model.position.x = model.userData.restX ?? model.position.x;
      model.position.z = model.userData.restZ ?? model.position.z;
    },
    /** How far into the fall the body is (0 standing, 1 down). */
    get fallen() {
      return pelvis ? THREE.MathUtils.clamp(1 - (prevPelvis - 0.12 * s) / (restPelvis - 0.12 * s), 0, 1) : 1;
    },
    /** After the clip has posed the body: add the blow, the turn, the landing; returns the model's height offset. */
    apply(dt: number, baseX: number, baseZ: number, baseY: number) {
      if (!on) return baseY;
      t += dt;
      // the whip: upper body snaps away from the blow, the head a beat later, then the clip takes over
      const whip = force > 0 ? Math.min(1, t / 0.05) * Math.exp(-t / (boss ? 0.45 : 0.28)) * (0.35 + 0.35 * Math.min(1.5, force)) : 0;
      if (whip > 1e-3) {
        for (const [i, b] of spine.entries()) {
          b.quaternion.multiply(q.setFromAxisAngle(v.copy(bend).applyQuaternion(b.getWorldQuaternion(wq).invert()), whip * [0.25, 0.35, 0.4][i]));
          b.updateMatrixWorld(true);
        }
        if (head) {
          const lag = Math.max(0, t - 0.06);
          const hw = -Math.sin(Math.min(1, lag / 0.12) * Math.PI) * whip * 0.5;
          head.quaternion.multiply(q.setFromAxisAngle(v.copy(bend).applyQuaternion(head.getWorldQuaternion(wq).invert()), hw));
        }
      }
      // knock-back slides out quickly; off its feet the body flies a moment before it drops
      slide.addScaledVector(slideV, dt);
      slideV.multiplyScalar(Math.exp(-dt * (air > 0 ? 1.5 : 7)));
      if (airV > 0 || air > 0) {
        air += airV * dt;
        airV -= 9.8 * dt;
        if (air <= 0) air = airV = 0;
      }
      // turn through the fall: little while still standing, the rest as the body goes down
      const k = THREE.MathUtils.smoothstep(this.fallen, 0.05, 0.85) * 0.75 + Math.min(1, t / 0.5) * 0.25;
      twist = twistTo * k;
      model.quaternion.setFromAxisAngle(UP, twist);
      // lie along the slope it falls on
      tilt.setFromUnitVectors(UP, slope);
      model.quaternion.premultiply(q.identity().slerp(tilt, this.fallen));
      model.position.x = baseX + slide.x;
      model.position.z = baseZ + slide.z;

      // landing: the pelvis falls fast, then stops
      root.updateMatrixWorld(true);
      const py = pelvis ? root.worldToLocal(pelvis.getWorldPosition(v)).y - model.position.y + baseY : 0;
      const vel = dt > 0 ? (py - prevPelvis) / dt : 0;
      if (impactAt < 0 && prevV < -0.7 && vel > -0.2 && py < restPelvis * 0.55) {
        impactAt = t;
        hopV = (boss ? 0.85 : 0.45) + 0.3 * Math.min(1, force);
      }
      prevPelvis = py;
      prevV = vel;
      if (hopV !== 0 || hop > 0) {
        hop += hopV * dt;
        hopV -= 9.8 * dt;
        if (hop <= 0) {
          hop = 0;
          hopV = hopV < -0.35 ? -hopV * 0.3 : 0;
        }
      }
      // limbs flop on the landing and settle
      if (impactAt >= 0) {
        const a = t - impactAt;
        const e = Math.exp(-a * 7) * Math.sin(a * Math.PI * 2 * 4.5) * (0.6 + 0.4 * Math.min(1, force)) * (boss ? 1.3 : 1);
        if (Math.abs(e) > 1e-3) for (const j of jiggle) j.bone!.quaternion.multiply(q.setFromAxisAngle(j.axis, j.a * e));
        if (a > 1.6 && hop === 0) settled = true;
      }
      // ground: nothing under it; bring the body down as the clip lowers it, never through
      model.position.y = baseY + lift + air;
      const under = deficit();
      if (under > 0) lift += under;
      else lift = Math.max(floor, lift - Math.min(-under, 0.8 * dt));
      model.position.y = baseY + lift + hop + air;
      return model.position.y;
    },
  };
}
export type DeathLayer = ReturnType<typeof createDeathLayer>;
