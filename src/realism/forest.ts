import * as THREE from 'three/webgpu';
import { Tree } from '@dgreenheck/ez-tree';
import {
  cameraPosition, dot, float, max, mix, mx_noise_float, normalize, positionGeometry, positionLocal, positionWorld, pow, sin, texture,
  time, uniform, uv, vec3, vec4,
} from 'three/tsl';
import { rng } from '../world/noise';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());

/** One tree model: an EZ-Tree preset and seed, a height range, and optional changes to its options. */
export type TreeModel = { preset: string; seed: number; height: [number, number]; tweak?: (o: Tree['options']) => void };

/** The handful of tree models the whole forest is built from (EZ-Tree presets, different seeds). */
const DEFAULT_MODELS: TreeModel[] = [
  { preset: 'Oak Large', seed: 23399, height: [19, 25] },
  { preset: 'Oak Large', seed: 7811, height: [18, 24] },
  { preset: 'Ash Large', seed: 29919, height: [20, 26] },
  { preset: 'Ash Large', seed: 1207, height: [19, 25] },
  { preset: 'Oak Medium', seed: 35729, height: [11, 15] },
  { preset: 'Pine Large', seed: 44166, height: [22, 28] },
];

type Spot = { x: number; z: number };

/** Distance bands (m) for the three detail levels. */
const BANDS = [45, 110];

/**
 * Builds one EZ-Tree model and records where each branch level's triangles end in the index
 * buffer. EZ-Tree builds branches breadth-first, so "trunk + first limbs" is a prefix of it.
 */
function buildTree(m: TreeModel, segments?: number[]) {
  const tree = new Tree();
  tree.loadPreset(m.preset);
  tree.options.seed = m.seed;
  m.tweak?.(tree.options);
  if (segments) segments.forEach((v, i) => ((tree.options.branch.segments as unknown as Record<number, number>)[i] = v));
  const t = tree as unknown as { generateBranch: (b: { level: number }) => void; branches: { indices: number[] } };
  const orig = t.generateBranch.bind(tree);
  const levelEnd: number[] = [];
  t.generateBranch = (b) => {
    orig(b);
    levelEnd[b.level] = t.branches.indices.length;
  };
  tree.generate();
  tree.updateMatrixWorld(true);
  return { tree, levelEnd };
}

/**
 * Thins a leaf cloud for distance: keeps one leaf in `keep` and grows it about its stem so the
 * crown keeps its coverage. EZ-Tree leaves are double quads (8 vertices each) laid out in order.
 */
