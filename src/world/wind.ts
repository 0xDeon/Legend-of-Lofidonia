import * as THREE from 'three';

/** Shared wind state: direction (xz), strength and time, read by every swaying material. */
export const wind = {
  time: { value: 0 },
  dir: { value: new THREE.Vector2(0.8, 0.6).normalize() },
  strength: { value: 1 },
};

const WIND_GLSL = `
uniform float uWindTime;
uniform vec2 uWindDir;
uniform float uWindStrength;
vec2 windOffset(vec3 wp, float flex) {
  float gust = sin(dot(wp.xz, uWindDir) * 0.08 - uWindTime * 1.6) * 0.5 + 0.5;
  float flutter = sin(wp.x * 1.7 + uWindTime * 4.3) * 0.25 + sin(wp.z * 2.3 + uWindTime * 3.1) * 0.2;
  return uWindDir * (gust * 0.9 + flutter) * flex * uWindStrength;
}`;

/**
 * Make an (instanced) material sway with the wind. Bend grows with local height above `pivotY`
 * (object space, scaled by 1/height) so roots stay planted.
 */
export function applyWind(mat: THREE.Material, height: number, amount: number, pivotY = 0) {
  if (mat.userData.wind) return;
  mat.userData.wind = true;
  const prev = mat.onBeforeCompile;
  const prevKey = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    shader.uniforms.uWindTime = wind.time;
    shader.uniforms.uWindDir = wind.dir;
    shader.uniforms.uWindStrength = wind.strength;
    shader.uniforms.uWindFlex = { value: new THREE.Vector3(height, amount, pivotY) };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WIND_GLSL}\nuniform vec3 uWindFlex;`)
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  float flex = clamp((position.y - uWindFlex.z) / uWindFlex.x, 0.0, 1.0);
  flex = flex * flex * uWindFlex.y;
  #ifdef USE_INSTANCING
    vec3 wp = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
    mat3 inv = inverse(mat3(instanceMatrix));
  #else
    vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
    mat3 inv = mat3(1.0);
  #endif
  vec2 o = windOffset(wp, flex);
  transformed += inv * vec3(o.x, -dot(o, o) * 0.25, o.y);
}`,
      );
  };
  // amounts are uniforms, so every swaying plant shares one compiled program
  mat.customProgramCacheKey = () => `${prevKey()}|wind`;
}
