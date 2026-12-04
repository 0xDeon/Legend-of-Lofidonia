import * as THREE from 'three/webgpu';
import { Discard, Fn, If, Loop, cos, dot, float, floor, fract, length, mix, normalLocal, positionGeometry, positionLocal, sin, smoothstep, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { F, V3 } from '../world/nodes';

export type FurOptions = {
  /** Number of shells stacked above the skin. */
  layers?: number;
  /** Fur length in model units (metres for our heroes). */
  length?: number;
  /** Strands per metre. */
  density?: number;
  /** How much the tips droop. */
  droop?: number;
  rootColor?: string;
  tipColor?: string;
};

const furHash = (p: V3): F => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453));

/**
 * Shell fur: the furry surface is drawn again N times, each copy pushed out along the normal and
 * showing a thinner cross-section of the same strands, so together they read as soft, fluffy fur.
 * Shells are skinned with the body, so the fur follows every animation.
 */
export function addShellFur(skinned: THREE.SkinnedMesh, o: FurOptions = {}) {
  const layers = o.layers ?? 26;
  const uLength = uniform(o.length ?? 0.1);
  const uDensity = uniform(o.density ?? 170);
  const uDroop = uniform(o.droop ?? 0.7);
  const uRoot = uniform(new THREE.Color(o.rootColor ?? '#9eaccc'));
  const uTip = uniform(new THREE.Color(o.tipColor ?? '#ffffff'));
  const uTime = uniform(0);
  const vFurBase = varying(positionGeometry, 'vFurBase');
  const shells: THREE.SkinnedMesh[] = [];
  for (let i = 1; i <= layers; i++) {
    const uLayer = uniform(i / layers);
    const mat = new THREE.MeshStandardNodeMaterial({ color: '#ffffff', roughness: 1, metalness: 0 });
    const ll = uLength.mul(uLayer).mul(uLayer);
    const sway = vec2(sin(uTime.mul(1.7).add(positionGeometry.y.mul(9))), cos(uTime.mul(1.3).add(positionGeometry.x.mul(7)))).mul(ll).mul(0.12);
    mat.positionNode = positionLocal
      .add(normalLocal.normalize().mul(uLength).mul(uLayer))
      .add(vec3(sway.x, ll.mul(uDroop).negate(), sway.y));
    mat.colorNode = Fn(() => {
      const p = vFurBase.mul(uDensity);
      const c = floor(p);
      const best = float(9).toVar();
      const rnd = float(0).toVar();
      const range = { type: 'int' as const, start: -1, end: 1, condition: '<=' };
      Loop(range, range, ({ i, j }) => {
        for (const z of [-1, 0, 1]) {
          const cell = c.add(vec3(float(i), float(j), z));
          const jitter = vec3(furHash(cell), furHash(cell.add(17)), furHash(cell.add(31)));
          const d = length(cell.add(jitter).sub(p));
          If(d.lessThan(best), () => {
            best.assign(d);
            rnd.assign(furHash(cell.add(7)));
          });
        }
      });
      const len = rnd.mul(0.45).add(0.55);
      Discard(uLayer.greaterThan(len));
      const h = uLayer.div(len);
      Discard(best.greaterThan(float(1).sub(h).mul(0.85).add(0.08)));
      return vec4(mix(uRoot, uTip, smoothstep(0, 0.9, uLayer)).mul(rnd.mul(0.15).add(0.9)), 1);
    })();
    const shell = new THREE.SkinnedMesh(skinned.geometry, mat);
    shell.bind(skinned.skeleton, skinned.bindMatrix);
    shell.position.copy(skinned.position);
    shell.quaternion.copy(skinned.quaternion);
    shell.scale.copy(skinned.scale);
    shell.frustumCulled = false;
    shell.castShadow = false;
    shell.receiveShadow = true;
    shell.renderOrder = i;
    skinned.parent?.add(shell);
    shells.push(shell);
  }
  return {
    update(t: number) {
      uTime.value = t;
    },
    dispose() {
      for (const s of shells) {
        s.removeFromParent();
        (s.material as THREE.Material).dispose();
      }
    },
  };
}
