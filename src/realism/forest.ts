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

/** The handful of tree models the whole forest is built from (EZ-Tree presets, different seeds). */
const MODELS: { preset: string; seed: number; height: [number, number] }[] = [
  { preset: 'Oak Large', seed: 23399, height: [19, 25] },
  { preset: 'Oak Large', seed: 7811, height: [18, 24] },
  { preset: 'Ash Large', seed: 29919, height: [20, 26] },
  { preset: 'Ash Large', seed: 1207, height: [19, 25] },
  { preset: 'Oak Medium', seed: 35729, height: [11, 15] },
  { preset: 'Pine Large', seed: 44166, height: [22, 28] },
];

type Spot = { x: number; z: number };

/**
 * A forest from six EZ-Tree models instanced hundreds of times, as in the forest scene the user
 * pointed at. EZ-Tree builds the geometry and supplies its CC0 bark and leaf textures; the materials
 * are our own node materials, because EZ-Tree's wind is an onBeforeCompile hook that WebGPU ignores.
 * Leaves sway (more at the tips of the crown), are lit through from behind, and everything casts
 * shadows so the canopy throws dappled light on the grass.
 */
export function createForest(opts: {
  heightAt: (x: number, z: number) => number;
  spots: Spot[];
  windDir: ReturnType<typeof mkV2>;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
}) {
  const group = new THREE.Group();
  const r = rng(404);
  const per: Spot[][] = MODELS.map(() => []);
  for (const s of opts.spots) per[Math.floor(r() * MODELS.length)].push(s);
  let verts = 0;
  MODELS.forEach((m, i) => {
    if (!per[i].length) return;
    const tree = new Tree();
    tree.loadPreset(m.preset);
    tree.options.seed = m.seed;
    tree.generate();
    tree.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(tree);
    const modelH = box.max.y - box.min.y;
    const bark = tree.branchesMesh.material as THREE.MeshPhongMaterial;
    const leaf = tree.leavesMesh.material as THREE.MeshPhongMaterial;
    const barkMat = new THREE.MeshStandardNodeMaterial({ map: bark.map, normalMap: bark.normalMap, roughnessMap: (bark as unknown as { roughnessMap: THREE.Texture | null }).roughnessMap, color: bark.color, metalness: 0 });
    const leafMat = leafMaterial(leaf, modelH, opts);
    const meshes = [
      new THREE.InstancedMesh(tree.branchesMesh.geometry as unknown as THREE.BufferGeometry, barkMat, per[i].length),
      new THREE.InstancedMesh(tree.leavesMesh.geometry as unknown as THREE.BufferGeometry, leafMat, per[i].length),
    ];
    verts += (tree.branchesMesh.geometry.attributes.position.count + tree.leavesMesh.geometry.attributes.position.count) * per[i].length;
    const m4 = new THREE.Matrix4();
    const qq = new THREE.Quaternion();
    per[i].forEach((s, n) => {
      const h = m.height[0] + r() * (m.height[1] - m.height[0]);
      const k = h / modelH;
      qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      m4.compose(new THREE.Vector3(s.x, opts.heightAt(s.x, s.z) - 0.15, s.z), qq, new THREE.Vector3(k, k * (0.92 + r() * 0.16), k));
      for (const mesh of meshes) mesh.setMatrixAt(n, m4);
    });
    for (const mesh of meshes) {
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
  });
  return { group, verts };
}

function leafMaterial(src: THREE.MeshPhongMaterial, modelH: number, o: { windDir: ReturnType<typeof mkV2>; sunDir: ReturnType<typeof mkV3>; sunColor: ReturnType<typeof mkC3> }) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.75 });
  m.alphaTest = src.alphaTest || 0.5;
  const tex = texture(src.map!, uv());
  const tint = src.color;
  // deeper, less yellow leaves than the library default, varied across the forest
  const vary = mx_noise_float(vec3(positionWorld.xz.mul(0.02), 4.0)).mul(0.5).add(0.5);
  const col = tex.rgb.mul(vec3(tint.r, tint.g, tint.b)).mul(mix(vec3(0.62, 0.72, 0.5), vec3(0.85, 0.9, 0.62), vary));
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
