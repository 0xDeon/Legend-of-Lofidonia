import * as THREE from 'three';
import { BLOSSOM_GLSL, BLOSSOM_GROUND_GLSL, GNOISE_GLSL } from './blossomField';
import { LAYERS } from './worldgen';
import { TERRAIN_LIGHT_GLSL } from './terrainLight';
import { WORLD_HALF } from './terrain';
import { WORLD_GLSL, worldUniforms } from './worldTextures';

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
/** Per-layer look as uniforms: indexing uniform arrays is cheap, indexing const arrays is not (Direct3D). */
const LOOK_UNIFORMS = {
  uLush: { value: LOOK.map((l) => new THREE.Vector3(...l.lush)) },
  uDry: { value: LOOK.map((l) => new THREE.Vector3(...l.dry)) },
  uSat: { value: LOOK.map((l) => new THREE.Vector2(...l.sat)) },
  uRelief: { value: LOOK.map((l) => l.relief) },
  uRough: { value: LOOK.map((l) => l.rough) },
};
const LOOK_GLSL = `
uniform vec3 uLush[${N}];
uniform vec3 uDry[${N}];
uniform vec2 uSat[${N}];
uniform float uRelief[${N}];
uniform float uRough[${N}];`;

const NOISE_GLSL = `
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1.0, 0.0)), f.x), mix(tHash(i + vec2(0.0, 1.0)), tHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/** A placeholder layer stack until the real strip has loaded. */
function placeholder(rgb: [number, number, number]) {
  const data = new Uint8Array(4 * N);
  for (let i = 0; i < N; i++) data.set([...rgb, 255], i * 4);
  const t = new THREE.DataArrayTexture(data, 1, 1, N);
  t.needsUpdate = true;
  return t;
}

/** Load a vertical strip of LAYER_SIZE squares into a mipmapped texture array. */
function loadArray(url: string, srgb: boolean, into: { value: THREE.Texture }) {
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
    into.value = t;
  });
}

/**
 * PBR terrain over the whole world. Ground layer weights come from the baked ground maps, sampled per
 * pixel, so borders between regions are as sharp or soft as the bake. Every layer is a 1024 px slice
 * of a texture array (colour and normal), sampled twice (the second rotated and rescaled, mixed by
 * noise) so tiling never lines up; steep ground adds side projections so cliffs don't smear; layers
 * meet along their own relief (pebbles poke through grass instead of a soft smear) and a large-scale
 * pass varies tone across a field.
 */
export function createTerrainMaterial(wet: { value: number }, light: THREE.Texture): THREE.MeshStandardMaterial {
  // sky light kept low so the sun, terrain shadows and occlusion carve out the land's shape
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, envMapIntensity: 0.5 });
  const diff = { value: placeholder([110, 100, 80]) as THREE.Texture };
  const nor = { value: placeholder([128, 128, 255]) as THREE.Texture };
  loadArray('/world/tex/terrain_diff.jpg', true, diff);
  loadArray('/world/tex/terrain_nor.jpg', false, nor);
  const world = worldUniforms();

  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, world, LOOK_UNIFORMS, { uWet: wet, uTerrainLight: { value: light }, uDiff: diff, uNor: nor });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNrm;`)
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWorldNrm = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray uDiff, uNor;
uniform sampler2D uGround0, uGround1, uGround2;
uniform float uWet;
varying vec3 vWorldPos;
varying vec3 vWorldNrm;
${WORLD_GLSL}
${TERRAIN_LIGHT_GLSL(WORLD_HALF)}
${NOISE_GLSL}
${LOOK_GLSL}
${GNOISE_GLSL}
${BLOSSOM_GLSL}
vec2 tUv1;
vec2 tUv2;
vec4 tG1;
vec4 tG2;
vec4 tGzy;
vec4 tGxy;
float tMixK;
vec3 tTri;
float tW[${N}];
int tId[3];
float tWt[3];
float tWorn;
int tBed;
float wetness;
// top-down with anti-tiling; steep ground adds side projections so cliffs don't smear. Gradients are
// taken once up front: sampling inside per-pixel branches would otherwise pick garbage mip levels.
vec4 tSample(sampler2DArray s, float layer) {
  vec4 top = mix(textureGrad(s, vec3(tUv1, layer), tG1.xy, tG1.zw), textureGrad(s, vec3(tUv2, layer), tG2.xy, tG2.zw), tMixK);
  if (tTri.y > 0.999) return top;
  vec3 p = vWorldPos * 0.09;
  // one side projection, along whichever horizontal axis the slope faces most
  vec4 side = tTri.x > tTri.z ? textureGrad(s, vec3(p.zy, layer), tGzy.xy, tGzy.zw) : textureGrad(s, vec3(p.xy, layer), tGxy.xy, tGxy.zw);
  return top * tTri.y + side * (1.0 - tTri.y);
}`,
      )
      .replace(
        '#include <map_fragment>',
        `vec3 splatDiff = vec3(0.0);
