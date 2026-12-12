import * as THREE from 'three/webgpu';
import { createBodyMask, INSET } from './bodyMask';
import { bindToBody, boneIndex, OutfitManager } from './outfitManager';
import type { OutfitKit, OutfitPiece } from './kit';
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

/** The body's rest pose under Mixamo names, listed spine first, with the mesh 0.5 m higher in its file. */
function pieceOn(spineAt: number) {
  const hips = Object.assign(new THREE.Bone(), { name: 'mixamorigHips' });
  const spine = Object.assign(new THREE.Bone(), { name: 'mixamorigSpine' });
  hips.add(spine);
  spine.position.y = spineAt;
  hips.updateMatrixWorld(true);
  const piece = tri(1.5, 0, new THREE.MeshStandardMaterial());
  piece.geometry.translate(0, -0.5, 0);
  piece.bind(new THREE.Skeleton([spine, hips]), new THREE.Matrix4().makeTranslation(0, 0.5, 0));
  return piece;
}

test('a piece from another file binds by bone name, sits where it was made and follows the body', () => {
  const { model, bones } = body();
  const mask = createBodyMask(model)!;
  const piece = pieceOn(1);
  bindToBody(piece, mask.mesh, boneIndex(mask.mesh));
  expect(piece.skeleton.bones).toEqual([bones[1], bones[0]]);
  model.updateMatrixWorld(true);
  expect(piece.getVertexPosition(0, new THREE.Vector3()).y).toBeCloseTo(1.5);
  bones[1].position.x = 2; // the spine moves; the piece rides it
  model.updateMatrixWorld(true);
  piece.skeleton.update();
  expect(piece.getVertexPosition(0, new THREE.Vector3()).x).toBeCloseTo(2);
});

test('a piece fitted on a shorter body moves with the bones to a taller one', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  // fitted where the spine stood 0.8 m above the hips; this body's spine stands 1 m up
  const piece = pieceOn(0.8);
  piece.geometry.translate(0, -0.2, 0);
  bindToBody(piece, mask.mesh, boneIndex(mask.mesh));
  model.updateMatrixWorld(true);
  piece.skeleton.update();
  expect(piece.getVertexPosition(0, new THREE.Vector3()).y).toBeCloseTo(1.5);
});

test('a piece riding a bone the body lacks is refused', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  const own = rig(['mixamorigTail']);
  const piece = tri(0, 0, new THREE.MeshStandardMaterial());
  piece.bind(own.skeleton, new THREE.Matrix4());
  expect(() => bindToBody(piece, mask.mesh, boneIndex(mask.mesh))).toThrow(/mixamorigTail/);
});

test('turning fit morphs on and off leaves the shape morphs as the kit set them', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  mask.mesh.morphTargetDictionary = { bulk: 0, fit_a: 1 };
  mask.mesh.morphTargetInfluences = [0, 0];
  mask.setMorphs({ bulk: 0.35, missing: 1 });
  mask.setFit(['a']);
  expect(mask.mesh.morphTargetInfluences).toEqual([0.35, 1]);
  mask.setFit([]);
  expect(mask.mesh.morphTargetInfluences).toEqual([0.35, 0]);
});

test('a piece made for another base body is not offered', () => {
  const { model } = body();
  const piece = (id: string, base?: string): OutfitPiece => ({ id, slot: 'torso', glb: '', skeleton: 'ue', hides: [], url: '', ...(base ? { base } : {}) });
  const kit: OutfitKit = { skeleton: 'ue', base: 'http://x/male.glb', pieces: [piece('m', 'http://x/male.glb'), piece('f', 'http://x/female.glb'), piece('any')], default: [] };
  expect(new OutfitManager(createBodyMask(model)!, kit).pieces.map((p) => p.id)).toEqual(['m', 'any']);
});

test('a head with a skin colour colours the body while worn, and the body gets its own back after', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  const color = (mask.mesh.material as THREE.MeshStandardMaterial).color;
  color.set('#804020');
  const m = new OutfitManager(mask, { skeleton: 'ue', base: '', pieces: [], default: [] });
  const head = { id: 'h', slot: 'head', glb: '', skeleton: 'ue', hides: [], url: '', skin: '#e0b090' } as OutfitPiece;
  m.worn.set('head', { piece: head, meshes: [], textures: [] });
  (m as unknown as { refresh(): void }).refresh();
  expect(color.getHexString()).toBe('e0b090');
  m.unequip('head');
  expect(color.getHexString()).toBe('804020');
});

test('regions under clothing sink into the body, away from bare skin, and come back when taken off', () => {
  const { model } = body();
  const mask = createBodyMask(model)!;
  const pos = mask.mesh.geometry.getAttribute('position');
  const z = () => [...Array(pos.count).keys()].map((i) => +pos.getZ(i).toFixed(4));
  mask.setInset(new Set(['torso']));
  // hips (first three) stay; the torso triangle, a metre from any bare skin, goes in by the full depth
  expect(z()).toEqual([0, 0, 0, -INSET, -INSET, -INSET]);
  mask.setInset(new Set());
  expect(z()).toEqual([0, 0, 0, 0, 0, 0]);
});
