import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const REGION_PREFIX = 'region_';
/** How far regions under clothing sink into the body, and over what distance from bare skin they ease in (m). */
export const INSET = 0.012;
const INSET_EASE = 0.03;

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
  /** Sink these regions INSET into the body, easing to nothing toward regions that are neither inset nor hidden.
   * Bodies with morph targets are left as they are. */
  setInset(regions: Set<string>): void;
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
  let inset = new Set<string>();
  let graph: InsetGraph | null = null;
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
      if (graph && inset.size) sink(geo, graph, inset, hidden);
    },
    setFit(ids) {
      const on = new Set([...ids].map((id) => `fit_${id}`));
      for (const [name, i] of Object.entries(mesh.morphTargetDictionary!)) if (name.startsWith('fit_')) mesh.morphTargetInfluences![i] = on.has(name) ? 1 : 0;
    },
    setMorphs(weights) {
      setMorphs(mesh, weights);
    },
    setInset(next) {
      // a body with morphs (fit_*, bulk) is pulled in by its fit morphs; moving its rest positions under them warps it
      if (geo.morphAttributes.position?.length) return;
      if (next.size === inset.size && [...next].every((r) => inset.has(r))) return;
      inset = new Set(next);
      graph ??= insetGraph(geo, all, ranges);
      sink(geo, graph, inset, hidden);
    },
    dispose() {
      geo.dispose();
      material.dispose();
    },
  };
}

type InsetGraph = {
  rest: Float32Array;
  /** per vertex: its welded id (vertices at one spot share one) */
  weld: Uint32Array;
  /** per welded id: the regions its vertices belong to */
  regions: Set<string>[];
  /** per welded id: neighbours and edge lengths */
  next: [number, number][][];
};

function insetGraph(geo: THREE.BufferGeometry, index: ArrayLike<number>, ranges: Map<string, [number, number]>): InsetGraph {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const ids = new Map<string, number>();
  const weld = new Uint32Array(pos.count);
  const at: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    const key = `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
    let id = ids.get(key);
    if (id === undefined) {
      id = at.length;
      ids.set(key, id);
      at.push(new THREE.Vector3().fromBufferAttribute(pos, i));
    }
    weld[i] = id;
  }
  const regions = at.map(() => new Set<string>());
  const next: [number, number][][] = at.map(() => []);
  for (const [r, [start, count]] of ranges) {
    for (let k = start; k < start + count; k += 3) {
      const t = [weld[index[k]], weld[index[k + 1]], weld[index[k + 2]]];
      for (let j = 0; j < 3; j++) {
        regions[t[j]].add(r);
        const a = t[j];
        const b = t[(j + 1) % 3];
        const d = at[a].distanceTo(at[b]);
        next[a].push([b, d]);
        next[b].push([a, d]);
      }
    }
  }
  return { rest: (pos.array as Float32Array).slice(), weld, regions, next };
}

/** Rewrite the body's rest positions: inset regions moved in along their normals, eased by distance to bare skin. */
function sink(geo: THREE.BufferGeometry, g: InsetGraph, inset: Set<string>, hidden: Set<string>) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nor = geo.getAttribute('normal') as THREE.BufferAttribute;
  const arr = pos.array as Float32Array;
  arr.set(g.rest);
  if (inset.size) {
    const n = g.regions.length;
    const dist = new Float32Array(n).fill(Infinity);
    // bare skin: a spot on a region neither inset nor hidden
    const queue: number[] = [];
    for (let v = 0; v < n; v++) {
      for (const r of g.regions[v]) {
        if (!inset.has(r) && !hidden.has(r)) {
          dist[v] = 0;
          queue.push(v);
          break;
        }
      }
    }
    // shortest paths over the edges, only as far as the ease reaches (a plain queue relaxed until nothing changes)
    for (let qi = 0; qi < queue.length; qi++) {
      const v = queue[qi];
      for (const [w, d] of g.next[v]) {
        const nd = dist[v] + d;
        if (nd < dist[w] && nd < INSET_EASE) {
          dist[w] = nd;
          queue.push(w);
        }
      }
    }
    for (let i = 0; i < pos.count; i++) {
      const v = g.weld[i];
      if (![...g.regions[v]].some((r) => inset.has(r))) continue;
      const t = Math.min(1, dist[v] / INSET_EASE);
      const k = INSET * t * t * (3 - 2 * t);
      arr[i * 3] -= nor.getX(i) * k;
      arr[i * 3 + 1] -= nor.getY(i) * k;
      arr[i * 3 + 2] -= nor.getZ(i) * k;
    }
  }
  pos.needsUpdate = true;
}
