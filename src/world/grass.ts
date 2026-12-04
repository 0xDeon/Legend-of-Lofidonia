import * as THREE from 'three';
import { rng } from './noise';
import { wind } from './wind';
import { BLOSSOM_GLSL, GNOISE_GLSL } from './blossomField';

/** Slots for spots where grass lies flat (small animals). */
export const CLEARINGS = 32;
const BLADES = 420_000;
const FLOWERS = 26_000;
const PATCH = 80; // metres of grass carried around the player
const FLOWER_PATCH = 56;
const TEX = 1024; // bake resolution for height and grass maps

export const SHARED_GLSL = `
uniform vec2 uCenter;
uniform float uWorld, uTex, uWindTime, uWindStrength;
uniform vec2 uWindDir;
uniform vec3 uSunDir;
uniform sampler2D uHeight, uGrass, uTerrainLight;
uniform vec3 uClear[${CLEARINGS}];
float cleared(vec2 p) {
  float k = 1.0;
  for (int i = 0; i < ${CLEARINGS}; i++) {
    if (uClear[i].z <= 0.0) continue;
    k = min(k, smoothstep(uClear[i].z * 0.45, uClear[i].z, length(p - uClear[i].xy)));
  }
  return k;
}
vec2 landLight(vec2 p) { return texture2D(uTerrainLight, (p + uWorld) / (2.0 * uWorld)).rg; }
${GNOISE_GLSL}
float heightAt(vec2 p) {
  vec2 t = (p + uWorld) / (2.0 * uWorld) * uTex - 0.5;
  vec2 f = fract(t);
  ivec2 i = ivec2(floor(t));
  ivec2 hi = ivec2(int(uTex) - 1);
  float a = texelFetch(uHeight, clamp(i, ivec2(0), hi), 0).r;
  float b = texelFetch(uHeight, clamp(i + ivec2(1, 0), ivec2(0), hi), 0).r;
  float c = texelFetch(uHeight, clamp(i + ivec2(0, 1), ivec2(0), hi), 0).r;
  float d = texelFetch(uHeight, clamp(i + ivec2(1, 1), ivec2(0), hi), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
vec2 windBend(vec2 root, float seed) {
  float gust = sin(dot(root, uWindDir) * 0.11 - uWindTime * 1.7) * 0.5 + 0.5;
  float flutter = sin(root.x * 0.9 + uWindTime * 3.3 + seed * 6.0) * 0.5 + 0.5;
  return uWindDir * (gust * 0.28 + flutter * 0.12) * uWindStrength;
}`;

/** Backlit blades and petals glow where the sun shines through them. */
export const TRANSLUCENT_GLSL = `
vec3 toEye = normalize(vViewPos);
float through = pow(max(dot(toEye, normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz)), 0.0), 4.0);
totalEmissiveRadiance += diffuseColor.rgb * (0.05 + through * vLit * 1.1) * uSunLight;
vec3 sunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
float glint = pow(max(dot(normalize(normal), normalize(sunV - toEye)), 0.0), 24.0);
totalEmissiveRadiance += vec3(0.9, 0.95, 0.8) * glint * vLit * 0.18 * uSunLight;`;

/**
 * Infinite meadow (after Bruno Simon's devlog 2): one merged geometry of blades whose centres live in
 * a patch that travels with the player and wraps around, so the same blades are reused forever.
 * Height, density and dryness come from textures baked once from the terrain. Blades are rounded
 * (normals curve across the width), dark at the root, lit through when backlit, and graded from deep
 * green in lush meadows to straw in dry country. A second field scatters wildflowers in clumps.
 */
