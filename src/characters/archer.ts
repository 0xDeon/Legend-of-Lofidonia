import * as THREE from 'three/webgpu';
import { reach } from './climb';
import { FIST, HOOK, OPEN, createHand, mixShape } from './hands';

/** Aiming a bow: where the arrow points (world, unit) and how far the string is drawn (0..1). */
export type AimFrame = { dir: THREE.Vector3; draw: number };

/**
 * Where the archer holds the bow this frame, world space: the grip in the bow hand, the bow's long axis up
 * through the fist, the way it shoots, where the drawing fingers hold the string, whether an arrow is on the
 * string, how long an arrow this archer draws, and a size for the bow that suits their arms.
 */
export type BowPose = {
  grip: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  nock: THREE.Vector3;
  /** Where the shaft rests on the bow hand. */
  rest: THREE.Vector3;
  /** The fingers are on the string (false from the loose until the next arrow is nocked). */
  held: boolean;
  arrow: boolean;
  arrowLength: number;
  scale: number;
};

/** The braced string's distance behind the grip, per metre of bow scale. */
export const BRACE_HEIGHT = 0.2;

const UP = new THREE.Vector3(0, 1, 0);
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

/**
 * A real archer's form over whatever the legs are doing. Hips turn side-on with the bow shoulder to the mark, the
 * chest squares to the arrow, the head turns to look down it. The bow arm reaches out with the hand closed on
 * the grip; the string hand hooks the string and draws it to an anchor at the jaw, elbow up behind the arrow.
 * The draw goes nock, raise, draw, anchor and hold; the loose flicks the hand back past the jaw, then it comes
 * forward to nock the next arrow. All of it eases in and out over the animation.
 */
