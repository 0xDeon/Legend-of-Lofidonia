import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyWind } from './wind';

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
loader.setDRACOLoader(draco);

export type Placement = { x: number; y: number; z: number; rot: number; scale: number };

/**
 * Instance every mesh of a prop GLB at the given placements. Sub-mesh transforms are baked so
 * multi-part props stay assembled. Foliage props sway with the wind.
 */
export async function instanceProp(
  url: string,
  placements: Placement[],
  opts: { wind?: number; targetSize?: number } = {},
): Promise<THREE.Group> {
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const size = box.getSize(new THREE.Vector3());
  const norm = opts.targetSize ? opts.targetSize / Math.max(size.x, size.y, size.z) : 1;
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    geo.translate(0, -box.min.y, 0);
    const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
    if (opts.wind) {
      mat.side = THREE.DoubleSide;
      applyWind(mat, size.y, opts.wind);
    }
    const inst = new THREE.InstancedMesh(geo, mat, placements.length);
    placements.forEach((p, i) => {
      q.setFromAxisAngle(up, p.rot);
      const s = p.scale * norm;
      m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(s, s, s));
      inst.setMatrixAt(i, m);
    });
    inst.castShadow = true;
    inst.receiveShadow = true;
    group.add(inst);
  });
  return group;
}
