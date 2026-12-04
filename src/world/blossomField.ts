/** The Blossom Fields: east of the village, flat lush ground given over to fields of flowers. */
export const BLOSSOM = { x: 130, z: 100, r: 78 };

/**
 * Plots inside the Blossom Fields given over to the realism flower fields and the cherry grove; the
 * shader-drawn flowers stay out of them and the grass is kept short there. `ground` tints the soil.
 */
export const BLOSSOM_PLOTS: { kind: 'lily' | 'whiteRose' | 'redRose' | 'cherry'; x: number; z: number; r: number; ground: [number, number, number] }[] = [
  { kind: 'lily', x: 92, z: 128, r: 20, ground: [0.5, 0.52, 0.45] },
  { kind: 'whiteRose', x: 164, z: 66, r: 17, ground: [0.5, 0.48, 0.42] },
  { kind: 'redRose', x: 166, z: 130, r: 17, ground: [0.28, 0.03, 0.03] },
  { kind: 'cherry', x: 102, z: 62, r: 24, ground: [0.5, 0.45, 0.45] },
];

/** Value noise shared by the grass, the flowers and the ground, so they agree on where each field lies. */
export const GNOISE_GLSL = `
float gHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), f.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), f.x), f.y);
}`;

/**
 * Which field a spot lies in (one-hot: red spider lilies, white flowers, pink cosmos) and, in .w, how
 * thickly flowers grow there. Needs gNoise from the grass shader. `jit` blurs the borders per flower.
 */
export const BLOSSOM_GLSL = `
const vec3 uBlossom = vec3(${BLOSSOM.x.toFixed(1)}, ${BLOSSOM.z.toFixed(1)}, ${BLOSSOM.r.toFixed(1)});
vec4 blossomAt(vec2 p, vec3 jit) {
  float zone = smoothstep(uBlossom.z, uBlossom.z * 0.7, length(p - uBlossom.xy));
  if (zone <= 0.0) return vec4(0.0);
  vec3 w = vec3(gNoise(p * 0.035 + 1.0), gNoise(p * 0.035 + 40.0), gNoise(p * 0.035 + 90.0)) + jit;
  float m = max(w.x, max(w.y, w.z));
  vec3 pick = step(m - 1e-5, w);
  pick /= max(1.0, pick.x + pick.y + pick.z);
  float thick = smoothstep(0.22, 0.42, gNoise(p * 0.06 + 13.0) * 0.75 + gNoise(p * 0.3) * 0.25);
  return vec4(pick, zone * thick);
}
vec3 blossomTint(vec3 pick) {
  return pick.x * vec3(0.6, 0.03, 0.03) + pick.y * vec3(0.82, 0.82, 0.78) + pick.z * vec3(0.9, 0.48, 0.64);
}`;

/** For the ground: far from the camera, where the grass and flowers end, paint the fields on the land. */
export const BLOSSOM_GROUND_GLSL = `
{
  float zoneG = smoothstep(uBlossom.z, uBlossom.z * 0.7, length(p - uBlossom.xy));
  if (zoneG > 0.0) {
    vec4 bloomG = blossomAt(p, vec3(0.0));
    float farG = smoothstep(18.0, 34.0, length(p - cameraPosition.xz));
    vec3 meadowG = vec3(0.12, 0.2, 0.055) * mix(0.85, 1.15, gNoise(p * 0.2));
    splatDiff = mix(splatDiff, meadowG, zoneG * farG * 0.8);
    // speckled, not painted: flower heads among green, thinning toward the field's edge
    float headsG = step(1.0 - bloomG.w * 0.75, gNoise(p * 2.7 + 5.0) * 0.6 + gNoise(p * 8.0) * 0.4);
    splatDiff = mix(splatDiff, blossomTint(bloomG.xyz) * mix(0.55, 0.75, gNoise(p * 0.9)), headsG * farG * 0.9);
  }
}`;