export function createGrass(
  worldHalf: number,
  heightAt: (x: number, z: number) => number,
  grassAt: (x: number, z: number) => { density: number; dry: number },
  terrainLight: THREE.Texture,
  /** Small animals: x, z, radius (r <= 0 unused). Grass lies flat around them so they can be seen. */
  clearings: THREE.Vector3[] = [],
  /** Wider curved blades, rolling gusts, tall fields, grass pushed aside underfoot. */
  meadow = false,
) {
  // bake maps
  const hData = new Float32Array(TEX * TEX);
  const gData = new Uint8Array(TEX * TEX * 4);
  for (let j = 0; j < TEX; j++)
    for (let i = 0; i < TEX; i++) {
      const x = -worldHalf + ((i + 0.5) / TEX) * worldHalf * 2;
      const z = -worldHalf + ((j + 0.5) / TEX) * worldHalf * 2;
      const k = j * TEX + i;
      hData[k] = heightAt(x, z);
      const g = grassAt(x, z);
      gData.set([Math.min(1, g.dry) * 255, 0, 0, Math.min(1, g.density) * 255], k * 4);
    }
  const hTex = new THREE.DataTexture(hData, TEX, TEX, THREE.RedFormat, THREE.FloatType);
  hTex.magFilter = hTex.minFilter = THREE.NearestFilter;
  hTex.needsUpdate = true;
  const gTex = new THREE.DataTexture(gData, TEX, TEX, THREE.RGBAFormat);
  gTex.magFilter = gTex.minFilter = THREE.LinearFilter;
  gTex.needsUpdate = true;

  const sunLight = { value: new THREE.Color(1, 1, 1) };
  const shared = {
    uCenter: { value: new THREE.Vector2() },
    uWorld: { value: worldHalf },
    uHeight: { value: hTex },
    uGrass: { value: gTex },
    uTex: { value: TEX },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunLight: sunLight,
    uTerrainLight: { value: terrainLight },
    uWindy: { value: 0.3 },
    uClear: { value: Array.from({ length: CLEARINGS }, (_, i) => clearings[i] ?? new THREE.Vector3(0, 0, -1)) },
  };

  const blades = meadow ? buildMeadowBlades(shared) : buildBlades(shared);
  const flowers = buildFlowers(shared);
  const group = new THREE.Group();
  group.add(blades, flowers);

  return {
    mesh: group,
    uniforms: shared as Shared,
    /** `windy`: 0 calm to 1+ gale. */
    update(focus: THREE.Vector3, windy = 0.3) {
      shared.uCenter.value.set(focus.x, focus.z);
      shared.uWindy.value = windy;
    },
    setSun(dir: THREE.Vector3, light: THREE.Color) {
      shared.uSunDir.value.copy(dir);
      sunLight.value.copy(light);
    },
  };
}

export type Shared = Record<string, { value: unknown }>;

export function hook(mat: THREE.Material, shared: Shared, key: string, vertex: (s: string) => string, fragment: (s: string) => string) {
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, { uWindTime: wind.time, uWindDir: wind.dir, uWindStrength: wind.strength });
    shader.vertexShader = vertex(shader.vertexShader);
    shader.fragmentShader = fragment(shader.fragmentShader);
  };
  mat.customProgramCacheKey = () => key;
}

