import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gltfLoader } from '../../engine/gltf';
import { createBodyMask, setMorphs, type BodyMask } from './bodyMask';
import { CLOTHING, loadKit, SLOTS, type OutfitKit, type OutfitPiece, type Slot } from './kit';
import { isShared, release, retain, sharedTexturesPlugin } from './sharedTextures';
import { canonicalBone, expandRegions } from './skeletonMap';

const loader = gltfLoader(new THREE.LoadingManager());
loader.register(sharedTexturesPlugin);

type Worn = { piece: OutfitPiece; meshes: THREE.SkinnedMesh[]; textures: THREE.Texture[] };

function texturesOf(m: THREE.Material): THREE.Texture[] {
  return Object.values(m).filter((v): v is THREE.Texture => (v as THREE.Texture)?.isTexture === true);
}

function materials(m: THREE.Mesh): THREE.Material[] {
  return Array.isArray(m.material) ? m.material : [m.material];
}

/**
 * Outfit pieces on one character: one per slot, each bound to the character's own skeleton so every clip moves
 * it. Pieces load async; equipping a slot replaces what it held. The body hides the regions the worn pieces cover
 * and turns on their fit morphs.
 */
export class OutfitManager {
  readonly worn = new Map<Slot, Worn>();
  private readonly bones: Map<string, number>;
  private readonly pending = new Map<Slot, number>();
  private seq = 0;
  private disposed = false;
  private readonly listeners = new Set<() => void>();
  private bodyColor: THREE.Color | null = null;

  constructor(
    readonly body: BodyMask,
    readonly kit: OutfitKit,
    private readonly catalog: Map<string, OutfitPiece> = new Map(kit.pieces.map((p) => [p.id, p])),
  ) {
    this.bones = boneIndex(body.mesh);
  }

  /** Pieces this character can wear: every catalog piece not tied to another base body. */
  get pieces(): OutfitPiece[] {
    return [...this.catalog.values()].filter((p) => !p.base || p.base === this.kit.base);
  }

  /** Call `fn` after every change of what is worn; returns the unsubscribe. */
  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  addPieces(pieces: Iterable<OutfitPiece>) {
    for (const p of pieces) this.catalog.set(p.id, p);
  }

  /** Put a piece on (by id or definition), replacing whatever its slot held. Resolves once it shows. */
  async equip(piece: OutfitPiece | string): Promise<void> {
    const p = typeof piece === 'string' ? this.catalog.get(piece) : piece;
    if (!p) throw new Error(`outfit: no piece ${piece as string}`);
    const ticket = ++this.seq;
    this.pending.set(p.slot, ticket);
    const gltf: GLTF = await loader.loadAsync(p.url);
    const meshes: THREE.SkinnedMesh[] = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => (o as THREE.SkinnedMesh).isSkinnedMesh && meshes.push(o as THREE.SkinnedMesh));
    const textures = [...new Set(meshes.flatMap((m) => materials(m).flatMap(texturesOf)))];
    textures.forEach((t) => isShared(t) && retain(t));
    // a later equip of the same slot, or dispose, won the race: drop this one
    if (this.disposed || this.pending.get(p.slot) !== ticket) {
      this.free({ piece: p, meshes, textures });
      return;
    }
    this.pending.delete(p.slot);
    try {
      for (const m of meshes) this.bind(m, p);
    } catch (e) {
      this.free({ piece: p, meshes, textures });
      throw e;
    }
    const old = this.worn.get(p.slot);
    this.worn.set(p.slot, { piece: p, meshes, textures });
    const host = this.body.mesh.parent!;
    for (const m of meshes) host.add(m);
    if (old) this.free(old);
    this.refresh();
  }

  unequip(slot: Slot) {
    this.pending.delete(slot);
    const w = this.worn.get(slot);
    if (!w) return;
    this.worn.delete(slot);
    this.free(w);
    this.refresh();
  }

  /** Same as equip: swapping is equipping into an occupied slot. */
  swap(piece: OutfitPiece | string) {
    return this.equip(piece);
  }

  /** Ids of the pieces worn, in slot order. */
  loadout(): string[] {
    return SLOTS.flatMap((s) => this.worn.get(s)?.piece.id ?? []);
  }

  /**
   * Wear exactly these pieces (ids this character can wear; others are skipped): each slot takes its piece, slots
   * none of them fill come off. Resolves once all show.
   */
  async wearAll(ids: Iterable<string>): Promise<void> {
    const can = new Map(this.pieces.map((p) => [p.id, p]));
    const bySlot = new Map<Slot, OutfitPiece>();
    for (const id of ids) {
      const p = can.get(id);
      if (p) bySlot.set(p.slot, p);
    }
    for (const s of SLOTS) if (!bySlot.has(s)) this.unequip(s);
    await Promise.all([...bySlot.values()].filter((p) => this.worn.get(p.slot)?.piece.id !== p.id || this.pending.has(p.slot)).map((p) => this.equip(p)));
  }

  /** Put on one of the kit's named outfits: its clothing replaces what is worn; head and hair stay. */
  wearOutfit(id: string): Promise<void> {
    const o = this.kit.outfits?.find((x) => x.id === id);
    if (!o) return Promise.reject(new Error(`outfit: no outfit ${id}`));
    const keep = this.loadout().filter((p) => !CLOTHING.includes(this.catalog.get(p)!.slot));
    return this.wearAll([...keep, ...o.pieces]);
  }

  /** The named outfit worn now, if what is worn is exactly one (head and hair aside). */
  outfitWorn(): string | null {
    const clothes = this.loadout().filter((p) => CLOTHING.includes(this.catalog.get(p)!.slot)).sort();
    const o = this.kit.outfits?.find((x) => [...x.pieces].sort().join() === clothes.join());
    return o?.id ?? null;
  }

  dispose() {
    this.disposed = true;
    this.listeners.clear();
    for (const w of this.worn.values()) this.free(w);
    this.worn.clear();
    this.body.dispose();
  }

  private bind(m: THREE.SkinnedMesh, p: OutfitPiece) {
    bindToBody(m, this.body.mesh, this.bones, `${p.id} (${p.skeleton} skeleton)`);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    m.userData.outfitPiece = p.id;
    setMorphs(m, this.kit.body?.morphs ?? {});
    const tint = p.tint;
    for (const mat of materials(m)) {
      for (const t of texturesOf(mat)) t.anisotropy = 16;
      const c = typeof tint === 'string' ? tint : tint?.[mat.name];
      if (c) (mat as THREE.MeshStandardMaterial).color?.multiply(new THREE.Color(c));
    }
  }

  private free(w: Worn) {
    for (const m of w.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      m.skeleton.dispose();
      for (const mat of materials(m)) mat.dispose();
    }
    for (const t of w.textures) {
      if (isShared(t)) release(t);
      else t.dispose();
    }
  }

  private refresh() {
    const ids = [...this.worn.values()].map((w) => w.piece.id);
    this.body.setHidden(expandRegions([...this.worn.values()].flatMap((w) => w.piece.hides)));
    this.body.setInset(expandRegions([...this.worn.values()].flatMap((w) => w.piece.covers ?? [])));
    this.body.setFit(ids);
    const color = (this.body.mesh.material as THREE.MeshStandardMaterial).color;
    this.bodyColor ??= color.clone();
    const skin = [...this.worn.values()].find((w) => w.piece.skin)?.piece.skin;
    if (skin) color.set(skin);
    else color.copy(this.bodyColor);
    for (const fn of this.listeners) fn();
  }
}