float splatRough = 0.0;
{
  vec2 p = vWorldPos.xz;
  tUv1 = p * 0.24;
  tUv2 = mat2(0.799, -0.602, 0.602, 0.799) * p * 0.185 + vec2(0.37, 0.71);
  tMixK = smoothstep(0.3, 0.7, tNoise(p * 0.06));
  tG1 = vec4(dFdx(tUv1), dFdy(tUv1));
  tG2 = vec4(dFdx(tUv2), dFdy(tUv2));
  vec3 wp = vWorldPos * 0.09;
  tGzy = vec4(dFdx(wp.zy), dFdy(wp.zy));
  tGxy = vec4(dFdx(wp.xy), dFdy(wp.xy));
  vec3 bw = pow(abs(normalize(vWorldNrm)), vec3(3.0));
  tTri = bw / (bw.x + bw.y + bw.z);
  if (tTri.y > 0.97) tTri = vec3(0.0, 1.0, 0.0);

  vec2 guv = worldUv(p);
  vec4 g0 = texture2D(uGround0, guv);
  vec4 g1 = texture2D(uGround1, guv);
  vec4 g2 = texture2D(uGround2, guv);
  tW[0] = g0.x; tW[1] = g0.y; tW[2] = g0.z; tW[3] = g0.w;
  tW[4] = g1.x; tW[5] = g1.y; tW[6] = g1.z; tW[7] = g1.w;
  tW[8] = g2.x; tW[9] = g2.y; tW[10] = g2.z; tW[11] = g2.w;
  vec4 cA = climateA(p);
  vec4 cB = climateB(p);
  float dry = cB.z;

  // Only the three strongest layers are sampled: shader compilers unroll loops, and sampling all
  // twelve made a program that took tens of seconds to compile on Direct3D.
  // three passes of "strongest layer not taken yet": no break and no array shuffling, which the
  // Direct3D shader compiler turns into seconds of compile time
  int pick0 = 0;
  int pick1 = 0;
  int pick2 = 0;
  float best0 = -1.0;
  float best1 = -1.0;
  float best2 = -1.0;
  for (int i = 0; i < ${N}; i++) if (tW[i] > best0) { best0 = tW[i]; pick0 = i; }
  for (int i = 0; i < ${N}; i++) if (i != pick0 && tW[i] > best1) { best1 = tW[i]; pick1 = i; }
  for (int i = 0; i < ${N}; i++) if (i != pick0 && i != pick1 && tW[i] > best2) { best2 = tW[i]; pick2 = i; }
  tId[0] = pick0; tId[1] = pick1; tId[2] = pick2;
  tWt[0] = max(best0, 0.0); tWt[1] = max(best1, 0.0); tWt[2] = max(best2, 0.0);
  vec3 col[3];
  float hgt[3];
  float top = -1.0;
  for (int k = 0; k < 3; k++) {
    col[k] = vec3(0.0);
    hgt[k] = 0.0;
    if (tWt[k] > 0.004) {
      col[k] = tSample(uDiff, float(tId[k])).rgb;
      hgt[k] = dot(col[k], vec3(0.3, 0.59, 0.11)) * uRelief[tId[k]] * 1.8;
      top = max(top, tWt[k] + hgt[k]);
    }
  }
  float total = 0.0;
  for (int k = 0; k < 3; k++) {
    tWt[k] = tWt[k] > 0.004 ? max(tWt[k] + hgt[k] - top + 0.18, 0.0) : 0.0;
    total += tWt[k];
  }
  for (int k = 0; k < 3; k++) {
    tWt[k] /= max(total, 1e-4);
    if (tWt[k] <= 0.0) continue;
    int i = tId[k];
    vec3 c = col[k];
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(vec3(l), c, mix(uSat[i].x, uSat[i].y, dry)) * mix(uLush[i], uDry[i], dry);
    splatDiff += tWt[k] * c;
    splatRough += tWt[k] * uRough[i];
  }
  // trails: a worn bed of packed earth (clay in the desert, scree in the snow) with a ragged edge
  float tDist = trailDist(p);
  tWorn = 1.0 - smoothstep(0.95, 1.75, tDist + (tNoise(p * 0.8) - 0.5) * 0.7);
  tBed = cA.w > 0.5 ? 7 : cA.x > 0.5 ? 11 : 1;
  if (tWorn > 0.0) {
    vec3 bc = tSample(uDiff, float(tBed)).rgb * mix(uLush[tBed], uDry[tBed], dry);
    // the trodden middle is darker and smoother than the loose edges
    bc *= mix(0.86, 1.04, smoothstep(0.0, 1.2, tDist));
    splatDiff = mix(splatDiff, bc, tWorn);
    splatRough = mix(splatRough, uRough[tBed], tWorn);
  }
  // ice is pale and glassy; mud in the swamp is dark and always wet
  splatDiff = mix(splatDiff, splatDiff * 0.75 + vec3(0.2, 0.24, 0.27), tW[10] * 0.5);
  // field-scale tone: sunlit and shaded swathes, darker hollows of soil
  float macro = tNoise(p * 0.018) * 0.6 + tNoise(p * 0.07) * 0.4;
  splatDiff *= mix(0.82, 1.12, macro);
  splatDiff = mix(splatDiff, splatDiff * vec3(1.06, 0.98, 0.86), dry * smoothstep(0.55, 0.85, tNoise(p * 0.035 + 7.0)));
${BLOSSOM_GROUND_GLSL}
  wetness = max(cA.y * uWet * (1.0 - cA.x), tW[8] * 0.7);
}
diffuseColor.rgb *= splatDiff;
diffuseColor.rgb *= mix(1.0, 0.62, wetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `// dry ground is matte (glossy texels would mirror the dark lower sky at grazing angles); ice and
// wet ground shine
float roughnessFactor = mix(splatRough, 0.2, wetness);`,
      )
      .replace(
        '#include <aomap_fragment>',
        `{
  // ridges cast shadows across the land; hollows see less sky
  vec2 tl = terrainLight(vWorldPos.xz);
  float sh = tl.r;
  float ao = mix(0.35, 1.0, tl.g);
  reflectedLight.directDiffuse *= sh;
  reflectedLight.directSpecular *= sh;
  reflectedLight.indirectDiffuse *= ao;
  reflectedLight.indirectSpecular *= ao;
}
#include <aomap_fragment>`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
  // Tangent frame aligned to world X/Z (three's default derives it from UV derivatives, which are too
  // small over a whole world for float precision).
  vec3 splatNor = vec3(0.0);
  for (int k = 0; k < 3; k++) if (tWt[k] > 0.0) splatNor += tWt[k] * tSample(uNor, float(tId[k])).xyz;
  if (tWorn > 0.0) splatNor = mix(splatNor, tSample(uNor, float(tBed)).xyz, tWorn);
  vec3 mapN = splatNor * 2.0 - 1.0;
  mapN.xy *= 1.25;
  vec3 nW = normalize(vWorldNrm);
  vec3 tanW = normalize(vec3(1.0, 0.0, 0.0) - nW * nW.x);
  vec3 bitW = cross(tanW, nW);
  normal = normalize((viewMatrix * vec4(normalize(tanW * mapN.x + bitW * mapN.y + nW * mapN.z), 0.0)).xyz);
}`,
      );
  };
  mat.customProgramCacheKey = () => 'terrain-world-v6';
  return mat;
}
