import * as THREE from 'three';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Hand and back mounts per held part, in rest-pose world space (character faces +Z, left arm along +X). */
export function mounts(hand: 'l' | 'r', headUp = false) {
  return hand === 'r'
    ? {
        held: { bone: 'hand_r', dir: V(0, 0, 1), face: V(0, -1, 0), offset: V(-0.08, -0.02, 0) },
        back: headUp
          ? { bone: 'spine_03', dir: V(-0.45, 1, 0), face: V(0, 0, -1), offset: V(0.12, -0.25, -0.3) }
          : { bone: 'spine_03', dir: V(0.45, -1, 0), face: V(0, 0, -1), offset: V(0.05, 0.05, -0.3) },
      }
    : {
        held: { bone: 'lowerarm_l', dir: V(0, 0, 1), face: V(0, 1, 0), offset: V(0.14, 0.07, 0) },
        back: { bone: 'spine_03', dir: V(0, 1, 0), face: V(0, 0, -1), offset: V(-0.05, -0.05, -0.34) },
      };
}

