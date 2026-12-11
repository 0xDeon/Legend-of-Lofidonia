import * as THREE from 'three/webgpu';
import { createBodyMask } from './bodyMask';
import type { OutfitKit, OutfitPiece, Slot } from './kit';
import { OutfitManager } from './outfitManager';
import { equip, loadLoadout, outfitOf, register, restoreLoadout, saveLoadout, unequip, wearOutfit } from './wardrobe';

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    length: 0,
  };
}

function body() {
  const bone = Object.assign(new THREE.Bone(), { name: 'pelvis' });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(12).fill(0), 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  g.setIndex([0, 1, 2]);
  const mesh = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial({ name: 'region_torso' }));
  const model = new THREE.Group();
  model.add(bone, mesh);
  mesh.bind(new THREE.Skeleton([bone]), new THREE.Matrix4());
  return createBodyMask(model)!;
}

const piece = (id: string, slot: Slot): OutfitPiece => ({ id, slot, glb: '', skeleton: 'mixamo', hides: [], url: '' });
const PIECES = [
  piece('head', 'head'),
  piece('hair', 'hair'),
  piece('shirt', 'torso'),
  piece('coat', 'torso'),
  piece('jeans', 'legs'),
  piece('boots', 'feet'),
  piece('gloves', 'hands'),
];

/** An outfit whose pieces go on at once, without loading glTFs. */
function dressed(worn: string[] = []) {
  const kit: OutfitKit = {
    skeleton: 'mixamo',
    base: '',
    pieces: PIECES,
    default: [],
    outfits: [
      { id: 'casual', name: 'Casual', pieces: ['shirt', 'jeans', 'boots'] },
      { id: 'cold', name: 'Cold', pieces: ['coat', 'jeans', 'boots', 'gloves'] },
    ],
  };
  const m = new OutfitManager(body(), kit);
  m.equip = async (p) => {
    const x = typeof p === 'string' ? PIECES.find((q) => q.id === p)! : p;
    const old = m.worn.get(x.slot);
    m.worn.set(x.slot, { piece: x, meshes: [], textures: [] });
    if (old) (m as unknown as { free(w: unknown): void }).free(old);
    (m as unknown as { refresh(): void }).refresh();
  };
  return Promise.all(worn.map((id) => m.equip(id))).then(() => m);
}

test('wearing a set of pieces fills their slots and empties the rest', async () => {
  const m = await dressed(['head', 'coat', 'gloves']);
  await m.wearAll(['head', 'shirt', 'jeans', 'nope']);
  expect(m.loadout()).toEqual(['head', 'shirt', 'jeans']);
});

test('a named outfit replaces the clothing and keeps head and hair', async () => {
  const m = await dressed(['head', 'hair', 'shirt', 'jeans', 'boots']);
  expect(m.outfitWorn()).toBe('casual');
  await m.wearOutfit('cold');
  expect(m.loadout()).toEqual(['head', 'hair', 'coat', 'jeans', 'boots', 'gloves']);
  expect(m.outfitWorn()).toBe('cold');
  await m.equip('shirt');
  expect(m.outfitWorn()).toBe(null);
  await expect(m.wearOutfit('none')).rejects.toThrow(/none/);
});

test('taking a piece off frees its geometry, materials, skeleton and own textures', () => {
  const m = new OutfitManager(body(), { skeleton: 'mixamo', base: '', pieces: PIECES, default: [] });
  const tex = new THREE.Texture();
  const mat = new THREE.MeshStandardMaterial({ map: tex });
  const mesh = new THREE.SkinnedMesh(new THREE.BufferGeometry(), mat);
  mesh.bind(new THREE.Skeleton([new THREE.Bone()]), new THREE.Matrix4());
  const freed: string[] = [];
  mesh.geometry.addEventListener('dispose', () => freed.push('geometry'));
  mat.addEventListener('dispose', () => freed.push('material'));
  tex.addEventListener('dispose', () => freed.push('texture'));
  m.worn.set('torso', { piece: PIECES[2], meshes: [mesh], textures: [tex] });
  m.unequip('torso');
  expect(freed.sort()).toEqual(['geometry', 'material', 'texture']);
  expect(m.worn.size).toBe(0);
});

test('the player outfit is saved by character on every change and put back on load', async () => {
  const s = memory();
  const m = await dressed(['head', 'shirt']);
  const leave = register('eve', m, true, s);
  await m.equip('jeans');
  expect(loadLoadout('eve', s)).toEqual(['head', 'shirt', 'jeans']);
  saveLoadout('drifter', ['coat'], s);
  expect(loadLoadout('eve', s)).toEqual(['head', 'shirt', 'jeans']);
  leave();
  await m.equip('boots');
  expect(loadLoadout('eve', s)).toEqual(['head', 'shirt', 'jeans']);

  const again = await dressed(['head', 'coat']);
  await restoreLoadout('eve', again, s);
  expect(again.loadout()).toEqual(['head', 'shirt', 'jeans']);
  expect(loadLoadout('nobody', s)).toBe(null);
});

test('other systems equip and unequip by character id while the character is in the world', async () => {
  const m = await dressed(['shirt']);
  const leave = register('drifter', m);
  expect(outfitOf('drifter')).toBe(m);
  await equip('drifter', 'boots');
  unequip('drifter', 'torso');
  await wearOutfit('drifter', 'casual');
  expect(m.outfitWorn()).toBe('casual');
  leave();
  expect(outfitOf('drifter')).toBe(null);
  expect(() => equip('drifter', 'boots')).toThrow(/drifter/);
});
