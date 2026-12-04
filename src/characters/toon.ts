import * as THREE from 'three/webgpu';
import { materialColor, normalLocal, positionLocal, uniform, vec3, vec4 } from 'three/tsl';

/** Scales the cartoon self-light with the scene's light: 1 by day, low at night so white fur doesn't glow. */
export const toonFill = uniform(1);
/** Scales the cartoon colours, so pure white sits with the realistic scenery instead of glaring. */
export const toonLevel = uniform(1);

let ramp: THREE.DataTexture | null = null;
/** Three-step light ramp for cel shading: shadow, mid, lit. */
function toonRamp() {
  if (ramp) return ramp;
  const d = new Uint8Array([150, 150, 150, 255, 215, 215, 215, 255, 255, 255, 255, 255]);
  ramp = new THREE.DataTexture(d, 3, 1, THREE.RGBAFormat);
  ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

/** Black outline drawn as an inflated back-face shell (works for skinned meshes too). */
function outlineMaterial(width: number) {
  const m = new THREE.MeshBasicNodeMaterial({ color: '#12141c', side: THREE.BackSide });
  m.positionNode = positionLocal.add(normalLocal.normalize().mul(width));
  return m;
}

/**
 * Cartoon look for a model: flat cel-shaded colours plus a black outline, like the 2D mascot art.
 * Meshes keep their colour/texture; parts whose material name contains `noOutline` skip the outline.
 */
export function applyToon(root: THREE.Object3D, outline = 0.006) {
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) meshes.push(m);
  });
  for (const m of meshes) {
    const src = m.material as THREE.MeshStandardMaterial;
    const toon = new THREE.MeshToonNodeMaterial({ color: src.color, map: src.map ?? null, gradientMap: toonRamp() });
    toon.name = src.name;
    toon.colorNode = src.map ? materialColor.mul(vec4(vec3(toonLevel), 1)) : materialColor.mul(toonLevel);
    // flat cartoon colours: no self-shadow speckle, and a little self-light so the ground bounce
    // and shadow side never muddy the white fur
    toon.emissiveNode = uniform(src.color.clone().multiplyScalar(0.3)).mul(toonFill);
    m.material = toon;
    m.receiveShadow = false;
    if (src.name.includes('ink') || src.name.includes('noOutline')) continue;
    const sk = m as THREE.SkinnedMesh;
    let line: THREE.Mesh;
    if (sk.isSkinnedMesh) {
      const sline = new THREE.SkinnedMesh(m.geometry, outlineMaterial(outline));
      sline.bind(sk.skeleton, sk.bindMatrix);
      line = sline;
    } else line = new THREE.Mesh(m.geometry, outlineMaterial(outline));
    line.position.copy(m.position);
    line.quaternion.copy(m.quaternion);
    line.scale.copy(m.scale);
    line.frustumCulled = false;
    line.castShadow = false;
    line.receiveShadow = false;
    m.parent?.add(line);
  }
}
