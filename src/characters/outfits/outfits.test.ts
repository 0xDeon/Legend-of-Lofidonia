import * as THREE from 'three/webgpu';
import { createBodyMask } from './bodyMask';
import { bindToBody, boneIndex } from './outfitManager';
import { canonicalBone, expandRegions } from './skeletonMap';

test('bones map to canonical names from Mixamo, three-stripped Mixamo and the game rig', () => {
  expect(canonicalBone('mixamorig:LeftHand')).toBe('LeftHand');
  expect(canonicalBone('mixamorigHips')).toBe('Hips');
  expect(canonicalBone('pelvis')).toBe('Hips');
  expect(canonicalBone('thumb_04_leaf_r')).toBe('RightHandThumb4');
  expect(canonicalBone('ball_l')).toBe('LeftToeBase');
  expect(canonicalBone('tail_01')).toBe('tail_01');
});

test('coarse region names open into their parts', () => {
  expect([...expandRegions(['arms', 'torso'])].sort()).toEqual(['arms_lower', 'arms_upper', 'torso']);
});

/** A skeleton of named bones in a chain up +y, one metre apart, with its inverses taken at rest. */
function rig(names: string[]) {
  const bones = names.map((n) => Object.assign(new THREE.Bone(), { name: n }));
  bones.forEach((b, i) => i && (bones[i - 1].add(b), b.position.set(0, 1, 0)));
  bones[0].updateMatrixWorld(true);
  return { bones, skeleton: new THREE.Skeleton(bones) };
}

/** One triangle riding bone `bone` fully, at height y. */
function tri(y: number, bone: number, material: THREE.Material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, y, 0, 0.1, y, 0, 0, y + 0.1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([bone, 0, 0, 0, bone, 0, 0, 0, bone, 0, 0, 0], 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  g.setIndex([0, 1, 2]);
  return new THREE.SkinnedMesh(g, material);
}

function body() {
  const { bones, skeleton } = rig(['pelvis', 'spine_01', 'Head']);
  const model = new THREE.Group();
  model.add(bones[0]);
  const host = new THREE.Group();
  model.add(host);
  const parts = [tri(0, 0, new THREE.MeshStandardMaterial({ name: 'region_hips' })), tri(1, 1, new THREE.MeshStandardMaterial({ name: 'region_torso' }))];
  for (const p of parts) {
    host.add(p);
    p.bind(skeleton, new THREE.Matrix4());
  }
  return { model, bones };
}

test('the body merges its regions into one mesh and leaves hidden ones out of the draw', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  let meshes = 0;
  model.traverse((o) => (o as THREE.Mesh).isMesh && meshes++);
  expect(meshes).toBe(1);
  expect(mask.regions.sort()).toEqual(['hips', 'torso']);
  mask.setHidden(new Set(['hips']));
  expect(mask.mesh.geometry.getIndex()!.count).toBe(3);
  mask.setHidden(new Set(['hips', 'torso']));
  expect(mask.mesh.visible).toBe(false);
  mask.setHidden(new Set());
  expect(mask.mesh.geometry.getIndex()!.count).toBe(6);
});

test('a piece from another file binds by bone name, sits where it was made and follows the body', () => {
  const { model, bones } = body();
  const mask = createBodyMask(model)!;
  // the piece's file lists its bones in another order, under Mixamo names, and its mesh sat 0.5 m higher
  const own = rig(['mixamorigSpine', 'mixamorigHips']);
  const piece = tri(1.5, 0, new THREE.MeshStandardMaterial());
  piece.geometry.translate(0, -0.5, 0);
  piece.bind(own.skeleton, new THREE.Matrix4().makeTranslation(0, 0.5, 0));
  bindToBody(piece, mask.mesh, boneIndex(mask.mesh));
  expect(piece.skeleton).toBe(mask.mesh.skeleton);
  expect(piece.geometry.getAttribute('skinIndex').getX(0)).toBe(1); // Spine is the body's bone 1
  model.updateMatrixWorld(true);
  const v = piece.getVertexPosition(0, new THREE.Vector3());
  expect(v.y).toBeCloseTo(1.5);
  bones[1].position.x = 2; // the spine moves; the piece rides it
  model.updateMatrixWorld(true);
  mask.mesh.skeleton.update();
  expect(piece.getVertexPosition(0, new THREE.Vector3()).x).toBeCloseTo(2);
});

test('a piece riding a bone the body lacks is refused', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  const own = rig(['mixamorigTail']);
  const piece = tri(0, 0, new THREE.MeshStandardMaterial());
  piece.bind(own.skeleton, new THREE.Matrix4());
  expect(() => bindToBody(piece, mask.mesh, boneIndex(mask.mesh))).toThrow(/mixamorigTail/);
});
