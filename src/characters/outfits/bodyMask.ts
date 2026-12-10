import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const REGION_PREFIX = 'region_';

/**
 * The base body as one skinned mesh (one draw) whose regions can be left out of the draw. The kit exports the body
 * with one primitive per region (material `region_<name>`, tools/blender/body_regions.py); this merges them and
 * keeps each region's index range, so hiding regions only rewrites the index buffer. Also drives the body's
 * per-piece fit morphs (fit_<piece id>).
 */
export type BodyMask = {
  mesh: THREE.SkinnedMesh;
  regions: string[];
  setHidden(regions: Set<string>): void;
  setFit(pieceIds: Iterable<string>): void;
  /** Weights of the body's shape morphs (any morph but fit_*), by name. */
  setMorphs(weights: Record<string, number>): void;
  dispose(): void;
};

/** Set the named morph weights a mesh has; the rest stay. */
export function setMorphs(mesh: THREE.Mesh, weights: Record<string, number>) {
  const dict = mesh.morphTargetDictionary;
  if (!dict || !mesh.morphTargetInfluences) return;
  for (const [name, w] of Object.entries(weights)) if (dict[name] !== undefined) mesh.morphTargetInfluences[dict[name]] = w;
}

export function isRegionBody(o: THREE.Object3D): o is THREE.SkinnedMesh {
  const m = o as THREE.SkinnedMesh;
  return !!m.isSkinnedMesh && !Array.isArray(m.material) && m.material.name.startsWith(REGION_PREFIX);
}

/** Merge the region parts found under `model` into one mesh in their place; null if the model has none. */
export function createBodyMask(model: THREE.Object3D): BodyMask | null {
  const parts: THREE.SkinnedMesh[] = [];
  model.traverse((o) => isRegionBody(o) && parts.push(o));
  if (!parts.length) return null;
  const first = parts[0];
  const geo = mergeGeometries(parts.map((p) => p.geometry), true);
  if (!geo) throw new Error('body regions do not share attributes');
  const index = geo.getIndex()!;
  const ranges = new Map<string, [number, number]>();
  parts.forEach((p, i) => {
    const g = geo.groups[i];
    ranges.set((p.material as THREE.Material).name.slice(REGION_PREFIX.length), [g.start, g.count]);
  });
  geo.clearGroups();
  const all = index.array.slice();
  const material = (first.material as THREE.Material).clone();
  material.name = 'base_body';
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.name = 'base_body';
  mesh.morphTargetDictionary = { ...(first.morphTargetDictionary ?? {}) };
  mesh.morphTargetInfluences = new Array(Object.keys(mesh.morphTargetDictionary).length).fill(0);
  mesh.position.copy(first.position);
  mesh.quaternion.copy(first.quaternion);
  mesh.scale.copy(first.scale);
  const parent = first.parent!;
  parent.add(mesh);
  mesh.bind(first.skeleton, first.bindMatrix);
  for (const p of parts) {
    p.removeFromParent();
    (p.material as THREE.Material).dispose();
  }

  let hidden = new Set<string>();
  return {
    mesh,
    regions: [...ranges.keys()],
    setHidden(next) {
      if (next.size === hidden.size && [...next].every((r) => hidden.has(r))) return;
      hidden = new Set(next);
      const keep = [...ranges].filter(([r]) => !hidden.has(r));
      const n = keep.reduce((s, [, [, c]]) => s + c, 0);
      const out = new (all.constructor as Uint32ArrayConstructor)(n);
      let at = 0;
      for (const [, [s, c]] of keep) {
        out.set(all.subarray(s, s + c), at);
        at += c;
      }
      geo.setIndex(new THREE.BufferAttribute(out, 1));
      mesh.visible = n > 0;
    },
    setFit(ids) {
      const on = new Set([...ids].map((id) => `fit_${id}`));
      for (const [name, i] of Object.entries(mesh.morphTargetDictionary!)) if (name.startsWith('fit_')) mesh.morphTargetInfluences![i] = on.has(name) ? 1 : 0;
    },
    setMorphs(weights) {
      setMorphs(mesh, weights);
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}