function buildBlades(shared: Shared) {
  // one blade = 7 vertices, 5 triangles, gently tapered; every vertex carries its blade's random seed
  const VERTS: [number, number][] = [[-1, 0], [1, 0], [-0.78, 0.4], [0.78, 0.4], [-0.42, 0.74], [0.42, 0.74], [0, 1]];
  const pos = new Float32Array(BLADES * 7 * 3);
  const seed = new Float32Array(BLADES * 7 * 4);
  const idx = new Uint32Array(BLADES * 15);
  const r = rng(4242);
  for (let b = 0; b < BLADES; b++) {
    const s = [r(), r(), r(), r()];
    for (let v = 0; v < 7; v++) {
      const o = b * 7 + v;
      pos.set([VERTS[v][0], VERTS[v][1], 0], o * 3);
      seed.set(s, o * 4);
    }
    const o = b * 7;
    idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4, o + 4, o + 5, o + 6], b * 15);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  hook(
    mat,
    shared,
    'meadow-v3',
    (vs) =>
      vs
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 seed;
${SHARED_GLSL}
varying vec3 vGrassColor;
varying float vTip;
varying float vLit;
varying vec3 vViewPos;`,
        )
        .replace('#include <begin_vertex>', '')
        .replace(
          '#include <beginnormal_vertex>',
          `const float uPatch = ${PATCH.toFixed(1)};
// blade centre wraps inside a patch that follows the player
vec2 centre = mod(seed.xy * uPatch - uCenter + uPatch * 0.5, uPatch) + uCenter - uPatch * 0.5;
vec4 g = texture2D(uGrass, (centre + uWorld) / (2.0 * uWorld));
float dry = g.r;
float dist = length(centre - uCenter);
float keep = g.a * mix(1.0, 0.3, smoothstep(12.0, uPatch * 0.5, dist)) * smoothstep(uPatch * 0.5, uPatch * 0.42, dist);
float alive = step(seed.z, keep);
float clump = gNoise(centre * 0.45);
float h = (0.22 + seed.w * seed.w * 0.62) * mix(0.7, 1.2, g.a) * mix(0.75, 1.25, clump) * mix(1.0, 1.15, dry) * alive * mix(0.12, 1.0, cleared(centre));
float w = (0.011 + seed.z * 0.008) * mix(1.0, 0.8, dry) * (1.0 + smoothstep(6.0, uPatch * 0.5, dist) * 3.2) * alive;
vec3 root = vec3(centre.x, heightAt(centre) - 0.04, centre.y);
// face the camera, plus a per-blade twist
vec3 toCam = cameraPosition - root;
float ang = atan(toCam.x, toCam.z) + (seed.x - 0.5) * 0.9;
vec3 side = vec3(cos(ang), 0.0, -sin(ang));
vec3 face = vec3(sin(ang), 0.0, cos(ang));
float tip = position.y;
vec2 bend = windBend(root.xz, seed.y) + vec2(seed.y - 0.5, seed.x - 0.5) * mix(0.35, 0.55, dry);
vec3 transformed = root + side * position.x * w + vec3(0.0, tip * h, 0.0);
transformed.xz += bend * tip * tip * h;
transformed.y -= dot(bend, bend) * tip * tip * h * 0.3;
// palette: deep green meadow to golden straw, with stragglers of each in the other
float pick = fract(seed.w * 17.3 + seed.x * 5.1);
float d = clamp(dry + (pick < 0.12 ? 0.55 : 0.0) - (pick > 0.8 ? 0.45 * dry : 0.0), 0.0, 1.0);
// hue drifts from yellow-green to blue-green across a field, per clump and per blade
float hue = gNoise(centre * 0.07 + 11.0) * 0.6 + gNoise(centre * 0.6) * 0.25 + seed.y * 0.15;
vec3 lushTip = mix(vec3(0.3, 0.42, 0.1), vec3(0.14, 0.33, 0.12), hue);
vec3 dryTip = mix(vec3(0.74, 0.62, 0.36), vec3(0.55, 0.5, 0.3), seed.y);
vec3 tipCol = mix(lushTip, dryTip, d) * mix(0.72, 1.12, gNoise(centre * 0.13 + 3.0));
// a few dead blades in every meadow
tipCol = mix(tipCol, vec3(0.52, 0.45, 0.3), step(0.93, fract(seed.z * 31.7)) * 0.8);
vec3 rootCol = mix(vec3(0.06, 0.08, 0.035), vec3(0.2, 0.16, 0.09), d);
vGrassColor = mix(rootCol, tipCol, smoothstep(0.0, 0.7, tip));
// shade with the land: blades in a ridge's shadow or a deep hollow go dark and stop glowing
vec2 tl = landLight(centre);
vGrassColor *= mix(0.42, 1.0, tl.r) * mix(0.6, 1.0, tl.g);
vTip = tip;
vLit = tip * tip * tl.r;
vec3 objectNormal = normalize(vec3(0.0, 0.75, 0.0) + face * 0.55 + side * position.x * 0.45);`,
        )
        .replace('#include <project_vertex>', '#include <project_vertex>\nvViewPos = mvPosition.xyz;'),
    (fs) =>
      fs
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunLight;
varying vec3 vGrassColor;
varying float vTip;
varying float vLit;
varying vec3 vViewPos;`,
        )
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vGrassColor;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TRANSLUCENT_GLSL}`),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

function buildMeadowBlades(shared: Shared) {
  // one blade = 9 vertices in four rows, so it can curve
  const VERTS: [number, number][] = [[-1, 0], [1, 0], [-0.92, 0.3], [0.92, 0.3], [-0.72, 0.58], [0.72, 0.58], [-0.4, 0.82], [0.4, 0.82], [0, 1]];
  const N = VERTS.length;
  const pos = new Float32Array(BLADES * N * 3);
  const seed = new Float32Array(BLADES * N * 4);
  const idx = new Uint32Array(BLADES * 21);
  const r = rng(4242);
  for (let b = 0; b < BLADES; b++) {
    const s = [r(), r(), r(), r()];
    for (let v = 0; v < N; v++) {
      const o = b * N + v;
      pos.set([VERTS[v][0], VERTS[v][1], 0], o * 3);
      seed.set(s, o * 4);
    }
    const o = b * N;
    const t: number[] = [];
    for (let l = 0; l < 3; l++) {
      const a = o + l * 2;
      t.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    t.push(o + 6, o + 7, o + 8);
    idx.set(t, b * 21);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  hook(
    mat,
    shared,
    'meadow-new-v1',
    (vs) =>
      vs
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 seed;
${SHARED_GLSL}
${BLOSSOM_GLSL}
uniform float uWindy;
varying vec3 vGrassColor;
varying float vTip;
varying float vLit;
varying float vSheen;
varying vec3 vViewPos;`,
        )
        .replace('#include <begin_vertex>', '')
        .replace(
          '#include <beginnormal_vertex>',
          `const float uPatch = ${PATCH.toFixed(1)};
vec2 centre = mod(seed.xy * uPatch - uCenter + uPatch * 0.5, uPatch) + uCenter - uPatch * 0.5;
vec4 g = texture2D(uGrass, (centre + uWorld) / (2.0 * uWorld));
float dry = g.r;
float dist = length(centre - uCenter);
float cover = min(1.0, g.a * 1.35);
float keep = cover * mix(1.0, 0.35, smoothstep(14.0, uPatch * 0.5, dist)) * smoothstep(uPatch * 0.5, uPatch * 0.42, dist);
float alive = step(seed.z, keep);
float clump = gNoise(centre * 0.45);
// tall fields: waist-high swathes in lush country
float tall = smoothstep(0.58, 0.78, gNoise(centre * 0.03 + 31.0) * 0.8 + gNoise(centre * 0.2) * 0.2) * smoothstep(0.35, 0.7, g.a) * (1.0 - dry * 0.4);
// in the flower fields the grass stays short, so the flowers stand above it
vec4 bloom = blossomAt(centre, vec3(0.0));
tall *= 1.0 - bloom.w;
float h = (0.26 + seed.w * seed.w * 0.55) * mix(0.75, 1.2, g.a) * mix(0.8, 1.2, clump) * mix(1.0, 2.6 + seed.y, tall) * mix(1.0, 0.5, bloom.w) * alive * mix(0.12, 1.0, cleared(centre));
float w = (0.026 + seed.z * 0.022) * mix(1.0, 0.75, dry) * mix(1.0, 0.8, tall) * (1.0 + smoothstep(8.0, uPatch * 0.5, dist) * 2.2) * alive;
vec3 root = vec3(centre.x, heightAt(centre) - 0.04, centre.y);
vec3 toCam = cameraPosition - root;
float ang = atan(toCam.x, toCam.z) + (seed.x - 0.5) * 1.4;
vec3 side = vec3(cos(ang), 0.0, -sin(ang));
vec3 face = vec3(sin(ang), 0.0, cos(ang));
float tip = position.y;
// gusts: broad waves of wind roll across the field, a finer ripple on top, and each blade flutters
vec2 drift = uWindDir * uWindTime;
float wave = gNoise((root.xz - drift * 5.0) * 0.045) * 0.65 + gNoise((root.xz - drift * 8.0) * 0.16) * 0.35;
float gust = smoothstep(0.32, 0.86, wave);
float flutter = sin(uWindTime * (3.0 + seed.w * 2.0) + seed.y * 6.28 + dot(root.xz, vec2(0.7, 0.4))) * 0.5 + 0.5;
float windK = 0.35 + uWindy * 0.9;
vec2 bend = uWindDir * (0.1 + gust * 0.55 + flutter * 0.08) * windK * uWindStrength;
bend += vec2(seed.y - 0.5, seed.x - 0.5) * mix(0.45, 0.65, dry);
// pushed aside where the player walks
vec2 away = root.xz - uCenter;
float near = 1.0 - smoothstep(0.25, 1.3, length(away));
bend += normalize(away + vec2(1e-4)) * near * 1.4;
float bl = min(length(bend), 1.3);
bend = normalize(bend + vec2(1e-5)) * bl;
// curve: the tip bends most, and the blade keeps its length as it leans
vec3 transformed = root + side * position.x * w;
transformed.xz += bend * tip * tip * h;
transformed.y += tip * h * (1.0 - 0.38 * bl * bl * tip);
float pick = fract(seed.w * 17.3 + seed.x * 5.1);
float d = clamp(dry + (pick < 0.1 ? 0.5 : 0.0) - (pick > 0.8 ? 0.45 * dry : 0.0), 0.0, 1.0);
float hue = gNoise(centre * 0.06 + 11.0) * 0.6 + gNoise(centre * 0.5) * 0.25 + seed.y * 0.15;
vec3 lushTip = mix(vec3(0.42, 0.55, 0.14), vec3(0.2, 0.44, 0.14), hue);
vec3 dryTip = mix(vec3(0.8, 0.68, 0.38), vec3(0.62, 0.55, 0.32), seed.y);
vec3 tipCol = mix(lushTip, dryTip, d) * mix(0.8, 1.1, gNoise(centre * 0.13 + 3.0));
// tall grass goes to seed: pale gold heads
tipCol = mix(tipCol, vec3(0.78, 0.7, 0.42), tall * smoothstep(0.75, 1.0, tip) * 0.7);
tipCol = mix(tipCol, vec3(0.55, 0.48, 0.32), step(0.95, fract(seed.z * 31.7)) * 0.7);
// past the flower patch, the tips of the grass take the colour of the field they stand in
tipCol = mix(tipCol, blossomTint(bloom.xyz) * 1.25, bloom.w * smoothstep(16.0, 24.0, dist) * smoothstep(0.5, 1.0, tip) * 0.85);
vec3 rootCol = mix(vec3(0.1, 0.15, 0.05), vec3(0.24, 0.2, 0.11), d);
vGrassColor = mix(rootCol, tipCol, smoothstep(0.0, 0.8, tip));
vec2 tl = landLight(centre);
vGrassColor *= mix(0.45, 1.0, tl.r) * mix(0.65, 1.0, tl.g);
vTip = tip;
vLit = tip * tip * tl.r;
vSheen = gust * windK * tip * tl.r;
vec3 objectNormal = normalize(vec3(0.0, 0.8, 0.0) + face * 0.5 + side * position.x * 0.5 - vec3(bend.x, 0.0, bend.y) * 0.4);`,
        )
        .replace('#include <project_vertex>', '#include <project_vertex>\nvViewPos = mvPosition.xyz;'),
    (fs) =>
      fs
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunLight;
varying vec3 vGrassColor;
varying float vTip;
varying float vLit;
varying float vSheen;
varying vec3 vViewPos;`,
        )
        // a gust lays blades over and they flash paler, so the wind shows as waves crossing the field
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vGrassColor, vec3(0.78, 0.82, 0.55), clamp(vSheen, 0.0, 1.0) * 0.38);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TRANSLUCENT_GLSL}`),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** Wildflower palette: petals then centre. */
const PETALS: [string, string][] = [
  ['#f4f1e8', '#e8b928'], // daisy
  ['#f2cf2a', '#c98b16'], // buttercup
  ['#8e5bd0', '#f0d36a'], // aster
  ['#d8382c', '#2a1a12'], // poppy
  ['#4f7de0', '#f4eac0'], // cornflower
  ['#ec8fbd', '#f6d860'], // clover pink
  ['#f08a2a', '#6a3510'], // marigold
];

