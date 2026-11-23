import * as THREE from 'three';
import { LAYERS } from './splat';

const loader = new THREE.TextureLoader();

/** Per-layer colour grade: the source grass photo is dry and brown; push meadows and forest floor green. */
const TINTS = ['0.62, 1.12, 0.42', '0.78, 0.95, 0.55', '0.95, 0.95, 0.98', '1.05, 1.07, 1.12', '1.35, 1.25, 1.05'];

function tex(path: string, srgb: boolean): THREE.Texture {
  const t = loader.load(path);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * PBR terrain: per-vertex weights in attributes `splatA` (grass, forest, rock, snow) and `splatB.x` (sand)
 * blend five Poly Haven texture sets (albedo, roughness, normal), tiled in world space with a
 * second, larger-scale sample to hide repetition.
 */
export function createTerrainMaterial(wet: { value: number }): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
  const maps = LAYERS.map((n) => ({
    diff: tex(`/world/tex/${n}_diff.jpg`, true),
    rough: tex(`/world/tex/${n}_rough.jpg`, false),
    nor: tex(`/world/tex/${n}_nor_gl.jpg`, false),
  }));
  mat.normalMap = maps[0].nor; // enables the normal-map code path and tangent-free perturbation
  mat.normalScale.set(1.2, 1.2);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWet = wet;
    maps.forEach((m, i) => {
      shader.uniforms[`tDiff${i}`] = { value: m.diff };
      shader.uniforms[`tRough${i}`] = { value: m.rough };
      shader.uniforms[`tNor${i}`] = { value: m.nor };
    });
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 splatA;
attribute vec2 splatB;
varying vec4 vSplatA;
varying float vSplatB;
varying float vRainBiome;
varying vec3 vWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vSplatA = splatA;
vSplatB = splatB.x;
vRainBiome = splatB.y;
vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );
    const decl = maps
      .map((_, i) => `uniform sampler2D tDiff${i}; uniform sampler2D tRough${i}; uniform sampler2D tNor${i};`)
      .join('\n');
    const blend = (kind: string, sampler: string) =>
      `vec4 ${kind} = vec4(0.0);
       {
         vec2 uvA = vWorldPos.xz * 0.28;
         vec2 uvB = vWorldPos.xz * 0.045;
         float w[5]; w[0] = vSplatA.x; w[1] = vSplatA.y; w[2] = vSplatA.z; w[3] = vSplatA.w; w[4] = vSplatB;
         ${maps
           .map(
             (_, i) =>
               `${kind} += w[${i}] * mix(texture2D(${sampler}${i}, uvA), texture2D(${sampler}${i}, uvB), 0.35)${
                 sampler === 'tDiff' ? ` * vec4(${TINTS[i]}, 1.0)` : ''
               };`,
           )
           .join('\n')}
       }`;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
${decl}
varying vec4 vSplatA;
varying float vSplatB;
varying float vRainBiome;
uniform float uWet;
varying vec3 vWorldPos;`,
      )
      .replace(
        '#include <map_fragment>',
        `${blend('splatDiff', 'tDiff')}
diffuseColor.rgb *= splatDiff.rgb;
float wetness = vRainBiome * uWet * (1.0 - vSplatA.w);
diffuseColor.rgb *= mix(1.0, 0.58, wetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `${blend('splatRough', 'tRough')}
float roughnessFactor = mix(clamp(splatRough.g * 1.05, 0.35, 1.0), 0.18, wetness);`,
      )
      .replace(
        'vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;',
        `${blend('splatNor', 'tNor')}
vec3 mapN = splatNor.xyz * 2.0 - 1.0;`,
      );
  };
  return mat;
}
