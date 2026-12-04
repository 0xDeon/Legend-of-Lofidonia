import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, cameraViewMatrix, cross, dFdx, dFdy, dot, float, int, length, max, mix, normalWorldGeometry, normalize, positionWorld,
  pow, select, smoothstep, step, texture, uniform, uniformArray, vec2, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { LAYERS } from './worldgen';
import { BLOSSOM } from './blossomField';
import { blossomAt, blossomTint, climateA, climateB, gNoise, groundWeights, terrainLight, trailDist, type F, type V3 } from './nodes';

const N = LAYERS.length;
const LAYER_SIZE = 1024;

/**
 * Per-layer look, in LAYERS order: colour grade in lush and in sun-baked country, saturation in
 * each, how far its bumps poke through neighbours in height blending, and roughness.
 * The grass photo is a dry brown-green: lush meadows pull it toward a deep natural green, dry
 * country toward golden straw; dune sand is graded to warm desert gold, ice to cold blue-white.
 */
const LOOK: { lush: [number, number, number]; dry: [number, number, number]; sat: [number, number]; relief: number; rough: number }[] = [
  { lush: [0.8, 1.06, 0.66], dry: [1.2, 1.03, 0.72], sat: [0.75, 0.55], relief: 0.2, rough: 0.95 }, // grass
  { lush: [0.82, 0.8, 0.72], dry: [1.18, 1.04, 0.88], sat: [0.9, 0.6], relief: 0.55, rough: 0.95 }, // dirt
  { lush: [0.95, 0.95, 0.98], dry: [1.06, 1.0, 0.94], sat: [1.0, 0.45], relief: 0.8, rough: 0.9 }, // rock
  { lush: [1.05, 1.07, 1.12], dry: [1.05, 1.07, 1.12], sat: [1.0, 1.0], relief: 0.3, rough: 0.8 }, // snow
  { lush: [1.15, 1.08, 0.95], dry: [1.2, 1.1, 0.92], sat: [0.85, 0.7], relief: 0.5, rough: 0.9 }, // beach
  { lush: [1.38, 1.13, 0.78], dry: [1.42, 1.15, 0.76], sat: [1.0, 1.0], relief: 0.35, rough: 0.92 }, // dune
  { lush: [1.0, 0.92, 0.85], dry: [1.05, 0.93, 0.82], sat: [1.0, 1.0], relief: 0.75, rough: 0.9 }, // sandstone
  { lush: [1.15, 1.02, 0.86], dry: [1.2, 1.04, 0.84], sat: [0.9, 0.9], relief: 0.4, rough: 0.95 }, // cracked earth
  { lush: [0.72, 0.7, 0.6], dry: [0.8, 0.75, 0.62], sat: [0.85, 0.8], relief: 0.3, rough: 0.5 }, // mud
  { lush: [0.85, 1.0, 0.7], dry: [1.0, 1.0, 0.75], sat: [0.9, 0.7], relief: 0.4, rough: 0.95 }, // moss
  { lush: [0.95, 1.08, 1.15], dry: [0.95, 1.08, 1.15], sat: [0.7, 0.7], relief: 0.15, rough: 0.12 }, // ice
  { lush: [0.95, 0.95, 0.98], dry: [1.02, 0.99, 0.94], sat: [0.8, 0.6], relief: 0.7, rough: 0.9 }, // scree
];
/** A placeholder layer stack until the real strip has loaded. */
function placeholder(rgb: [number, number, number]) {
  const data = new Uint8Array(4 * N);
  for (let i = 0; i < N; i++) data.set([...rgb, 255], i * 4);
  const t = new THREE.DataArrayTexture(data, 1, 1, N);
  t.needsUpdate = true;
  return t;
}

/** Load a vertical strip of LAYER_SIZE squares into a mipmapped texture array. */
function loadArray(url: string, srgb: boolean, into: { value: THREE.Texture }[]) {
  new THREE.ImageLoader().load(url, (img) => {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    const data = new Uint8Array(g.getImageData(0, 0, img.width, img.height).data.buffer);
    const t = new THREE.DataArrayTexture(data, LAYER_SIZE, LAYER_SIZE, img.height / LAYER_SIZE);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    for (const n of into) n.value = t;
  });
}

type I = Node<'int'>;
const arr = <T>(values: unknown[], type: string) => {
  const a = uniformArray(values as number[], type);
  return (i: I) => a.element(i) as unknown as T;
};
const LOOK_NODES = {
  lush: arr<V3>(LOOK.map((l) => new THREE.Vector3(...l.lush)), 'vec3'),
  dry: arr<V3>(LOOK.map((l) => new THREE.Vector3(...l.dry)), 'vec3'),
  sat: arr<Node<'vec2'>>(LOOK.map((l) => new THREE.Vector2(...l.sat)), 'vec2'),
  relief: arr<F>(LOOK.map((l) => l.relief), 'float'),
  rough: arr<F>(LOOK.map((l) => l.rough), 'float'),
};