export function createAimRig(model: THREE.Object3D) {
  const get = (n: string) => model.getObjectByName(n) ?? null;
  const limbs = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r', 'pelvis', 'Head'].map(get);
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(get).filter((b): b is THREE.Object3D => !!b);
  const neck = get('neck_01');
  const thighL = get('thigh_l');
  const thighR = get('thigh_r');
  const bowHandOrNull = createHand(model, 'l');
  const drawHandOrNull = createHand(model, 'r');
  if (limbs.some((b) => !b) || !bowHandOrNull || !drawHandOrNull) return null;
  const [ul, ll, hl, ur, lr, hr, pelvis, head] = limbs as THREE.Object3D[];
  const bowHand = bowHandOrNull;
  const drawHand = drawHandOrNull;

  model.updateMatrixWorld(true);
  const wp = (o: THREE.Object3D, out = new THREE.Vector3()) => o.getWorldPosition(out);
  const armLen = wp(ul).distanceTo(wp(ll)) + wp(ll).distanceTo(wp(hl));
  // one unit of "archer size": a grown man's arm is about 0.6 m
  const S = armLen / 0.6;
  // the head's own forward and up, in its local frame (the model faces +Z at rest)
  const restModelQ = model.getWorldQuaternion(new THREE.Quaternion());
  const headInv = head.getWorldQuaternion(new THREE.Quaternion()).invert();
  const headFwdL = new THREE.Vector3(0, 0, 1).applyQuaternion(restModelQ).applyQuaternion(headInv);
  const headUpL = new THREE.Vector3(0, 1, 0).applyQuaternion(restModelQ).applyQuaternion(headInv);
  // anchor: the corner of the jaw on the string side, found from the head's own surface
  const anchorL = jawAnchor(model, head, S);

  const blendBones = [pelvis, ...spine, ...(neck ? [neck] : []), head, ul, ll, ur, lr, ...bowHand.bones, ...drawHand.bones];
  const from = blendBones.map(() => new THREE.Quaternion());

  // state
  let w = 0;
  let raised = 0;
  let lastDraw = 0;
  let sinceLoose = Infinity;
  let time = 0;
  let restH = 0.06 * S;
  const dir = new THREE.Vector3(0, 0, 1);
  const pose: BowPose = { grip: new THREE.Vector3(), up: new THREE.Vector3(), forward: new THREE.Vector3(), nock: new THREE.Vector3(), rest: new THREE.Vector3(), held: true, arrow: true, arrowLength: 0.75 * S, scale: S };

  // scratch
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const qc = new THREE.Quaternion();
  const qd = new THREE.Quaternion();
  const flat = new THREE.Vector3();
  const facing = new THREE.Vector3();
  const anchor = new THREE.Vector3();
  const gripFull = new THREE.Vector3();
  const gripLow = new THREE.Vector3();
  const grip = new THREE.Vector3();
  const bowUp = new THREE.Vector3();
  const arrowDir = new THREE.Vector3();
  const rest = new THREE.Vector3();
  const nock = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const sh = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const mCur = new THREE.Matrix4();
  const mWant = new THREE.Matrix4();

  /** Turn `b` by the world-space rotation `q` (about its own origin). */
  function turnWorld(b: THREE.Object3D, q: THREE.Quaternion) {
    b.getWorldQuaternion(qb);
    b.parent!.getWorldQuaternion(qc).invert();
    b.quaternion.copy(qc.multiply(q).multiply(qb)).normalize();
    b.updateMatrixWorld(true);
  }

  function solve(draw: number, dt: number) {
    time += dt;
    flat.set(dir.x, 0, dir.z);
    if (flat.lengthSq() < 1e-6) flat.set(0, 0, 1);
    flat.normalize();
    const pitch = Math.asin(THREE.MathUtils.clamp(dir.y, -1, 1));
    // the chest faces 90 degrees right of the mark: bow shoulder forward
    facing.crossVectors(flat, UP).normalize();

    // hips: side-on, opened a little toward the mark
    model.updateMatrixWorld(true);
    if (thighL && thighR) {
      const hips = t1.subVectors(wp(thighL), wp(thighR, t2)).cross(UP);
      const want = t2.copy(facing).lerp(flat, 0.3);
      const turn = Math.atan2(want.x, want.z) - Math.atan2(hips.x, hips.z);
      turnWorld(pelvis, qa.setFromAxisAngle(UP, Math.atan2(Math.sin(turn), Math.cos(turn))));
    }
    // chest: shoulder line along the arrow, the waist bending sideways to follow it up or down
    const line = t1.copy(flat).multiplyScalar(Math.cos(pitch * 0.85)).addScaledVector(UP, Math.sin(pitch * 0.85)).normalize();
    const share = [0.3, 0.5, 1];
    spine.forEach((b, i) => {
      model.updateMatrixWorld(true);
      const cur = t2.subVectors(wp(ul), wp(ur, sh)).normalize();
      qa.setFromUnitVectors(cur, line);
      qc.identity().slerp(qa, share[i + (3 - spine.length)]);
      turnWorld(b, qd.copy(qc));
    });

    // head: turned to look down the arrow, tipped a touch toward the string
    model.updateMatrixWorld(true);
    const lookFwd = t1.copy(dir);
    const lookUp = t2.copy(UP).applyAxisAngle(dir, -0.12).addScaledVector(dir, -UP.dot(dir)).normalize();
    for (const [b, k] of [[neck, 0.45], [head, 1]] as const) {
      if (!b) continue;
      b.getWorldQuaternion(qb);
      const f = sh.copy(headFwdL).applyQuaternion(head.getWorldQuaternion(qc));
      const u = offset.copy(headUpL).applyQuaternion(qc);
      // current head frame -> wanted frame, a share of it on this bone
      mCur.makeBasis(f, u, cross.crossVectors(f, u));
      mWant.makeBasis(lookFwd, lookUp, cross.crossVectors(lookFwd, lookUp));
      qa.setFromRotationMatrix(mWant.multiply(mCur.transpose()));
      turnWorld(b, qd.identity().slerp(qa, k));
    }
    head.localToWorld(anchor.copy(anchorL));

    // the bow hand: closed on the grip, knuckles up the bow, which is canted a little
    const loose = sinceLoose < 0.6 ? sinceLoose : Infinity;
    const kick = loose < Infinity ? Math.sin(Math.min(1, loose / 0.45) * Math.PI) : 0;
    bowUp.copy(UP).applyAxisAngle(flat, 0.14).addScaledVector(dir, -UP.dot(dir)).normalize();
    // after the loose the bow tips forward in the loose fingers
    bowUp.applyAxisAngle(facing, -0.3 * kick).normalize();
    bowHand.curl(FIST);
    const solveGripTo = (gripPos: THREE.Vector3, fingersFwd: THREE.Vector3, up: THREE.Vector3) => {
      bowHand.orient(fingersFwd, up);
      hl.updateMatrixWorld(true);
      bowHand.fist(offset).sub(wp(hl, t1));
      return t2.copy(gripPos).sub(offset);
    };
    // full aim: the grip on the line from the anchor along the arrow, as far as the arm reaches
    {
      bowHand.orient(dir, bowUp);
      hl.updateMatrixWorld(true);
      bowHand.fist(offset);
      // the shaft rides on top of the fist (on the index knuckle), a finger's thickness above the bones
      restH = bowHand.extent(bowUp, offset) + 0.012 * S;
      offset.sub(wp(hl, t1));
      const s = wp(ul, sh);
      // wrist = anchor + dir L - up*rest - offset; |wrist - shoulder| = reach
      const c = t1.copy(anchor).addScaledVector(bowUp, -restH).sub(offset).sub(s);
      const r = armLen * 0.985;
      const b = c.dot(dir);
      const disc = b * b - c.lengthSq() + r * r;
      const L = THREE.MathUtils.clamp(-b + Math.sqrt(Math.max(0, disc)), 0.45 * armLen, 1.6 * armLen);
      gripFull.copy(anchor).addScaledVector(dir, L).addScaledVector(bowUp, -restH);
      pose.arrowLength = L + 0.09 * S;
    }
    // ready: bow low in front, arrow pointing at the ground a few steps ahead
    gripLow.copy(wp(ul, t1)).addScaledVector(UP, -0.62 * armLen).addScaledVector(flat, 0.55 * armLen).addScaledVector(facing, 0.22 * armLen);
    grip.lerpVectors(gripLow, gripFull, raised);
    const lowUp = t1.copy(UP).addScaledVector(flat, 0.9).normalize();
    bowUp.lerp(lowUp, 1 - raised).normalize();
    // the arrow runs from the string to the rest, along the aim once raised
    arrowDir.copy(flat).addScaledVector(UP, -0.8).normalize().lerp(dir, raised).normalize();
    const wrist = solveGripTo(grip, arrowDir, bowUp);
    pole.copy(wp(ul, t1)).addScaledVector(UP, -0.6 * armLen).addScaledVector(facing, -0.35 * armLen);
    reach(ul, ll, hl, wrist, pole);
    bowHand.orient(arrowDir, bowUp);
    hl.updateMatrixWorld(true);
    bowHand.fist(pose.grip);

    // the string hand: hooked on the string, drawn back along the arrow to the anchor
    // over the index knuckle, beside the riser on the bow-hand side
    rest.copy(pose.grip).addScaledVector(bowUp, restH).addScaledVector(t1.crossVectors(bowUp, arrowDir).normalize(), 0.02 * S);
    pose.rest.copy(rest);
    const full = rest.distanceTo(anchor);
    const brace = BRACE_HEIGHT * S;
    const x = smooth(0.1, 1, draw);
    const pull = 1 - (1 - x) ** 2.2;
    const tremble = smooth(0.95, 1, draw) * 0.0025 * S;
    nock.copy(rest).addScaledVector(arrowDir, -(brace + Math.max(0, full - brace) * pull));
    nock.x += Math.sin(time * 9.1) * tremble;
    nock.y += Math.sin(time * 7.3 + 1) * tremble;
    // the loose: the hand flies back past the jaw and opens, then comes forward again to the string
    let shape = HOOK;
    if (loose < Infinity) {
      const back = smooth(0, 0.09, loose) * (1 - smooth(0.22, 0.5, loose));
      t1.copy(anchor).addScaledVector(arrowDir, -0.13 * S).addScaledVector(facing, 0.03 * S).addScaledVector(UP, 0.015 * S);
      nock.lerp(t1, back);
      shape = mixShape(HOOK, OPEN, smooth(0, 0.04, loose) * (1 - smooth(0.3, 0.5, loose)));
    }
    drawHand.curl(shape);
    // wrist straight behind the hook, back of the hand facing out, index on top
    const handFwd = t1.copy(arrowDir).addScaledVector(facing, -0.15).normalize();
    drawHand.orient(handFwd, bowUp);
    hr.updateMatrixWorld(true);
    drawHand.hook(offset).sub(wp(hr, t2));
    const wristR = t2.copy(nock).sub(offset);
    // elbow up and back behind the arrow line
    pole.copy(nock).addScaledVector(arrowDir, -0.9 * armLen).addScaledVector(UP, 0.2 * armLen * raised).addScaledVector(facing, -0.25 * armLen * (1 - raised) - 0.1 * armLen);
    reach(ur, lr, hr, wristR, pole);
    drawHand.orient(handFwd, bowUp);

    pose.up.copy(bowUp);
    pose.forward.copy(arrowDir).addScaledVector(bowUp, -arrowDir.dot(bowUp)).normalize();
    pose.arrow = !(loose < 0.42);
    pose.held = !(loose < 0.4);
  }

  return {
    /** Pose this frame (call after the animation and before measuring hands); `frame` null eases out. */
    apply(frame: AimFrame | null, dt: number) {
      w += ((frame ? 1 : 0) - w) * Math.min(1, dt * (frame ? 11 : 7));
      if (!frame && w < 0.01) {
        w = 0;
        raised = 0;
        lastDraw = 0;
        sinceLoose = Infinity;
        return;
      }
      let draw = lastDraw;
      if (frame) {
        dir.copy(frame.dir).normalize();
        draw = frame.draw;
        // a sudden drop in the draw is the string let go
        if (lastDraw > 0.3 && draw < lastDraw - 0.2) sinceLoose = 0;
        raised = Math.max(raised, smooth(0, 0.3, draw));
      }
      sinceLoose += dt;
      lastDraw = draw;
      for (const [i, b] of blendBones.entries()) from[i].copy(b.quaternion);
      solve(draw, dt);
      if (w < 0.999) {
        for (const [i, b] of blendBones.entries()) b.quaternion.slerpQuaternions(from[i], b.quaternion.clone(), w);
        model.updateMatrixWorld(true);
        bowHand.fist(pose.grip);
      }
      drawHand.hook(pose.nock);
    },
    /** The bow in hand, or null when it is down (or mostly down) and belongs on the back. */
    pose(): BowPose | null {
      return w > 0.5 ? pose : null;
    },
  };
}