function thinLeaves(src: THREE.BufferGeometry, keep: number, grow: number) {
  const pos = src.attributes.position.array as Float32Array;
  const nor = src.attributes.normal.array as Float32Array;
  const uvA = src.attributes.uv.array as Float32Array;
  const out = Math.floor(pos.length / 24 / keep);
  const P = new Float32Array(out * 24);
  const N = new Float32Array(out * 24);
  const U = new Float32Array(out * 16);
  const I: number[] = [];
  for (let o = 0; o < out; o++) {
    const l = o * keep;
    const bx = (pos[l * 24 + 3] + pos[l * 24 + 6]) / 2;
    const by = (pos[l * 24 + 4] + pos[l * 24 + 7]) / 2;
    const bz = (pos[l * 24 + 5] + pos[l * 24 + 8]) / 2;
    for (let v = 0; v < 8; v++) {
      const si = l * 24 + v * 3;
      const di = o * 24 + v * 3;
      P[di] = bx + (pos[si] - bx) * grow;
      P[di + 1] = by + (pos[si + 1] - by) * grow;
      P[di + 2] = bz + (pos[si + 2] - bz) * grow;
      N.set(nor.subarray(si, si + 3), di);
      U.set(uvA.subarray(l * 16 + v * 2, l * 16 + v * 2 + 2), o * 16 + v * 2);
    }
    const b = o * 8;
    I.push(b, b + 1, b + 2, b, b + 2, b + 3, b + 4, b + 5, b + 6, b + 4, b + 6, b + 7);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setIndex(I);
  return g;
}

/**
 * A forest from six EZ-Tree models instanced hundreds of times, as in the forest scene the user
 * pointed at. EZ-Tree builds the geometry and supplies its CC0 bark and leaf textures; the materials
 * are our own node materials, because EZ-Tree's wind is an onBeforeCompile hook that WebGPU ignores.
 * Leaves sway (more at the tips of the crown), are lit through from behind, and everything casts
 * shadows so the canopy throws dappled light on the grass.
 *
 * Three detail levels per model: full up close; coarser bark and a third of the leaves (grown to
 * cover) in the middle distance; trunk, main limbs and an eighth of the leaves far away.
 * `update(cameraPosition)` re-sorts the trees into levels as the camera moves.
 */
export function createForest(opts: {
  heightAt: (x: number, z: number) => number;
  spots: Spot[];
  windDir: ReturnType<typeof mkV2>;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
  /** Other tree models (default: the mixed oak, ash and pine woods). */
  models?: TreeModel[];
  /** Replaces the leaf texture and its tint range (dark → light), e.g. for blossom. */
  leaves?: { map: THREE.Texture; lo: THREE.Color; hi: THREE.Color };
  /** Bark colour multiplier. */
  barkTint?: THREE.Color;
  seed?: number;
}) {
  const group = new THREE.Group();
  const r = rng(opts.seed ?? 404);
  const MODELS = opts.models ?? DEFAULT_MODELS;
  const per: Spot[][] = MODELS.map(() => []);
  for (const s of opts.spots) per[Math.floor(r() * MODELS.length)].push(s);
  type Lod = { meshes: THREE.InstancedMesh[]; verts: number };
  const models: { mats: THREE.Matrix4[]; pos: THREE.Vector3[]; lods: Lod[] }[] = [];
  let fullVerts = 0;
  MODELS.forEach((m, i) => {
    if (!per[i].length) return;
    const n = per[i].length;
    const { tree } = buildTree(m);
    const box = new THREE.Box3().setFromObject(tree);
    const modelH = box.max.y - box.min.y;
    const bark = tree.branchesMesh.material as THREE.MeshPhongMaterial;
    const leaf = tree.leavesMesh.material as THREE.MeshPhongMaterial;
    const barkMat = new THREE.MeshStandardNodeMaterial({ map: bark.map, normalMap: bark.normalMap, roughnessMap: (bark as unknown as { roughnessMap: THREE.Texture | null }).roughnessMap, color: opts.barkTint ? bark.color.clone().multiply(opts.barkTint) : bark.color, metalness: 0 });
    const leafMat = leafMaterial(leaf, modelH, opts);
    const fullBark = tree.branchesMesh.geometry as unknown as THREE.BufferGeometry;
    const fullLeaves = tree.leavesMesh.geometry as unknown as THREE.BufferGeometry;
    const mid = buildTree(m, [4, 3, 3, 3]);
    const midBark = mid.tree.branchesMesh.geometry as unknown as THREE.BufferGeometry;
    const farBark = midBark.clone();
    farBark.setIndex(Array.from(midBark.index!.array as ArrayLike<number>).slice(0, mid.levelEnd[1] ?? midBark.index!.count));
    const geos: [THREE.BufferGeometry, THREE.BufferGeometry][] = [
      [fullBark, fullLeaves],
      [midBark, thinLeaves(fullLeaves, 3, 1.55)],
      [farBark, thinLeaves(fullLeaves, 8, 2.4)],
    ];
    const lods: Lod[] = geos.map(([b, l], level) => {
      const meshes = [new THREE.InstancedMesh(b, barkMat, n), new THREE.InstancedMesh(l, leafMat, n)];
      for (const mesh of meshes) {
        mesh.castShadow = level < 2;
        mesh.receiveShadow = true;
        mesh.count = 0;
        mesh.frustumCulled = false;
        group.add(mesh);
      }
      // the far bark draws only a prefix of its index buffer, so count drawn triangles' vertices
      const bv = level === 2 ? Math.round(b.attributes.position.count * (b.index!.count / midBark.index!.count)) : b.attributes.position.count;
      return { meshes, verts: bv + l.attributes.position.count };
    });
    fullVerts += lods[0].verts * n;
    const mats: THREE.Matrix4[] = [];
    const pos: THREE.Vector3[] = [];
    const qq = new THREE.Quaternion();
    for (const s of per[i]) {
      const h = m.height[0] + r() * (m.height[1] - m.height[0]);
      const k = h / modelH;
      qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      const p = new THREE.Vector3(s.x, opts.heightAt(s.x, s.z) - 0.15, s.z);
      mats.push(new THREE.Matrix4().compose(p, qq, new THREE.Vector3(k, k * (0.92 + r() * 0.16), k)));
      pos.push(p);
    }
    models.push({ mats, pos, lods });
  });

  const last = new THREE.Vector3(1e9, 0, 0);
  let verts = 0;
  function update(cam: THREE.Vector3) {
    if (last.distanceToSquared(cam) < 9) return;
    last.copy(cam);
    verts = 0;
    for (const md of models) {
      const counts = [0, 0, 0];
      md.pos.forEach((p, i) => {
        const d = Math.hypot(p.x - cam.x, p.z - cam.z);
        const level = d < BANDS[0] ? 0 : d < BANDS[1] ? 1 : 2;
        for (const mesh of md.lods[level].meshes) mesh.setMatrixAt(counts[level], md.mats[i]);
        counts[level]++;
      });
      md.lods.forEach((lod, level) => {
        verts += lod.verts * counts[level];
        for (const mesh of lod.meshes) {
          mesh.count = counts[level];
          mesh.instanceMatrix.needsUpdate = true;
        }
      });
    }
  }
  return {
    group,
    update,
    fullVerts,
    get verts() {
      return verts;
    },
  };
}

function leafMaterial(src: THREE.MeshPhongMaterial, modelH: number, o: { windDir: ReturnType<typeof mkV2>; sunDir: ReturnType<typeof mkV3>; sunColor: ReturnType<typeof mkC3>; leaves?: { map: THREE.Texture; lo: THREE.Color; hi: THREE.Color } }) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.75 });
  m.alphaTest = src.alphaTest || 0.5;
  const tex = texture(o.leaves?.map ?? src.map!, uv());
  const tint = o.leaves ? new THREE.Color(1, 1, 1) : src.color;
  // deeper, less yellow leaves than the library default, varied across the forest
  const vary = mx_noise_float(vec3(positionWorld.xz.mul(0.02), 4.0)).mul(0.5).add(0.5);
  const col = tex.rgb.mul(vec3(tint.r, tint.g, tint.b)).mul((o.leaves ? mix(vec3(o.leaves.lo.r, o.leaves.lo.g, o.leaves.lo.b), vec3(o.leaves.hi.r, o.leaves.hi.g, o.leaves.hi.b), vary) : mix(vec3(0.62, 0.72, 0.5), vec3(0.85, 0.9, 0.62), vary)));
  m.colorNode = vec4(col, tex.a);
  // sway: the crown rocks slowly, each leaf flutters; both grow toward the top of the tree
  const h = positionGeometry.y.div(modelH).clamp(0, 1);
  const wp = positionLocal;
  const rock = sin(time.mul(0.9).add(wp.x.mul(0.05)).add(wp.z.mul(0.04))).mul(0.18);
  const flutter = mx_noise_float(vec3(wp.xz.mul(0.6), time.mul(1.7))).mul(0.06);
  const amt = rock.add(flutter).mul(h.mul(h));
  m.positionNode = wp.add(vec3(o.windDir.x.mul(amt), flutter.mul(0.5).mul(h), o.windDir.y.mul(amt)));
  // sunlight through the leaves
  const view = normalize(positionWorld.sub(cameraPosition));
  const through = pow(max(dot(view, o.sunDir), 0.0), 4.0);
  m.emissiveNode = col.mul(o.sunColor).mul(through.mul(0.8).add(float(0)));
  return m;
}
