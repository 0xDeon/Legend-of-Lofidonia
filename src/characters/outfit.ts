import * as THREE from 'three/webgpu';
import { gltfLoader } from '../engine/gltf';

export type Outfit = { meshes: THREE.SkinnedMesh[]; covered: Set<string>; remove(): void };

/** For each vertex of a skinned mesh, the name of the bone that moves it most. */
function dominantBones(m: THREE.SkinnedMesh): string[] {
  const si = m.geometry.getAttribute('skinIndex');
  const sw = m.geometry.getAttribute('skinWeight');
  const out: string[] = new Array(si.count);
  for (let i = 0; i < si.count; i++) {
    let best = -1;
    let bi = 0;
    for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
    out[i] = m.skeleton.bones[bi]?.name ?? '';
  }
  return out;
}

/** The body's triangles minus those whose three corners all ride bones in `covered`, as a new index. */
function uncovered(body: THREE.SkinnedMesh, covered: Set<string>): THREE.BufferGeometry {
  const src = body.geometry;
  const owner = dominantBones(body);
  const idx = src.index;
  const count = idx ? idx.count : src.getAttribute('position').count;
  const at = (i: number) => (idx ? idx.getX(i) : i);
  const groups = src.groups.length ? src.groups : [{ start: 0, count, materialIndex: 0 }];
  const kept: number[] = [];
  const g = new THREE.BufferGeometry();
  for (const gr of groups) {
    const start = kept.length;
    for (let i = gr.start; i < Math.min(gr.start + gr.count, count); i += 3) {
      const a = at(i);
      const b = at(i + 1);
      const c = at(i + 2);
      if (covered.has(owner[a]) && covered.has(owner[b]) && covered.has(owner[c])) continue;
      kept.push(a, b, c);
    }
    if (src.groups.length) g.addGroup(start, kept.length - start, gr.materialIndex);
  }
  for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
  g.morphAttributes = src.morphAttributes;
  g.setIndex(kept);
  g.boundingBox = src.boundingBox;
  g.boundingSphere = src.boundingSphere;
  return g;
}

/**
 * Dress a character in an outfit GLB whose SkinnedMeshes use the same bone names as the body (e.g. Mixamo's).
 * The outfit is bound to the body's own skeleton, so every clip moves it, and the body triangles it covers
 * (those riding only bones the outfit's vertices ride) are hidden.
 */
export async function wearOutfit(character: THREE.Object3D, url: string): Promise<Outfit> {
  const bodies: THREE.SkinnedMesh[] = [];
  character.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) bodies.push(o as THREE.SkinnedMesh);
  });
  if (!bodies.length) throw new Error('wearOutfit: character has no skinned body');
  const bones = new Map(bodies[0].skeleton.bones.map((b) => [b.name, b]));

  const gltf = await gltfLoader().loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const meshes: THREE.SkinnedMesh[] = [];
  gltf.scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh);
  });
  const covered = new Set<string>();
  const host = bodies[0].parent ?? character;
  for (const m of meshes) {
    const mine = m.skeleton.bones.map((b) => {
      const t = bones.get(b.name);
      if (!t) throw new Error(`wearOutfit: bone ${b.name} is not on the body`);
      return t;
    });
    for (const n of dominantBones(m)) covered.add(n);
    // attached skinning cancels the mesh's own placement: vertices land at bone * boneInverse * bindMatrix
    m.bind(new THREE.Skeleton(mine, m.skeleton.boneInverses), m.bindMatrix);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    host.add(m);
  }

  const before = bodies.map((b) => b.geometry);
  bodies.forEach((b) => (b.geometry = uncovered(b, covered)));
  return {
    meshes,
    covered,
    remove() {
      for (const m of meshes) m.removeFromParent();
      bodies.forEach((b, i) => (b.geometry = before[i]));
    },
  };
}
