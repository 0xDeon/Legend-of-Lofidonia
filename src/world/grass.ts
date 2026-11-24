import * as THREE from 'three';
import { rng } from './noise';
import { wind } from './wind';

const BLADES = 300_000;
const PATCH = 80; // metres of grass carried around the player
const TEX = 384; // bake resolution for height and grass maps

/**
 * Infinite meadow (after Bruno Simon's devlog 2): one merged geometry of blades whose centres live in
 * a patch that travels with the player and wraps around, so the same blades are reused forever.
 * Height and grass colour/density come from textures baked once from the terrain; blades face the
 * camera, darken toward the root, thin out with distance and bend in the wind.
 */
export function createGrass(
  worldHalf: number,
  heightAt: (x: number, z: number) => number,
  grassAt: (x: number, z: number) => { density: number; color: THREE.Color },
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
      gData.set([g.color.r * 255, g.color.g * 255, g.color.b * 255, Math.min(1, g.density) * 255], k * 4);
    }
  const hTex = new THREE.DataTexture(hData, TEX, TEX, THREE.RedFormat, THREE.FloatType);
  hTex.magFilter = hTex.minFilter = THREE.NearestFilter;
  hTex.needsUpdate = true;
  const gTex = new THREE.DataTexture(gData, TEX, TEX, THREE.RGBAFormat);
  gTex.magFilter = gTex.minFilter = THREE.LinearFilter;
  gTex.needsUpdate = true;

  // one blade = 5 vertices, 3 triangles; every vertex carries its blade's random seed
  const VERTS: [number, number][] = [[-1, 0], [1, 0], [-0.7, 0.45], [0.7, 0.45], [0, 1]];
  const pos = new Float32Array(BLADES * 5 * 3);
  const seed = new Float32Array(BLADES * 5 * 4);
  const idx = new Uint32Array(BLADES * 9);
  const r = rng(4242);
  for (let b = 0; b < BLADES; b++) {
    const s = [r(), r(), r(), r()];
    for (let v = 0; v < 5; v++) {
      const o = b * 5 + v;
      pos.set([VERTS[v][0], VERTS[v][1], 0], o * 3);
      seed.set(s, o * 4);
    }
    const o = b * 5;
    idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4], b * 9);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const uniforms = {
    uCenter: { value: new THREE.Vector2() },
    uPatch: { value: PATCH },
    uWorld: { value: worldHalf },
    uHeight: { value: hTex },
    uGrass: { value: gTex },
    uTex: { value: TEX },
  };
  const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms, { uWindTime: wind.time, uWindDir: wind.dir, uWindStrength: wind.strength });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 seed;
uniform vec2 uCenter;
uniform float uPatch, uWorld, uTex, uWindTime, uWindStrength;
uniform vec2 uWindDir;
uniform sampler2D uHeight, uGrass;
varying vec3 vGrassColor;
varying float vTip;
float heightAt(vec2 p) {
  vec2 t = (p + uWorld) / (2.0 * uWorld) * uTex - 0.5;
  vec2 f = fract(t);
  ivec2 i = ivec2(floor(t));
  float a = texelFetch(uHeight, clamp(i, ivec2(0), ivec2(int(uTex) - 1)), 0).r;
  float b = texelFetch(uHeight, clamp(i + ivec2(1, 0), ivec2(0), ivec2(int(uTex) - 1)), 0).r;
  float c = texelFetch(uHeight, clamp(i + ivec2(0, 1), ivec2(0), ivec2(int(uTex) - 1)), 0).r;
  float d = texelFetch(uHeight, clamp(i + ivec2(1, 1), ivec2(0), ivec2(int(uTex) - 1)), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}`,
      )
      .replace(
        '#include <begin_vertex>',
        `// blade centre wraps inside a patch that follows the player
vec2 centre = mod(seed.xy * uPatch - uCenter + uPatch * 0.5, uPatch) + uCenter - uPatch * 0.5;
vec4 g = texture2D(uGrass, (centre + uWorld) / (2.0 * uWorld));
float dist = length(centre - uCenter);
float keep = g.a * mix(1.0, 0.3, smoothstep(12.0, uPatch * 0.5, dist)) * smoothstep(uPatch * 0.5, uPatch * 0.42, dist);
float alive = step(seed.z, keep);
float h = (0.35 + seed.w * seed.w * 0.7) * mix(0.75, 1.2, g.a) * alive;
float w = (0.018 + seed.z * 0.012) * (1.0 + smoothstep(8.0, uPatch * 0.5, dist) * 2.2) * alive;
vec3 root = vec3(centre.x, heightAt(centre) - 0.04, centre.y);
// face the camera, plus a little per-blade twist
vec3 toCam = cameraPosition - root;
float ang = atan(toCam.x, toCam.z) + (seed.x - 0.5) * 0.9;
vec3 side = vec3(cos(ang), 0.0, -sin(ang));
float tip = position.y;
// wind: gusts rolling across the field plus flutter
float gust = sin(dot(root.xz, uWindDir) * 0.11 - uWindTime * 1.7) * 0.5 + 0.5;
float flutter = sin(root.x * 0.9 + uWindTime * 3.3 + seed.y * 6.0) * 0.5 + 0.5;
vec2 bend = uWindDir * (gust * 0.28 + flutter * 0.12) * uWindStrength + vec2(seed.y - 0.5, seed.x - 0.5) * 0.35;
vec3 transformed = root + side * position.x * w + vec3(0.0, tip * h, 0.0);
transformed.xz += bend * tip * tip * h;
transformed.y -= dot(bend, bend) * tip * tip * h * 0.3;
float patchy = sin(root.x * 0.31 + sin(root.z * 0.23) * 2.0) * sin(root.z * 0.27 - root.x * 0.11) * 0.5 + 0.5;
vGrassColor = g.rgb * (0.75 + seed.w * 0.35) * mix(vec3(0.9, 1.0, 0.8), vec3(1.15, 1.05, 0.75), patchy * seed.y);
vTip = tip;`,
      )
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGrassColor;\nvarying float vTip;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb = vGrassColor * mix(0.28, 0.95, smoothstep(0.0, 1.0, vTip));',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.22;',
      );
  };
  mat.customProgramCacheKey = () => 'meadow';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;

  return {
    mesh,
    update(focus: THREE.Vector3) {
      uniforms.uCenter.value.set(focus.x, focus.z);
    },
  };
}