/** Bone index on `body` by canonical name (skeletonMap.ts). */
export function boneIndex(body: THREE.SkinnedMesh): Map<string, number> {
  return new Map(body.skeleton.bones.map((b, i) => [canonicalBone(b.name), i]));
}

/**
 * Rebind a piece's skinned mesh to the body's bones, matched through canonical names. The piece keeps its own bone
 * inverses: each bone carries its vertices from the rest pose the piece was fitted in to wherever the body's bone
 * is. On the body it was fitted to the two rest poses are one and the piece sits exactly where the kit put it; on
 * another body of the same skeleton it follows that body's proportions, as the body itself does. Throws if the
 * piece rides a bone the body lacks.
 */
export function bindToBody(m: THREE.SkinnedMesh, body: THREE.SkinnedMesh, bones: Map<string, number>, what = m.name) {
  const own = m.skeleton.bones.map((b) => {
    const i = bones.get(canonicalBone(b.name));
    if (i === undefined) throw new Error(`outfit ${what}: bone ${b.name} is not on this character`);
    return body.skeleton.bones[i];
  });
  const g = m.geometry;
  // (bindMatrixInverse tracks matrixWorld in attached mode, so invert the bind matrix itself)
  const toBody = body.bindMatrix.clone().invert().multiply(m.bindMatrix);
  g.applyMatrix4(toBody);
  const lin = new THREE.Matrix3().setFromMatrix4(toBody);
  for (const t of g.morphAttributes.position ?? []) (t as THREE.BufferAttribute).applyMatrix3(lin);
  m.removeFromParent();
  m.position.copy(body.position);
  m.quaternion.copy(body.quaternion);
  m.scale.copy(body.scale);
  // body.bindMatrix applied to the moved vertices gives back m.bindMatrix applied to the old: the inverses hold
  m.bind(new THREE.Skeleton(own, m.skeleton.boneInverses), body.bindMatrix);
}

/** Turn a model built from a kit's base body into a dressable one, wearing the kit's default outfit. */
export async function dress(model: THREE.Object3D, kitUrl: string): Promise<OutfitManager> {
  const kit = await loadKit(kitUrl);
  const body = createBodyMask(model);
  if (!body) throw new Error(`outfit: ${kitUrl} base has no region_* body`);
  const look = kit.body;
  if (look?.tint) (body.mesh.material as THREE.MeshStandardMaterial).color.multiply(new THREE.Color(look.tint));
  body.setMorphs(look?.morphs ?? {});
  if (look?.eyes) {
    const glow = new THREE.Color(look.eyes);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      for (const mat of materials(mesh)) {
        if (!/eye/i.test(mat.name)) continue;
        const s = mat as THREE.MeshStandardMaterial;
        s.emissive?.copy(glow);
        s.emissiveIntensity = 4;
      }
    });
  }
  const m = new OutfitManager(body, kit);
  await Promise.all(kit.default.map((id) => m.equip(id)));
  return m;
}
