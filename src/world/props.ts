import * as THREE from 'three/webgpu';
import { clamp, dFdx, float, dFdy, dot, log2, materialColor, max, mix, normalViewGeometry, normalize, smoothstep, texture, textureSize, uv, vec2, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { asNodeMaterial } from './nodes';
import { quality } from '../engine/quality';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyWind } from './wind';

const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
const loader = new GLTFLoader().setDRACOLoader(draco);
/** Streams after the loading screen lifts: its own manager, so the loading screen doesn't wait for it. */
const streamLoader = new GLTFLoader(new THREE.LoadingManager()).setDRACOLoader(draco);
const cache = new Map<string, Promise<GLTF>>();
const load = (url: string, stream = false) => {
  let p = cache.get(url);
  if (!p) cache.set(url, (p = (stream ? streamLoader : loader).loadAsync(url)));
  return p;
};

export type Placement = { x: number; y: number; z: number; rot: number; scale: number };
/** One drawable piece of a prop, in prop space: feet on y=0, normalised so the prop is 1 unit tall. */
export type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };

type PartOpts = { wind?: number; /** Buildings: keep the model's own material and normals, only harden the alpha edges. */ solid?: boolean };

/**
 * Cutout foliage without the see-through look: alpha is boosted per mip level (so leaves don't thin
 * out at distance), so anything above the cutoff is fully solid, and the cut edge is darkened a little.
 */
export function crispAlpha(mat: THREE.NodeMaterial) {
  const map = (mat as THREE.MeshStandardNodeMaterial).map;
  if (!map) return;
  const tx = uv().mul(vec2(textureSize(texture(map)) as unknown as Node<'ivec2'>));
  const lod = max(0, log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx)))).mul(0.5));
  const a = texture(map).a.mul(lod.mul(0.3).add(1));
  const edge = mix(0.8, 1.0, smoothstep(float(mat.alphaTest), float(Math.min(1, mat.alphaTest + 0.25)), a));
  mat.colorNode = vec4(materialColor.rgb.mul(edge), clamp(a, 0, 1));
}

function toParts(root: THREE.Object3D, opts: PartOpts): Part[] {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const box = new THREE.Box3();
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) meshes.push(m);
  });
  const geos = meshes.map((m) => {
    const g = m.geometry.clone();
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    g.computeBoundingBox();
    box.union(g.boundingBox!);
    return g;
  });
  const h = box.max.y - box.min.y || 1;
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  return meshes.map((m, i) => {
    const g = geos[i];
    g.translate(-cx, -box.min.y, -cz);
    g.scale(1 / h, 1 / h, 1 / h);
    g.computeBoundingSphere();
    const src = m.material as THREE.MeshStandardMaterial;
    const cutout = src.transparent || src.alphaTest > 0;
    let mat = asNodeMaterial(src.clone());
    if (cutout && opts.solid) {
      mat.transparent = false;
      mat.alphaTest = 0.5;
      mat.depthWrite = true;
    } else if (cutout) {
      // Foliage: plain matte cards (the packs' specular layer, normal maps and per-face normals
      // gave white rims and black back faces). Normals point out from the trunk so the canopy
      // shades as one rounded volume.
      mat = new THREE.MeshStandardNodeMaterial({
        map: src.map,
        color: src.color.clone().multiplyScalar(0.72),
        roughness: 1,
        metalness: 0,
        alphaTest: 0.5,
        side: THREE.DoubleSide,
        envMapIntensity: 0.3,
      });
      mat.alphaToCoverage = false;
      foliageNormals(g);
      crispAlpha(mat);
      solidNormals(mat);
    }
    if (opts.wind && cutout) applyWind(mat, 1, opts.wind);
    const std = mat as THREE.MeshStandardNodeMaterial;
    if (std.map) std.map.anisotropy = 8;
    return { geo: g, mat };
  });
}

/** Outward, upward-biased normals for a foliage card set (prop space: trunk on the Y axis, height 1). */
function foliageNormals(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position');
  const n = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), (p.getY(i) - 0.55) * 0.8 + 0.45, p.getZ(i)).normalize();
    v.toArray(n, i * 3);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
}

/** Use the interpolated vertex normal on both faces of a card (no back-face flip, no normal map). */
function solidNormals(mat: THREE.NodeMaterial) {
  mat.normalNode = normalize(normalViewGeometry);
}

/** Load every top-level object of a pack GLB as normalised parts, keyed by object name. */
export async function loadPack(url: string, opts: Record<string, PartOpts> = {}, stream = false): Promise<Map<string, Part[]>> {
  const gltf = await load(url, stream);
  const out = new Map<string, Part[]>();
  for (const child of gltf.scene.children) out.set(child.name, toParts(child, opts[child.name] ?? opts['*'] ?? {}));
  return out;
}

/** Legacy single-prop GLB (Poly Haven), normalised the same way. */
export async function loadProp(url: string, opts: PartOpts = {}, stream = false): Promise<Part[]> {
  const gltf = await load(url, stream);
  return toParts(gltf.scene, opts);
}

