import * as THREE from 'three/webgpu';
import { dot, float, length, mix, screenUV, smoothstep, vec2, vec3, vec4 } from 'three/tsl';
import { film } from 'three/examples/jsm/tsl/display/FilmNode.js';

export type Mood = 'golden' | 'day' | 'forest';

/** Per-mood post settings: bloom (strength, radius, threshold), saturation, vignette floor, grain. */
export const GRADE: Record<Mood, { bloom: [number, number, number]; saturation: number; vignette: number; grain: number; exposure: number }> = {
  golden: { bloom: [0.2, 0.6, 0.72], saturation: 1.02, vignette: 0.7, grain: 0.045, exposure: 0.75 },
  day: { bloom: [0.08, 0.4, 0.9], saturation: 1.12, vignette: 0.8, grain: 0.06, exposure: 0.75 },
  forest: { bloom: [0.08, 0.4, 0.9], saturation: 1.12, vignette: 0.8, grain: 0.06, exposure: 0.68 },
};

/**
 * The realism grade, applied after tone mapping (feed it `renderOutput(color)` and set the pipeline's
 * outputColorTransform to false): split tone (cool shadows, warm highlights), saturation, vignette
 * and film grain.
 */
export function realismGrade(mapped: THREE.Node<'vec4'>, mood: Mood) {
  const g = GRADE[mood];
  const rgb = (mapped as unknown as ReturnType<typeof vec4>).rgb;
  const lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
  const split =
    mood === 'forest'
      ? mix(rgb.mul(vec3(0.8, 0.98, 1.02)), rgb.mul(vec3(1.14, 1.0, 0.76)), smoothstep(0.08, 0.6, lum))
      : mood === 'golden'
        ? mix(rgb.mul(vec3(0.88, 0.97, 1.1)).add(vec3(0.004, 0.007, 0.012)), rgb.mul(vec3(1.1, 1.0, 0.84)), smoothstep(0.08, 0.7, lum))
        : mix(rgb.mul(vec3(0.96, 1.0, 1.05)), rgb.mul(vec3(1.05, 1.0, 0.92)), smoothstep(0.2, 0.8, lum));
  const graded = mix(vec3(dot(split, vec3(0.2126, 0.7152, 0.0722))), split, g.saturation);
  const vig = smoothstep(1.15, 0.35, length(screenUV.sub(0.5).mul(vec2(1.0, 0.8))));
  return film(vec4(graded.mul(mix(g.vignette, 1.0, vig)), 1.0), float(g.grain));
}