function buildFlowers(shared: Shared) {
  // stem: 2 tris camera-facing; head: 6-petal star facing up and a little toward the camera
  const PETAL_N = 6;
  const vertsPer = 4 + 1 + PETAL_N * 2;
  const pos = new Float32Array(FLOWERS * vertsPer * 3);
  const part = new Float32Array(FLOWERS * vertsPer);
  const seed = new Float32Array(FLOWERS * vertsPer * 4);
  const idx: number[] = [];
  const r = rng(9191);
  for (let f = 0; f < FLOWERS; f++) {
    const s = [r(), r(), r(), r()];
    const o = f * vertsPer;
    const local: [number, number, number, number][] = [
      [-1, 0, 0, 0],
      [1, 0, 0, 0],
      [-0.6, 1, 0, 0],
      [0.6, 1, 0, 0],
      [0, 0, 0, 2],
    ];
    for (let k = 0; k < PETAL_N; k++) {
      const a0 = (k / PETAL_N) * Math.PI * 2;
      const a1 = a0 + (Math.PI * 2) / PETAL_N;
      const am = (a0 + a1) / 2;
      local.push([Math.cos(am) * 1, Math.sin(am) * 1, 0, 1]);
      local.push([Math.cos(a1) * 0.35, Math.sin(a1) * 0.35, 0, 1]);
    }
    local.forEach(([x, y, z, p], v) => {
      pos.set([x, y, z], (o + v) * 3);
      part[o + v] = p;
      seed.set(s, (o + v) * 4);
    });
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    for (let k = 0; k < PETAL_N; k++) {
      const tipV = o + 5 + k * 2;
      const inner = o + 5 + k * 2 + 1;
      const prevInner = k === 0 ? o + 5 + (PETAL_N - 1) * 2 + 1 : o + 5 + (k - 1) * 2 + 1;
      idx.push(o + 4, prevInner, tipV, o + 4, tipV, inner);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(idx);

  const palette = PETALS.map(([p, c]) => `vec3(${new THREE.Color(p).toArray().map((x) => x.toFixed(3)).join(',')}), vec3(${new THREE.Color(c).toArray().map((x) => x.toFixed(3)).join(',')})`);
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  hook(
    mat,
    shared,
    'wildflowers-v2',
    (vs) =>
      vs
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 seed;
attribute float part;
${SHARED_GLSL}
varying vec3 vFlowerColor;
varying float vLit;
varying vec3 vViewPos;
vec3 petalCol(int i, bool centre) {
  vec3 p[${PETALS.length * 2}] = vec3[](${palette.join(', ')});
  return centre ? p[i * 2 + 1] : p[i * 2];
}`,
        )
        .replace('#include <begin_vertex>', '')
        .replace(
          '#include <beginnormal_vertex>',
          `const float uPatch = ${FLOWER_PATCH.toFixed(1)};
vec2 centre = mod(seed.xy * uPatch - uCenter + uPatch * 0.5, uPatch) + uCenter - uPatch * 0.5;
vec4 g = texture2D(uGrass, (centre + uWorld) / (2.0 * uWorld));
float dry = g.r;
float dist = length(centre - uCenter);
// flowers grow in clumps; dry country keeps a sparse scatter of hardy kinds
float clumps = smoothstep(0.48, 0.72, gNoise(centre * 0.09 + 13.0) * 0.7 + gNoise(centre * 0.4) * 0.3);
float keep = g.a * clumps * mix(1.0, 0.45, dry) * smoothstep(uPatch * 0.5, uPatch * 0.4, dist);
float alive = step(seed.z, keep);
int kind = int(floor(fract(gNoise(centre * 0.05 + 4.0) * 3.0 + seed.w * 0.6) * ${PETALS.length}.0));
if (dry > 0.5 && (kind == 2 || kind == 4 || kind == 5)) kind = kind == 5 ? 6 : 1;
float stemH = (0.22 + seed.w * 0.32) * alive;
float headR = (0.035 + seed.x * 0.03) * alive * (kind == 3 ? 1.35 : 1.0);
vec3 root = vec3(centre.x, heightAt(centre) - 0.02, centre.y);
vec3 toCam = cameraPosition - root;
float ang = atan(toCam.x, toCam.z) + (seed.y - 0.5) * 0.6;
vec3 side = vec3(cos(ang), 0.0, -sin(ang));
vec3 face = vec3(sin(ang), 0.0, cos(ang));
vec2 sway = windBend(root.xz, seed.y) * 0.6;
vec3 top = root + vec3(sway.x * stemH, stemH, sway.y * stemH);
vec3 transformed;
vec3 nrm;
if (part < 0.5) {
  vec3 base = mix(root, top, position.y);
  transformed = base + side * position.x * 0.005 * alive;
  nrm = normalize(face + vec3(0.0, 0.3, 0.0));
  vFlowerColor = mix(vec3(0.12, 0.2, 0.06), vec3(0.3, 0.45, 0.14), position.y);
} else {
  // head plane tilted 40 degrees from flat toward the camera
  vec3 up = normalize(vec3(0.0, 0.77, 0.0) + face * 0.64);
  vec3 across = side;
  vec3 along = normalize(cross(up, across));
  transformed = top + (across * position.x + along * position.y) * headR;
  nrm = up;
  float shade = 0.85 + seed.z * 0.3;
  vFlowerColor = petalCol(kind, part > 1.5) * shade;
}
vec2 tl = landLight(centre);
vFlowerColor *= mix(0.42, 1.0, tl.r) * mix(0.6, 1.0, tl.g);
vLit = (part < 0.5 ? 0.3 : 1.0) * tl.r;
vec3 objectNormal = nrm;`,
        )
        .replace('#include <project_vertex>', '#include <project_vertex>\nvViewPos = mvPosition.xyz;'),
    (fs) =>
      fs
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunLight;
varying vec3 vFlowerColor;
varying float vLit;
varying vec3 vViewPos;`,
        )
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vFlowerColor;')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${TRANSLUCENT_GLSL}`),
  );
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}