type Cell = { cx: number; cz: number; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] };

export type Field = { group: THREE.Group; update(focus: THREE.Vector3): void };

/**
 * Scatter a prop over the world in square cells. Each cell is its own InstancedMesh so the camera
 * and the shadow camera cull it; cells past `far` are hidden, and each instance past `lod` swaps to `farParts`.
 * Placement `scale` is the prop's height in metres.
 */
export function scatterField(
  parts: Part[],
  placements: Placement[],
  o: { cell?: number; far: number; lod?: number; farParts?: Part[]; shadow?: number; castShadow?: boolean },
): Field {
  // big cells: the renderer walks every batch every frame (twice, with the shadow pass), and the CPU is
  // the bottleneck, so fewer, larger batches beat finer culling
  const size = o.cell ?? (o.far > 200 ? 224 : o.far > 100 ? 144 : 96);
  const group = new THREE.Group();
  const buckets = new Map<string, Placement[]>();
  for (const p of placements) {
    const k = `${Math.floor(p.x / size)},${Math.floor(p.z / size)}`;
    let b = buckets.get(k);
    if (!b) buckets.set(k, (b = []));
    b.push(p);
  }
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const v = new THREE.Vector3();
  const s = new THREE.Vector3();
  const build = (ps: Part[], mats: Float32Array, n: number) =>
    ps.map((part) => {
      const inst = new THREE.InstancedMesh(part.geo, part.mat, n);
      inst.instanceMatrix.array.set(mats);
      inst.computeBoundingSphere();
      // placed once and never moved: skip the per-frame matrix rebuild
      inst.matrixAutoUpdate = false;
      inst.castShadow = o.castShadow !== false;
      inst.receiveShadow = true;
      group.add(inst);
      return inst;
    });
  type LodCell = Cell & { items: Placement[]; mats: Float32Array; state: 'near' | 'far' | 'split' | '' };
  const cells: LodCell[] = [];
  for (const [k, items] of buckets) {
    const [i, j] = k.split(',').map(Number);
    const mats = new Float32Array(items.length * 16);
    items.forEach((p, n) => {
      q.setFromAxisAngle(up, p.rot);
      m.compose(v.set(p.x, p.y, p.z), q, s.setScalar(p.scale)).toArray(mats, n * 16);
    });
    cells.push({
      cx: (i + 0.5) * size,
      cz: (j + 0.5) * size,
      near: build(parts, mats, items.length),
      far: o.farParts ? build(o.farParts, mats, items.length) : [],
      items,
      mats,
      state: '',
    });
  }
  const pad = size * 0.71;
  // draw, detail and shadow distances follow the quality settings live
  let lod = o.lod ?? Infinity;

  /** Fill a cell's near and far batches with every instance on the chosen side of the LOD line. */
  function split(c: LodCell, fx: number, fz: number) {
    let nn = 0;
    let nf = 0;
    const nearArr = c.near.map((x) => x.instanceMatrix.array as Float32Array);
    const farArr = c.far.map((x) => x.instanceMatrix.array as Float32Array);
    c.items.forEach((p, k) => {
      const src = c.mats.subarray(k * 16, k * 16 + 16);
      if (Math.hypot(p.x - fx, p.z - fz) < lod) {
        for (const a of nearArr) a.set(src, nn * 16);
        nn++;
      } else {
        for (const a of farArr) a.set(src, nf * 16);
        nf++;
      }
    });
    for (const x of c.near) {
      x.count = nn;
      x.instanceMatrix.needsUpdate = true;
    }
    for (const x of c.far) {
      x.count = nf;
      x.instanceMatrix.needsUpdate = true;
    }
  }
  function whole(c: LodCell, list: THREE.InstancedMesh[]) {
    for (const x of list) {
      (x.instanceMatrix.array as Float32Array).set(c.mats);
      x.count = c.items.length;
      x.instanceMatrix.needsUpdate = true;
    }
  }

  return {
    group,
    update(f) {
      const qs = quality();
      lod = (o.lod ?? Infinity) * qs.detailDistance;
      const far = o.far * qs.drawDistance;
      const shadowFar = (o.shadow ?? 50) * qs.shadowDistance;
      for (const c of cells) {
        const d = Math.hypot(c.cx - f.x, c.cz - f.z);
        const show = d - pad < far;
        const shadow = d - pad < shadowFar;
        // per instance LOD: whole cell near, whole cell far, or split along the LOD distance
        let state: LodCell['state'] = 'near';
        if (c.far.length > 0) state = d + pad < lod ? 'near' : d - pad > lod ? 'far' : 'split';
        if (state === 'split') split(c, f.x, f.z);
        else if (state !== c.state) whole(c, state === 'near' ? c.near : c.far);
        c.state = state;
        for (const n of c.near) {
          n.visible = show && state !== 'far' && n.count > 0;
          n.castShadow = shadow && o.castShadow !== false;
        }
        for (const n of c.far) {
          n.visible = show && state !== 'near' && n.count > 0;
          n.castShadow = false;
        }
      }
    },
  };
}
