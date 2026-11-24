import * as THREE from 'three';

export type FurOptions = {
  /** Number of shells stacked above the skin. */
  layers?: number;
  /** Fur length in model units (metres for our heroes). */
  length?: number;
  /** Strands per metre. */
  density?: number;
  /** How much the tips droop. */
  droop?: number;
  rootColor?: string;
  tipColor?: string;
};

/**
 * Shell fur: the furry surface is drawn again N times, each copy pushed out along the normal and
 * showing a thinner cross-section of the same strands, so together they read as soft, fluffy fur.
 * Shells are skinned with the body, so the fur follows every animation.
 */
export function addShellFur(skinned: THREE.SkinnedMesh, o: FurOptions = {}) {
  const layers = o.layers ?? 26;
  const shared = {
    uLength: { value: o.length ?? 0.1 },
    uDensity: { value: o.density ?? 170 },
    uDroop: { value: o.droop ?? 0.7 },
    uRoot: { value: new THREE.Color(o.rootColor ?? '#9eaccc') },
    uTip: { value: new THREE.Color(o.tipColor ?? '#ffffff') },
    uTime: { value: 0 },
  };
  const shells: THREE.SkinnedMesh[] = [];
  for (let i = 1; i <= layers; i++) {
    const t = i / layers;
    const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, metalness: 0 });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, shared, { uLayer: { value: t } });
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uLayer, uLength, uDroop, uTime;
varying vec3 vFurBase;`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vFurBase = position;
vec3 furN = normalize(objectNormal);
transformed += furN * uLength * uLayer;
transformed.y -= uLength * uDroop * uLayer * uLayer;
transformed.xz += vec2(sin(uTime * 1.7 + position.y * 9.0), cos(uTime * 1.3 + position.x * 7.0)) * uLength * 0.12 * uLayer * uLayer;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uLayer, uDensity;
uniform vec3 uRoot, uTip;
varying vec3 vFurBase;
float furHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  // nearest strand among neighbouring cells, so strands are round and evenly spread
  vec3 p = vFurBase * uDensity;
  vec3 c = floor(p);
  float best = 9.0;
  float rnd = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
    vec3 cell = c + vec3(x, y, z);
    vec3 jitter = vec3(furHash(cell), furHash(cell + 17.0), furHash(cell + 31.0));
    float d = length(cell + jitter - p);
    if (d < best) { best = d; rnd = furHash(cell + 7.0); }
  }
  float len = 0.55 + rnd * 0.45;
  if (uLayer > len) discard;
  float h = uLayer / len;
  if (best > (1.0 - h) * 0.85 + 0.08) discard;
  diffuseColor.rgb = mix(uRoot, uTip, smoothstep(0.0, 0.9, uLayer)) * (0.9 + rnd * 0.15);
}`,
        );
    };
    mat.customProgramCacheKey = () => 'shellfur';
    const shell = new THREE.SkinnedMesh(skinned.geometry, mat);
    shell.bind(skinned.skeleton, skinned.bindMatrix);
    shell.position.copy(skinned.position);
    shell.quaternion.copy(skinned.quaternion);
    shell.scale.copy(skinned.scale);
    shell.frustumCulled = false;
    shell.castShadow = false;
    shell.receiveShadow = true;
    shell.renderOrder = i;
    skinned.parent?.add(shell);
    shells.push(shell);
  }
  return {
    update(t: number) {
      shared.uTime.value = t;
    },
    dispose() {
      for (const s of shells) {
        s.removeFromParent();
        (s.material as THREE.Material).dispose();
      }
    },
  };
}
