import * as THREE from 'three';
import { rng } from './noise';
import { hook, SHARED_GLSL, TRANSLUCENT_GLSL, type Shared } from './grass';
import { BLOSSOM, BLOSSOM_GLSL } from './blossomField';
import { WATER_LEVEL } from './worldgen';

const COUNT = 90_000;
const PATCH = 44; // metres of flowers carried around the player
const PETALS = 6;
const STAMENS = 6;
// a rounded petal: base, widest a third of the way out, narrowing to the tip
const PETAL: [number, number][] = [[0, 0], [-1, 0.4], [1, 0.4], [-0.55, 0.8], [0.55, 0.8], [0, 1]];
const PETAL_TRIS = [0, 1, 2, 1, 3, 2, 2, 3, 4, 3, 5, 4];

/**
 * Fields of flowers in the Blossom Fields: red spider lilies (petals swept back, long stamens arching
 * out), white flowers and pink cosmos (open cups round a yellow eye). Every flower is real geometry:
 * a stem, six shaped petals and six stamens, swaying with the grass, parting round the player and
 * glowing where the sun shines through. Like the grass, one patch of flowers travels with the player.
 */
export function createBlossom(shared: Shared) {
  const vertsPer = 4 + PETALS * PETAL.length + STAMENS * 4;
  const pos = new Float32Array(COUNT * vertsPer * 3);
  const part = new Float32Array(COUNT * vertsPer);
  const seed = new Float32Array(COUNT * vertsPer * 4);
  const idx = new Uint32Array(COUNT * (6 + PETALS * PETAL_TRIS.length + STAMENS * 6));
  const r = rng(5151);
  let ii = 0;
  for (let f = 0; f < COUNT; f++) {
    const s = [r(), r(), r(), r()];
    const o = f * vertsPer;
    let v = o;
    const put = (x: number, y: number, k: number, p: number) => {
      pos.set([x, y, k], v * 3);
      part[v] = p;
      seed.set(s, v * 4);
      v++;
    };
    const quad = (a: number) => {
      idx.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], ii);
      ii += 6;
    };
    quad(v);
    put(-1, 0, 0, 0), put(1, 0, 0, 0), put(-1, 1, 0, 0), put(1, 1, 0, 0);
    for (let k = 0; k < PETALS; k++) {
      const a = v;
      for (const [x, y] of PETAL) put(x, y, k, 1);
      for (const t of PETAL_TRIS) idx[ii++] = a + t;
    }
    for (let k = 0; k < STAMENS; k++) {
      quad(v);
      put(-1, 0, k, 2), put(1, 0, k, 2), put(-1, 1, k, 2), put(1, 1, k, 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  hook(
    mat,
    shared,
    'blossom-v1',
    (vs) =>
      vs
        .replace(
          '#include <common>',
          `#include <common>
attribute vec4 seed;
attribute float part;
${SHARED_GLSL}
${BLOSSOM_GLSL}
uniform float uWindy;
varying vec3 vFlowerColor;
varying float vLit;
varying vec3 vViewPos;`,
        )
        .replace('#include <begin_vertex>', '')
        .replace(
          '#include <beginnormal_vertex>',
          `const float uPatch = ${PATCH.toFixed(1)};
vec2 centre = mod(seed.xy * uPatch - uCenter + uPatch * 0.5, uPatch) + uCenter - uPatch * 0.5;
float dist = length(centre - uCenter);
float r1 = fract(seed.w * 13.7 + seed.x * 2.3);
float r2 = fract(seed.z * 7.3 + seed.w * 3.1);
vec4 bl = blossomAt(centre, (seed.xyz - 0.5) * 0.12);
float ground = heightAt(centre);
float alive = step(seed.w, bl.w) * step(${(WATER_LEVEL + 0.4).toFixed(2)}, ground) * smoothstep(uPatch * 0.5, uPatch * 0.42, dist) * step(0.5, cleared(centre));
float lily = bl.x, white = bl.y, pink = bl.z;
vec3 root = vec3(centre.x, ground - 0.02, centre.y);
// far flowers grow a little so a field still reads as a sheet of colour
float far = smoothstep(10.0, uPatch * 0.5, dist);
float stemH = (lily * mix(0.42, 0.66, r1) + white * mix(0.34, 0.54, r1) + pink * mix(0.55, 0.85, r1)) * alive;
float L = (lily * 0.085 + white * 0.055 + pink * 0.07) * (0.85 + r2 * 0.3) * (1.0 + far * 0.7) * alive;
// wind: the same rolling gusts as the grass, and the player parts them
vec2 drift = uWindDir * uWindTime;
float wave = gNoise((root.xz - drift * 5.0) * 0.045) * 0.65 + gNoise((root.xz - drift * 8.0) * 0.16) * 0.35;
float gust = smoothstep(0.32, 0.86, wave);
float windK = 0.35 + uWindy * 0.9;
vec2 sway = uWindDir * (0.06 + gust * 0.3 + sin(uWindTime * 2.3 + seed.y * 6.28) * 0.04) * windK * uWindStrength;
sway += vec2(seed.y - 0.5, seed.x - 0.5) * 0.25;
vec2 away = root.xz - uCenter;
sway += normalize(away + vec2(1e-4)) * (1.0 - smoothstep(0.25, 1.2, length(away))) * 1.2;
float sl = min(length(sway), 1.1);
sway = normalize(sway + vec2(1e-5)) * sl;
vec3 top = root + vec3(sway.x * stemH, stemH * (1.0 - 0.3 * sl * sl), sway.y * stemH);
// the head faces up, nodding with the wind; cosmos turn further to the side
vec3 up = normalize(vec3(seed.x - 0.5, 0.0, seed.y - 0.5) * (0.6 + pink * 0.6) + vec3(sway.x, 0.0, sway.y) * 0.6 + vec3(0.0, 1.0, 0.0));
vec3 b1 = normalize(cross(up, vec3(0.0, 0.0, 1.0)));
vec3 b2 = cross(up, b1);
float t = position.y;
int k = int(position.z + 0.5);
vec3 transformed;
vec3 nrm;
vec3 toCam = cameraPosition - root;
float camA = atan(toCam.x, toCam.z);
vec3 camSide = vec3(cos(camA), 0.0, -sin(camA));
if (part < 0.5) {
  // stem, gently curved, facing the camera
  transformed = root + vec3(sway.x * t * t * stemH, t * stemH * (1.0 - 0.3 * sl * sl * t), sway.y * t * t * stemH) + camSide * position.x * 0.0035 * (1.0 + far) * alive;
  nrm = normalize(vec3(sin(camA), 0.6, cos(camA)));
  vFlowerColor = mix(vec3(0.07, 0.13, 0.04), vec3(0.16, 0.28, 0.07), t) * (lily > 0.5 ? 0.85 : 1.0);
} else if (part < 1.5) {
  // petal: lilies spring up then curl right back; white cup upward; cosmos open flat
  float a = float(k) / ${PETALS.toFixed(1)} * 6.2832 + seed.x * 6.2832;
  vec3 hor = b1 * cos(a) + b2 * sin(a);
  vec3 acr = -b1 * sin(a) + b2 * cos(a);
  float e0 = lily * 0.95 + white * 0.45 + pink * 0.12;
  float curl = lily * 3.0 - white * 0.5 + pink * 0.25;
  float e = e0 - curl * t * 0.5;
  vec3 dir = hor * cos(e) + up * sin(e);
  float w = lily * 0.15 + white * 0.42 + pink * 0.5;
  transformed = top + dir * L * t + acr * position.x * w * L;
  nrm = normalize(cross(acr, dir));
  vec3 lilyC = mix(vec3(0.38, 0.01, 0.015), mix(vec3(0.6, 0.012, 0.02), vec3(0.72, 0.03, 0.03), r2), smoothstep(0.0, 0.5, t));
  vec3 whiteC = mix(vec3(0.5, 0.58, 0.32), vec3(0.86, 0.86, 0.82) * (0.92 + r2 * 0.08), smoothstep(0.0, 0.4, t));
  vec3 pinkBase = mix(vec3(0.78, 0.2, 0.42), vec3(0.95, 0.55, 0.7), r2);
  pinkBase = mix(pinkBase, vec3(0.88, 0.8, 0.84), step(0.9, r1));
  vec3 pinkC = mix(pinkBase * vec3(0.7, 0.45, 0.6), pinkBase, smoothstep(0.0, 0.35, t));
  vFlowerColor = lily * lilyC + white * whiteC + pink * pinkC;
  // each petal catches the light a little differently; a paler midrib, darker edges
  vFlowerColor *= (0.86 + 0.14 * fract(float(k) * 0.618 + seed.y * 3.7)) * (1.0 - 0.22 * position.x * position.x) * (1.0 + 0.08 * (1.0 - abs(position.x)));
} else {
  // stamens: on lilies long red threads arching out past the petals, tipped with pollen;
  // on the others a flat yellow eye
  float a = float(k) / ${STAMENS.toFixed(1)} * 6.2832 + seed.x * 6.2832 + 0.5;
  vec3 hor = b1 * cos(a) + b2 * sin(a);
  vec3 acr = -b1 * sin(a) + b2 * cos(a);
  float e = lily * (1.3 - 1.2 * t) + (1.0 - lily) * 0.1;
  vec3 dir = hor * cos(e) + up * sin(e);
  float Ls = L * (lily * 2.1 + (1.0 - lily) * 0.26);
  float w = lily * 0.0018 * (1.0 + far * 2.0) + (1.0 - lily) * Ls * 0.5;
  transformed = top + up * 0.003 + dir * Ls * t + acr * position.x * w * (lily > 0.5 ? 1.0 : 1.0 - t * 0.6);
  nrm = up;
  vFlowerColor = lily > 0.5 ? mix(vec3(0.6, 0.02, 0.02), vec3(0.35, 0.2, 0.05), step(0.88, t)) : vec3(0.85, 0.58, 0.05);
}
vec2 tl = landLight(centre);
vFlowerColor *= mix(0.45, 1.0, tl.r) * mix(0.65, 1.0, tl.g);
vLit = (part < 0.5 ? 0.25 : 1.0) * tl.r;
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
  return {
    mesh,
    /** Only drawn near the fields. */
    update(focus: THREE.Vector3) {
      mesh.visible = Math.hypot(focus.x - BLOSSOM.x, focus.z - BLOSSOM.z) < BLOSSOM.r + PATCH;
    },
  };
}
