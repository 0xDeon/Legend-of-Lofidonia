import * as THREE from 'three/webgpu';
import { clamp, dot, modelWorldMatrix, positionGeometry, positionLocal, sin, uniform, vec3, vec4 } from 'three/tsl';
import type { F, V2, V3 } from './nodes';

/** Shared wind state: direction (xz), strength and time, read by every swaying material. */
export const wind = {
  time: uniform(0),
  dir: uniform(new THREE.Vector2(0.8, 0.6).normalize()),
  strength: uniform(1),
};

/** Sideways push of the wind at a world point, scaled by how far the point may bend. */
export function windOffset(wp: V3, flex: F): V2 {
  const gust = sin(dot(wp.xz, wind.dir).mul(0.08).sub(wind.time.mul(1.6))).mul(0.5).add(0.5);
  const flutter = sin(wp.x.mul(1.7).add(wind.time.mul(4.3))).mul(0.25).add(sin(wp.z.mul(2.3).add(wind.time.mul(3.1))).mul(0.2));
  return wind.dir.mul(gust.mul(0.9).add(flutter)).mul(flex).mul(wind.strength);
}

/**
 * Make an (instanced) node material sway with the wind. Bend grows with the vertex's height above
 * `pivotY` in the model's own space (scaled by 1/height), so roots stay planted.
 */
export function applyWind(mat: THREE.NodeMaterial, height: number, amount: number, pivotY = 0) {
  if (mat.userData.wind) return;
  mat.userData.wind = true;
  const base = (mat.positionNode as V3 | null) ?? positionLocal;
  const k = clamp(positionGeometry.y.sub(pivotY).div(height), 0, 1);
  const flex = k.mul(k).mul(amount);
  const wp = modelWorldMatrix.mul(vec4(base, 1)).xyz;
  const o = windOffset(wp, flex);
  // instancing is already applied to positionLocal, so the push is added in the mesh's own space
  mat.positionNode = base.add(vec3(o.x, dot(o, o).mul(-0.25), o.y));
  mat.needsUpdate = true;
}