/**
 * PBR terrain over the whole world. Ground layer weights come from the baked ground maps, sampled per
 * pixel, so borders between regions are as sharp or soft as the bake. Every layer is a 1024 px slice
 * of a texture array (colour and normal), sampled twice (the second rotated and rescaled, mixed by
 * noise) so tiling never lines up; steep ground adds a side projection so cliffs don't smear; layers
 * meet along their own relief (pebbles poke through grass instead of a soft smear) and a large-scale
 * pass varies tone across a field.
 */
export function createTerrainMaterial(wet: { value: number }, light: THREE.Texture): THREE.MeshStandardNodeMaterial {
  // sky light kept low so the sun, terrain shadows and occlusion carve out the land's shape
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, envMapIntensity: 0.5 });
  const diffNodes: { value: THREE.Texture }[] = [];
  const norNodes: { value: THREE.Texture }[] = [];
  const diffPh = placeholder([110, 100, 80]);
  const norPh = placeholder([128, 128, 255]);
  const uWet = uniform(0).onFrameUpdate(() => wet.value);

  const p = positionWorld.xz;
  const uv1 = p.mul(0.24);
  const uv2 = vec2(p.x.mul(0.799).add(p.y.mul(0.602)), p.x.mul(-0.602).add(p.y.mul(0.799))).mul(0.185).add(vec2(0.37, 0.71));
  const mixK = smoothstep(0.3, 0.7, gNoise(p.mul(0.06)));
  // gradients taken once up front: sampling inside per-pixel branches would pick garbage mip levels
  const g1x = dFdx(uv1);
  const g1y = dFdy(uv1);
  const g2x = dFdx(uv2);
  const g2y = dFdy(uv2);
  const wp = positionWorld.mul(0.09);
  const nGeo = normalize(normalWorldGeometry);
  const bw = pow(abs(nGeo), vec3(3));
  const triRaw = bw.div(bw.x.add(bw.y).add(bw.z));
  const tri = select(triRaw.y.greaterThan(0.97), vec3(0, 1, 0), triRaw).toVar();
  // one side projection, along whichever horizontal axis the slope faces most
  const facesX = tri.x.greaterThan(tri.z);
  const sideUv = select(facesX, wp.zy, wp.xy);
  const sgx = select(facesX, dFdx(wp.zy), dFdx(wp.xy));
  const sgy = select(facesX, dFdy(wp.zy), dFdy(wp.xy));

  // top-down with anti-tiling, plus the side projection on steep ground
  function sample(kind: 'diff' | 'nor', layer: I) {
    const list = kind === 'diff' ? diffNodes : norNodes;
    const ph = kind === 'diff' ? diffPh : norPh;
    const a = texture(ph, uv1).depth(layer).grad(g1x, g1y);
    const b = texture(ph, uv2).depth(layer).grad(g2x, g2y);
    const s = texture(ph, sideUv).depth(layer).grad(sgx, sgy);
    list.push(a, b, s);
    const top = mix(a, b, mixK);
    return select(tri.y.greaterThan(0.999), top, top.mul(tri.y).add(s.mul(tri.y.oneMinus())));
  }

  const g = groundWeights(p);
  const w: F[] = [];
  for (const t of g) w.push(t.x, t.y, t.z, t.w);
  const cA = climateA(p).toVar();
  const cB = climateB(p);
  const dryK = cB.z.toVar();

  // Only the three strongest layers are sampled: three passes of "strongest layer not taken yet"
  const picks: I[] = [];
  const bests: F[] = [];
  for (let k = 0; k < 3; k++) {
    let best: F = float(-1);
    let pick: I = int(0);
    for (let i = 0; i < w.length; i++) {
      let ok = w[i].greaterThan(best);
      for (const prev of picks) ok = ok.and(prev.notEqual(i));
      best = select(ok, w[i], best).toVar();
      pick = select(ok, int(i), pick).toVar();
    }
    picks.push(pick);
    bests.push(max(best, 0));
  }
  const cols: V3[] = [];
  const hgts: F[] = [];
  let top: F = float(-1);
  for (let k = 0; k < 3; k++) {
    const valid = bests[k].greaterThan(0.004);
    const c = sample('diff', picks[k]).rgb.toVar();
    const h = select(valid, dot(c, vec3(0.3, 0.59, 0.11)).mul(LOOK_NODES.relief(picks[k])).mul(1.8), float(0)).toVar();
    cols.push(c);
    hgts.push(h);
    top = select(valid, max(top, bests[k].add(h)), top).toVar();
  }
  const wts = bests.map((b, k) => select(b.greaterThan(0.004), max(b.add(hgts[k]).sub(top).add(0.18), 0), float(0)).toVar());
  const total = max(wts[0].add(wts[1]).add(wts[2]), 1e-4);
  let splat: V3 = vec3(0);
  let rough: F = float(0);
  for (let k = 0; k < 3; k++) {
    const wt = wts[k].div(total).toVar();
    wts[k] = wt;
    const i = picks[k];
    const c = cols[k];
    const l = dot(c, vec3(0.3, 0.59, 0.11));
    const sat = LOOK_NODES.sat(i);
    const graded = mix(vec3(l), c, mix(sat.x, sat.y, dryK)).mul(mix(LOOK_NODES.lush(i), LOOK_NODES.dry(i), dryK));
    splat = splat.add(graded.mul(wt));
    rough = rough.add(LOOK_NODES.rough(i).mul(wt));
  }
  // trails: a worn bed of packed earth (clay in the desert, scree in the snow) with a ragged edge
  const tDist = trailDist(p).toVar();
  const worn = smoothstep(0.95, 1.75, tDist.add(gNoise(p.mul(0.8)).sub(0.5).mul(0.7))).oneMinus().toVar();
  const bed = select(cA.w.greaterThan(0.5), int(7), select(cA.x.greaterThan(0.5), int(11), int(1))).toVar();
  // the trodden middle is darker and smoother than the loose edges
  const bedCol = sample('diff', bed).rgb.mul(mix(LOOK_NODES.lush(bed), LOOK_NODES.dry(bed), dryK)).mul(mix(0.86, 1.04, smoothstep(0, 1.2, tDist)));
  splat = mix(splat, bedCol, worn);
  rough = mix(rough, LOOK_NODES.rough(bed), worn);
  // ice is pale and glassy
  splat = mix(splat, splat.mul(0.75).add(vec3(0.2, 0.24, 0.27)), w[10].mul(0.5));
  // field-scale tone: sunlit and shaded swathes, darker hollows of soil
  const macro = gNoise(p.mul(0.018)).mul(0.6).add(gNoise(p.mul(0.07)).mul(0.4));
  splat = splat.mul(mix(0.82, 1.12, macro));
  splat = mix(splat, splat.mul(vec3(1.06, 0.98, 0.86)), dryK.mul(smoothstep(0.55, 0.85, gNoise(p.mul(0.035).add(7)))));
  // the Blossom Fields far off, where grass and flowers end: speckled flower heads among green
  const zoneG = smoothstep(BLOSSOM.r, BLOSSOM.r * 0.7, length(p.sub(vec2(BLOSSOM.x, BLOSSOM.z))));
  const bloomG = blossomAt(p);
  const farG = smoothstep(18, 34, length(p.sub(cameraPosition.xz)));
  const meadowG = vec3(0.12, 0.2, 0.055).mul(mix(0.85, 1.15, gNoise(p.mul(0.2))));
  splat = mix(splat, meadowG, zoneG.mul(farG).mul(0.8));
  const headsG = step(bloomG.w.mul(0.75).oneMinus(), gNoise(p.mul(2.7).add(5)).mul(0.6).add(gNoise(p.mul(8)).mul(0.4)));
  splat = mix(splat, blossomTint(bloomG.xyz).mul(mix(0.55, 0.75, gNoise(p.mul(0.9)))), headsG.mul(farG).mul(0.9).mul(step(1e-4, zoneG)));
  // ice is glassy; mud in the swamp is dark and always wet
  const wetness = max(cA.y.mul(uWet).mul(cA.x.oneMinus()), w[8].mul(0.7)).toVar();

  mat.colorNode = vec4(splat.mul(mix(1, 0.62, wetness)), 1);
  // dry ground is matte (glossy texels would mirror the dark lower sky at grazing angles); ice and wet ground shine
  mat.roughnessNode = mix(rough, 0.2, wetness);

  // tangent frame aligned to world X/Z (UV derivatives are too small over a whole world for float precision)
  let nor: V3 = vec3(0);
  for (let k = 0; k < 3; k++) nor = nor.add(sample('nor', picks[k]).xyz.mul(wts[k]));
  nor = mix(nor, sample('nor', bed).xyz, worn);
  const mapN = nor.mul(2).sub(1).mul(vec3(1.25, 1.25, 1));
  const tanW = normalize(vec3(1, 0, 0).sub(nGeo.mul(nGeo.x)));
  const bitW = cross(tanW, nGeo);
  const nW = normalize(tanW.mul(mapN.x).add(bitW.mul(mapN.y)).add(nGeo.mul(mapN.z)));
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(nW, 0)).xyz);

  // ridges cast shadows across the land; hollows see less sky
  const tl = terrainLight(light, p);
  mat.aoNode = mix(0.35, 1, tl.y);
  const sh = tl.x;
  mat.receivedShadowNode = ((s: F) => s.mul(sh)) as unknown as typeof mat.receivedShadowNode;

  loadArray('/world/tex/terrain_diff.jpg', true, diffNodes);
  loadArray('/world/tex/terrain_nor.jpg', false, norNodes);
  return mat;
}
