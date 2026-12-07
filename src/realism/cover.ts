import * as THREE from 'three/webgpu';
import { alphaToCoverage } from '../engine/quality';
import { gltfLoader } from '../engine/gltf';
import {
  attribute, cameraPosition, cos, float, fract, length, mix, mx_noise_float, normalGeometry, normalLocal, positionGeometry, positionLocal, sin, smoothstep, step, texture, time, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { translucent } from './atmosphere';

type V2 = ReturnType<typeof vec2>;

export type CoverKind = {
  id: string;
  /** plants per m² */
  perM2: number;
  /** multiplier on the scan's real size */
  size: [number, number];
  /** how far wind bends the tips */
  flex: number;
  /** skip pieces heavier than this many vertices */
  maxVerts?: number;
  /** 0 = spread evenly, 1 = only in tight patches */
  clump?: number;
};

export const DEFAULT_COVER: CoverKind[] = [
  { id: 'grass_medium_01', perM2: 0.5, size: [0.8, 1.3], flex: 0.6 },
  { id: 'grass_medium_02', perM2: 0.4, size: [0.8, 1.3], flex: 0.6 },
  { id: 'celandine_01', perM2: 0.3, size: [0.8, 1.2], flex: 0.4 },
  { id: 'dandelion_01', perM2: 0.15, size: [0.8, 1.2], flex: 0.5 },
  { id: 'fern_02', perM2: 0.05, size: [0.8, 1.5], flex: 0.3 },
];

/** Wildflower patches: South African daisies, periwinkle and sorrel, in drifts with grass between. */
export const WILDFLOWERS: CoverKind[] = [
  { id: 'flower_gazania', perM2: 0.25, size: [1.6, 2.4], flex: 0.5, maxVerts: 2600, clump: 0.45 },
  { id: 'flower_ursinia', perM2: 0.25, size: [1.8, 2.6], flex: 0.5, maxVerts: 2000, clump: 0.45 },
  { id: 'flower_empodium', perM2: 0.25, size: [1.6, 2.4], flex: 0.4, clump: 0.45 },
  { id: 'periwinkle_plant', perM2: 0.05, size: [1.3, 1.8], flex: 0.3, maxVerts: 3100, clump: 0.6 },
  { id: 'shrub_sorrel_01', perM2: 0.2, size: [3, 5], flex: 0.2, clump: 0.5 },
  { id: 'celandine_01', perM2: 0.1, size: [1.2, 1.8], flex: 0.4, maxVerts: 2000, clump: 0.6 },
  { id: 'dandelion_01', perM2: 0.08, size: [1.2, 1.8], flex: 0.5, maxVerts: 2000, clump: 0.5 },
];

/** Pebbles and small stones for shores and stream beds (pass a shore density; ~2M triangles in a 40 m box). */
export const PEBBLES: CoverKind[] = [{ id: 'namaqualand_stones_01', perM2: 0.35, size: [0.8, 2], flex: 0, maxVerts: 5000, clump: 0.2 }];

/**
 * Scanned ground cover (Poly Haven grass tufts, celandine, dandelion, ferns; CC0) in a square that
 * follows the camera, like the meadow: each instance keeps a fixed spot in a tile of world space
 * and wraps to the far side as the camera moves, so plants stay put in the world and never pop in
 * bulk. `density(xz)` (0..1 node) thins them (0 = none), e.g. to keep them to green country.
 * Heights come from a baked height map covering [-extent, extent]².
 */
export async function createGroundCover(o: {
  heightTex: THREE.Texture;
  extent: number;
  windDir: THREE.Node<'vec2'>;
  density?: (xz: V2) => THREE.Node<'float'>;
  kinds?: CoverKind[];
  /** Side of the square round the camera (m). */
  box?: number;
  base?: string;
  seed?: number;
}) {
  const base = o.base ?? '/realism';
  const BOX = o.box ?? 40;
  const group = new THREE.Group();
  let si = o.seed ?? 1;
  const rnd = () => ((si = (si * 16807) % 2147483647) - 1) / 2147483646;
  for (const kind of o.kinds ?? DEFAULT_COVER) {
    const g = await gltfLoader().loadAsync(`${base}/${kind.id}/${kind.id}.gltf`);
    g.scene.updateMatrixWorld(true);
    const meshes: THREE.Mesh[] = [];
    g.scene.traverse((x) => (x as THREE.Mesh).isMesh && (x as THREE.Mesh).geometry.attributes.position.count <= (kind.maxVerts ?? Infinity) && meshes.push(x as THREE.Mesh));
    if (!meshes.length) continue;
    const n = Math.max(1, Math.round((kind.perM2 * BOX * BOX) / meshes.length));
    // one material per kind (a pipeline each compiles slowly), sized to the tallest piece
    const hRef = Math.max(...meshes.map((x) => new THREE.Box3().setFromObject(x).getSize(new THREE.Vector3()).y));
    const mat = plantMaterial(meshes[0].material as THREE.MeshStandardMaterial, hRef, kind, BOX, o);
    for (const mesh of meshes) {
      const src = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      src.computeBoundingBox();
      const b = src.boundingBox!;
      src.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = src.index;
      for (const [k, v] of Object.entries(src.attributes)) geo.setAttribute(k, v);
      const seeds = new Float32Array(n * 4);
      for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
      geo.setAttribute('cover', new THREE.InstancedBufferAttribute(seeds, 4));
      geo.instanceCount = n;
      const pm = new THREE.Mesh(geo, mat);
      pm.frustumCulled = false;
      pm.receiveShadow = true;
      group.add(pm);
    }
  }
  return group;
}

function plantMaterial(src: THREE.MeshStandardMaterial, hRef: number, kind: CoverKind, BOX: number, o: Parameters<typeof createGroundCover>[0]) {
  const S = attribute<'vec4'>('cover', 'vec4');
  // fixed world spot in its tile, wrapped round the camera
  const tile = S.xy.mul(BOX);
  const rel = fract(tile.sub(cameraPosition.xz).div(BOX)).sub(0.5).mul(BOX);
  const xz = cameraPosition.xz.add(rel);
  const y = texture(o.heightTex, xz.add(o.extent).div(o.extent * 2)).level(float(0)).r;
  const dens = o.density ? o.density(xz as unknown as V2) : float(1);
  const fade = smoothstep(BOX * 0.5, BOX * 0.36, length(rel));
  // clumps: plants gather where a slow noise is high
  const ck = kind.clump ?? 0.3;
  const clump = smoothstep(ck * 0.4 - 0.3, ck * 0.4 + 0.05, mx_noise_float(vec3(xz.mul(0.09), float(kind.id.length * 7.3 + kind.perM2 * 50))));
  const alive = step(S.w, (dens as unknown as ReturnType<typeof float>).mul(clump));
  const size = mix(float(kind.size[0]), float(kind.size[1]), S.z).mul(alive).mul(fade);
  const yaw = S.z.mul(91.7);
  const c = cos(yaw);
  const s = sin(yaw);
  const p = positionGeometry;
  const rotated = vec3(p.x.mul(c).sub(p.z.mul(s)), p.y, p.x.mul(s).add(p.z.mul(c)));
  const nrm = vec3(normalGeometry.x.mul(c).sub(normalGeometry.z.mul(s)), normalGeometry.y, normalGeometry.x.mul(s).add(normalGeometry.z.mul(c)));

  const m = new THREE.MeshStandardNodeMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalness: 0, roughness: 1, side: THREE.DoubleSide });
  m.alphaTest = 0.45;
  m.alphaToCoverage = alphaToCoverage();
  const setupPosition = m.setupPosition.bind(m);
  m.setupPosition = (builder) => {
    positionLocal.assign(rotated.mul(size).add(vec3(xz.x, y.sub(0.03), xz.y)));
    normalLocal.assign(nrm);
    return setupPosition(builder);
  };
  // wind: a slow gust field rolling downwind, plus flutter, bending the tips most
  const h = positionGeometry.y.div(hRef).clamp(0, 1.5);
  const gust = mx_noise_float(vec3(xz.mul(0.05).sub(o.windDir.mul(time.mul(0.4))), 1.0)).mul(0.5).add(0.5);
  const flutter = sin(time.mul(4.7).add(xz.x.mul(1.3)).add(xz.y.mul(0.9))).mul(0.07);
  const amt = gust.mul(0.5).add(0.06).add(flutter).mul(h.mul(h)).mul(kind.flex).mul(size);
  m.positionNode = positionLocal.add(vec3(o.windDir.x.mul(amt), amt.mul(amt).mul(-0.35), o.windDir.y.mul(amt)));
  const t = texture(src.map!, uv());
  m.colorNode = vec4(t.rgb.mul(mix(float(1), vec3(1.18, 1.15, 1.02), gust.mul(h).mul(0.5))), t.a);
  translucent(m, h.mul(0.35).add(0.15), 3, 0.2);
  return m;
}