/** The string-side corner of the jaw in the head's local frame, from the head's own skin. */
function jawAnchor(model: THREE.Object3D, head: THREE.Object3D, S: number) {
  model.updateMatrixWorld(true);
  const toModel = model.matrixWorld.clone().invert();
  const pts: THREE.Vector3[] = [];
  model.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const si = sm.geometry.getAttribute('skinIndex');
    const sw = sm.geometry.getAttribute('skinWeight');
    if (!si || !sw) return;
    const hi = sm.skeleton.bones.findIndex((b) => b === head || b.name === head.name);
    if (hi < 0) return;
    const step = Math.max(1, Math.floor(si.count / 20000));
    for (let i = 0; i < si.count; i += step) {
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
      if (bi === hi) pts.push(sm.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(sm.matrixWorld).applyMatrix4(toModel));
    }
  });
  const hp = head.getWorldPosition(new THREE.Vector3()).applyMatrix4(toModel);
  const at = new THREE.Vector3();
  if (pts.length > 50) {
    // model space at rest: +x the body's left, +y up, +z forward. Trim the outliers (fur, horns) first.
    const q = (axis: 'x' | 'y' | 'z', f: number) => pts.map((p) => p[axis]).sort((a, b) => a - b)[Math.floor(f * (pts.length - 1))];
    const minX = q('x', 0.04);
    const minY = q('y', 0.03);
    const maxY = q('y', 0.97);
    const maxZ = q('z', 0.97);
    const cz = (q('z', 0.03) + maxZ) / 2;
    at.set(minX * 0.92 + hp.x * 0.08, minY + (maxY - minY) * 0.16, cz + (maxZ - cz) * 0.35);
  } else at.copy(hp).add(new THREE.Vector3(-0.08 * S, 0.02 * S, 0.06 * S));
  return head.worldToLocal(at.applyMatrix4(model.matrixWorld));
}
