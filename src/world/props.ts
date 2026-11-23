import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyWind } from './wind';

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
loader.setDRACOLoader(draco);
const cache = new Map<string, Promise<GLTF>>();
const load = (url: string) => {
  let p = cache.get(url);
  if (!p) cache.set(url, (p = loader.loadAsync(url)));
  return p;
};

export type Placement = { x: number; y: number; z: number; rot: number; scale: number };
/** One drawable piece of a prop, in prop space: feet on y=0, normalised so the prop is 1 unit tall. */
export type Part = { geo: THREE.BufferGeometry; mat: THREE.Material };

type PartOpts = { wind?: number };

/**
 * Cutout foliage without the see-through look: alpha is boosted per mip level (so leaves don't thin
 * out at distance) and sharpened to a one-pixel edge, so anything above the cutoff is fully solid.
 */
export function crispAlpha(mat: THREE.Material) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <alphatest_fragment>',
      `#ifdef USE_MAP
  {
    vec2 tx = vMapUv * vec2(textureSize(map, 0));
    float lod = max(0.0, 0.5 * log2(max(dot(dFdx(tx), dFdx(tx)), dot(dFdy(tx), dFdy(tx)))));
    diffuseColor.a *= 1.0 + lod * 0.3;
  }
#endif
  diffuseColor.a = clamp((diffuseColor.a - alphaTest) / max(fwidth(diffuseColor.a), 0.0001) + 0.5, 0.0, 1.0);
  if (diffuseColor.a < 0.02) discard;`,
    );
  };
  const key = mat.customProgramCacheKey.bind(mat);
  mat.customProgramCacheKey = () => `${key()}|crisp`;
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
    const mat = src.clone();
    const cutout = src.transparent || src.alphaTest > 0;
    if (cutout) {
      mat.transparent = false;
      mat.depthWrite = true;
      mat.alphaTest = 0.5;
      mat.side = THREE.DoubleSide;
      mat.alphaToCoverage = true;
      crispAlpha(mat);
      (mat as THREE.MeshStandardMaterial).color?.multiplyScalar(0.78);
      (mat as THREE.MeshStandardMaterial).envMapIntensity = 0.55;
    }
    if (opts.wind && cutout) applyWind(mat, 1, opts.wind);
    if (mat.map) mat.map.anisotropy = 8;
    return { geo: g, mat };
  });
}

/** Load every top-level object of a pack GLB as normalised parts, keyed by object name. */
export async function loadPack(url: string, opts: Record<string, PartOpts> = {}): Promise<Map<string, Part[]>> {
  const gltf = await load(url);
  const out = new Map<string, Part[]>();
  for (const child of gltf.scene.children) out.set(child.name, toParts(child, opts[child.name] ?? opts['*'] ?? {}));
  return out;
}

/** Legacy single-prop GLB (Poly Haven), normalised the same way. */
export async function loadProp(url: string, opts: PartOpts = {}): Promise<Part[]> {
  const gltf = await load(url);
  return toParts(gltf.scene, opts);
}

type Cell = { cx: number; cz: number; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] };

export type Field = { group: THREE.Group; update(focus: THREE.Vector3): void };

/**
 * Scatter a prop over the world in square cells. Each cell is its own InstancedMesh so the camera
 * and the shadow camera cull it; cells past `far` are hidden and cells past `lod` swap to `farParts`.
 * Placement `scale` is the prop's height in metres.
 */
export function scatterField(
  parts: Part[],
  placements: Placement[],
  o: { cell?: number; far: number; lod?: number; farParts?: Part[]; shadow?: number; castShadow?: boolean },
): Field {
  const size = o.cell ?? (o.far > 200 ? 112 : o.far > 100 ? 72 : 48);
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
  const build = (ps: Part[], items: Placement[]) =>
    ps.map((part) => {
      const inst = new THREE.InstancedMesh(part.geo, part.mat, items.length);
      items.forEach((p, i) => {
        q.setFromAxisAngle(up, p.rot);
        inst.setMatrixAt(i, m.compose(v.set(p.x, p.y, p.z), q, s.setScalar(p.scale)));
      });
      inst.computeBoundingSphere();
      inst.castShadow = o.castShadow !== false;
      inst.receiveShadow = true;
      group.add(inst);
      return inst;
    });
  const cells: Cell[] = [];
  for (const [k, items] of buckets) {
    const [i, j] = k.split(',').map(Number);
    cells.push({ cx: (i + 0.5) * size, cz: (j + 0.5) * size, near: build(parts, items), far: o.farParts ? build(o.farParts, items) : [] });
  }
  const pad = size * 0.71;
  return {
    group,
    update(f) {
      for (const c of cells) {
        const d = Math.hypot(c.cx - f.x, c.cz - f.z) - pad;
        const show = d < o.far;
        const useFar = show && c.far.length > 0 && d > (o.lod ?? Infinity);
        const shadow = d < (o.shadow ?? 50);
        for (const n of c.near) {
          n.visible = show && !useFar;
          n.castShadow = shadow && o.castShadow !== false;
        }
        for (const n of c.far) {
          n.visible = useFar;
          n.castShadow = false;
        }
      }
    },
  };
}
