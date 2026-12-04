import * as THREE from 'three/webgpu';
import { CLIMATE, LAYERS } from './worldgen';
import { WORLD_HALF, bakedGrids } from './terrain';

type WorldTex = { ground: THREE.DataTexture[]; climate: THREE.DataTexture[]; trail: THREE.DataTexture };
let cached: WorldTex | null = null;

/** Split an interleaved byte grid into RGBA textures, four channels each. */
function pack(src: Uint8Array, size: number, channels: number) {
  const out: THREE.DataTexture[] = [];
  for (let t = 0; t < Math.ceil(channels / 4); t++) {
    const data = new Uint8Array(size * size * 4);
    for (let k = 0; k < size * size; k++)
      for (let c = 0; c < 4; c++) {
        const ch = t * 4 + c;
        data[k * 4 + c] = ch < channels ? src[k * channels + ch] : 0;
      }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    out.push(tex);
  }
  return out;
}

/**
 * The baked ground layers (3 textures: LAYERS 0-3, 4-7, 8-11) and climate (2 textures: snow, rain,
 * sun, desert / marsh, forest, dry, grass) as GPU textures over the whole world.
 */
export function worldTextures(): WorldTex {
  if (cached) return cached;
  const g = bakedGrids();
  if (!g) throw new Error('worldTextures() before loadWorld()');
  const trail = new THREE.DataTexture(g.trail, g.M, g.M, THREE.RedFormat);
  trail.magFilter = trail.minFilter = THREE.LinearFilter;
  trail.needsUpdate = true;
  cached = { ground: pack(g.ground, g.M, LAYERS.length), climate: pack(g.climate, g.M, CLIMATE.length), trail };
  return cached;
}

/** Uniforms for WORLD_GLSL. */
export function worldUniforms() {
  const t = worldTextures();
  return {
    uGround0: { value: t.ground[0] },
    uGround1: { value: t.ground[1] },
    uGround2: { value: t.ground[2] },
    uClimate0: { value: t.climate[0] },
    uClimate1: { value: t.climate[1] },
    uTrail: { value: t.trail },
  };
}

/** GLSL: world xz -> texture uv, and climate lookups. */
export const WORLD_GLSL = `
uniform sampler2D uClimate0, uClimate1;
vec2 worldUv(vec2 xz) { return (xz + ${WORLD_HALF.toFixed(1)}) / ${(WORLD_HALF * 2).toFixed(1)}; }
/** snow, rain, sun, desert */
vec4 climateA(vec2 xz) { return texture2D(uClimate0, worldUv(xz)); }
/** marsh, forest, dry, grass */
vec4 climateB(vec2 xz) { return texture2D(uClimate1, worldUv(xz)); }
uniform sampler2D uTrail;
/** metres to the nearest trail centreline (up to 25.5) */
float trailDist(vec2 xz) { return texture2D(uTrail, worldUv(xz)).r * 25.5; }`;
