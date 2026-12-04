import * as THREE from 'three/webgpu';
import { reach } from './climb';

/** Aiming a bow: where the arrow points (world, unit) and how far the string is drawn (0..1). */
export type AimFrame = { dir: THREE.Vector3; draw: number };

/**
 * Archer's pose over whatever the legs are doing: the bow arm straight out along the aim, the
 * string hand drawn back from the bow toward the cheek as the draw builds.
 */
export function createAimRig(model: THREE.Object3D) {
  const get = (n: string) => model.getObjectByName(n);
  const [ul, ll, hl, ur, lr, hr] = ['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'].map(get);
  if (!ul || !ll || !hl || !ur || !lr || !hr) return null;
  const shoulder = new THREE.Vector3();
  const across = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const grip = new THREE.Vector3();
  const pull = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const armLen = () => ul.getWorldPosition(new THREE.Vector3()).distanceTo(ll.getWorldPosition(new THREE.Vector3())) + ll.getWorldPosition(new THREE.Vector3()).distanceTo(hl.getWorldPosition(new THREE.Vector3()));
  return {
    apply(f: AimFrame) {
      model.updateMatrixWorld(true);
      across.crossVectors(f.dir, up).normalize();
      // bow hand: arm out along the aim, slightly short of locked straight
      ul.getWorldPosition(shoulder);
      grip.copy(shoulder).addScaledVector(f.dir, armLen() * 0.93);
      pole.copy(shoulder).addScaledVector(up, -0.4).addScaledVector(across, -0.3);
      reach(ul, ll, hl, grip, pole);
      // string hand: on the string at the bow, drawn back along the arrow toward the face
      pull.copy(grip).addScaledVector(f.dir, -(0.14 + 0.48 * f.draw));
      ur.getWorldPosition(shoulder);
      pole.copy(shoulder).addScaledVector(f.dir, -0.5).addScaledVector(across, 0.35).addScaledVector(up, 0.15);
      reach(ur, lr, hr, pull, pole);
    },
  };
}
