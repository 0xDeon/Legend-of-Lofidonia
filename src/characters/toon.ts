import * as THREE from 'three';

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
  const m = new THREE.MeshBasicMaterial({ color: '#12141c', side: THREE.BackSide });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uOutline = { value: width };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uOutline;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(normal) * uOutline;');
  };
  m.customProgramCacheKey = () => `outline-${width}`;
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
    const toon = new THREE.MeshToonMaterial({ color: src.color, map: src.map ?? null, gradientMap: toonRamp() });
    toon.name = src.name;
    // flat cartoon colours: no self-shadow speckle, and a little self-light so the ground bounce
    // and shadow side never muddy the white fur
    toon.emissive = src.color.clone().multiplyScalar(0.3);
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
