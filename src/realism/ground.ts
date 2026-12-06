import * as THREE from 'three/webgpu';
import { cameraPosition, cameraViewMatrix, normalWorldGeometry, vec4, float, int, length, mix, mx_noise_float, positionWorld, smoothstep, texture, vec3 } from 'three/tsl';

type F = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

/** Per-pixel biome weights (0..1), applied in this order, each over the last. */
export type GroundWeights = { litter?: F; mud?: F; sand?: F; shore?: F; snow?: F; rock?: F; trail?: F };

const SETS = {
  near: 'forrest_ground_01',
  far: 'aerial_grass_rock',
  litter: 'forest_leaves_02',
  mud: 'brown_mud_leaves_01',
  sand: 'coast_sand_01',
  snow: 'snow_02',
  rock: 'rock_face_03',
  trail: 'gravel_floor_02',
  shore: 'ganges_river_pebbles',
} as const;

const cache = new Map<string, THREE.Texture>();
function tex(url: string, srgb: boolean) {
  let t = cache.get(url);
  if (!t) {
    t = new THREE.TextureLoader().load(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 16;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    cache.set(url, t);
  }
  return t;
}
const BIOMES = ['litter', 'mud', 'sand', 'shore', 'snow', 'rock', 'trail'] as const;
const LAYER = 1024;

/**
 * All the biome scans in one texture array per map type: WebGPU allows only 16 textures per shader
 * (shadow cascades and fog take several), and an array is one binding however many layers it holds.
 * Filled as the images load; mipmapped.
 */
const arrays = new Map<string, THREE.DataArrayTexture>();
function biomeArray(base: string, map: 'diff' | 'nor') {
  const key = `${base}|${map}`;
  let t = arrays.get(key);
  if (t) return t;
  const data = new Uint8Array(LAYER * LAYER * 4 * BIOMES.length);
  // flat normal / mid grey until loaded
  for (let i = 0; i < data.length; i += 4) (data[i] = 128), (data[i + 1] = 128), (data[i + 2] = map === 'nor' ? 255 : 128), (data[i + 3] = 255);
  const arr = new THREE.DataArrayTexture(data, LAYER, LAYER, BIOMES.length);
  arr.wrapS = arr.wrapT = THREE.RepeatWrapping;
  arr.magFilter = THREE.LinearFilter;
  arr.minFilter = THREE.LinearMipmapLinearFilter;
  arr.generateMipmaps = true;
  arr.anisotropy = 16;
  if (map === 'diff') arr.colorSpace = THREE.SRGBColorSpace;
  arr.needsUpdate = true;
  const cv = document.createElement('canvas');
  cv.width = cv.height = LAYER;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  // one upload (and one mip build) once every layer is in, not a full re-upload per layer
  let left = BIOMES.length;
  const done = () => {
    if (--left === 0) arr.needsUpdate = true;
  };
  BIOMES.forEach((b, i) => {
    const img = new Image();
    img.onload = () => {
      g.drawImage(img, 0, 0, LAYER, LAYER);
      data.set(g.getImageData(0, 0, LAYER, LAYER).data, i * LAYER * LAYER * 4);
      done();
    };
    img.onerror = done;
    img.src = `${base}/${SETS[b]}/${map}.jpg`;
  });
  arrays.set(key, arr);
  return arr;
}

function set(base: string, id: string) {
  return { d: tex(`${base}/${id}/diff.jpg`, true), n: tex(`${base}/${id}/nor.jpg`, false), a: tex(`${base}/${id}/arm.jpg`, false) };
}

/**
 * The realism ground as a material for any terrain mesh in world space (no UVs needed; it projects
 * on world xz). Near the camera: dark shaded soil under the grass, from a forest-floor scan; from
 * ~60-90 m out: an aerial meadow scan at two scales so no tile repeats across hills. Optional biome
 * weights blend in mud, sand, snow, rock and trail scans (Poly Haven, CC0; fetched by
 * tools/fetch_realism.mjs). `tint` may recolour the base before the biomes (e.g. flower-field washes).
 */
export function realismGround(o: { base?: string; weights?: GroundWeights; tint?: (ground: V3, far: F) => V3; dent?: { depth: F; slope: THREE.Node<'vec2'> } } = {}) {
  const base = o.base ?? '/realism';
  const wp = positionWorld.xz;
  const uvNear = wp.mul(0.33);
  const uvFar = wp.mul(0.045);
  const near = set(base, SETS.near);
  const farD = tex(`${base}/${SETS.far}/diff.jpg`, true);
  const k = smoothstep(60.0, 90.0, length(wp.sub(cameraPosition.xz))) as unknown as F;
  const macro = mx_noise_float(vec3(wp.mul(0.03), 0.0)).mul(0.5).add(0.5);
  const dNear = texture(near.d, uvNear).rgb.mul(vec3(0.32, 0.34, 0.2));
  const dFar = mix(texture(farD, uvFar).rgb.add(texture(farD, wp.mul(0.0113).add(0.37)).rgb).mul(0.5), vec3(0.2, 0.2, 0.09), 0.45).mul(vec3(0.85, 0.95, 0.75));
  let color = mix(dNear, dFar, k).mul(mix(0.78, 1.1, macro)) as unknown as V3;
  if (o.tint) color = o.tint(color, k);
  let rough = mix(texture(near.a, uvNear).g, float(0.95), k) as unknown as F;
  let nrm = mix(texture(near.n, uvNear).rgb, vec3(0.5, 0.5, 1), k) as unknown as V3;

  // biomes: each scan at its own scale, broken up by a second, coarser sample so it does not tile
  const layers: Record<(typeof BIOMES)[number], { scale: number; mul: [number, number, number]; rough: number }> = {
    // fallen leaves and loam under the trees
    litter: { scale: 0.28, mul: [0.62, 0.55, 0.48], rough: 0.9 },
    mud: { scale: 0.3, mul: [0.7, 0.7, 0.65], rough: 0.7 },
    sand: { scale: 0.25, mul: [1, 0.97, 0.9], rough: 0.9 },
    shore: { scale: 0.35, mul: [0.75, 0.75, 0.72], rough: 0.55 },
    snow: { scale: 0.2, mul: [1, 1, 1], rough: 0.6 },
    rock: { scale: 0.15, mul: [0.8, 0.8, 0.78], rough: 0.85 },
    trail: { scale: 0.4, mul: [0.55, 0.52, 0.47], rough: 0.95 },
  };
  if (o.weights && Object.values(o.weights).some(Boolean)) {
    const diff = biomeArray(base, 'diff');
    const nor = biomeArray(base, 'nor');
    BIOMES.forEach((name, i) => {
      const w = o.weights![name];
      if (!w) return;
      const L = layers[name];
      const uv = wp.mul(L.scale);
      const d = texture(diff, uv).depth(int(i)).rgb.mul(texture(diff, wp.mul(L.scale * 0.21).add(0.5)).depth(int(i)).rgb.mul(0.6).add(0.7)).mul(vec3(...L.mul));
      color = mix(color, d, w) as unknown as V3;
      rough = mix(rough, float(L.rough), w) as unknown as F;
      nrm = mix(nrm, texture(nor, uv).depth(int(i)).rgb, w) as unknown as V3;
    });
  }

  // trodden snow: prints pressed in, their walls shaded, the packed floor duller and darker
  let dentSlope: THREE.Node<'vec2'> | null = null;
  if (o.dent) {
    const d = o.dent.depth;
    color = mix(color, color.mul(vec3(0.6, 0.66, 0.78)), d) as unknown as V3;
    rough = mix(rough, float(0.85), d) as unknown as F;
    dentSlope = o.dent.slope;
  }

  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  mat.colorNode = color;
  mat.roughnessNode = rough;
  // tangent-space map projected on world xz: tangent +x, bitangent +z, so no UVs or tangents needed
  const t = nrm.mul(2).sub(1);
  let nW = vec3(0, 0, 0).add(vec3(1, 0, 0).mul(t.x.mul(0.8))).add(vec3(0, 0, 1).mul(t.y.mul(0.8))).add(normalWorldGeometry.mul(t.z)).normalize();
  if (dentSlope) nW = nW.add(vec3(dentSlope.x, 0, dentSlope.y)).normalize();
  mat.normalNode = cameraViewMatrix.mul(vec4(nW, 0)).xyz.normalize();
  return mat;
}
