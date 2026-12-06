import * as THREE from 'three/webgpu';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

/** Poly Haven CC0 skies in public/realism (fetched by tools/fetch_realism.mjs). */
export const SKIES = {
  golden: 'belfast_sunset_puresky',
  day: 'kloofendal_48d_partly_cloudy_puresky',
  forest: 'grasslands_sunset',
} as const;

/**
 * Loads an HDR sky and finds its sun: the brightest texel gives the light direction (so shadows agree
 * with the sky) and the texels round it give the light colour, normalised to its brightest channel.
 * `minSunY` lifts a sun sitting on the horizon so long shadows still land on the ground.
 */
export async function loadSky(name: string, opts: { base?: string; minSunY?: number } = {}) {
  const loader = new HDRLoader().setDataType(THREE.FloatType);
  const hdr = await loader.loadAsync(`${opts.base ?? '/realism'}/${name}.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  let best = 0;
  let bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
    if (l > best) (best = l), (bi = i);
  }
  const u = ((bi % width) + 0.5) / width;
  const v = 1 - (Math.floor(bi / width) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2;
  const theta = (v - 0.5) * Math.PI;
  const sunDir = new THREE.Vector3(Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)).normalize();
  sunDir.y = Math.max(sunDir.y, opts.minSunY ?? 0.07);
  sunDir.normalize();
  const sum = [0, 0, 0];
  const cx = bi % width;
  const cy = Math.floor(bi / width);
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const j = (Math.min(height - 1, Math.max(0, cy + y)) * width + ((cx + x + width) % width)) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[j + c];
    }
  const top = Math.max(...sum);
  const sunColor = new THREE.Color(sum[0] / top, sum[1] / top, sum[2] / top);
  return { hdr, sunDir, sunColor };
}

/**
 * A box-averaged half-float copy of the sky, `f` times smaller each way, to light the scene from: the
 * environment's prefiltered maps are built from it far faster than from the full-size photograph,
 * which can stay as the visible background.
 */
export function shrinkSky(hdr: THREE.Texture, f = 4) {
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  const w = Math.max(1, Math.floor(width / f));
  const h = Math.max(1, Math.floor(height / f));
  const out = new Uint16Array(w * h * 4);
  const n = f * f;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const s = [0, 0, 0, 0];
      for (let dy = 0; dy < f; dy++)
        for (let dx = 0; dx < f; dx++) {
          const j = ((y * f + dy) * width + x * f + dx) * 4;
          for (let c = 0; c < 4; c++) s[c] += data[j + c];
        }
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = THREE.DataUtils.toHalfFloat(s[c] / n);
    }
  const small = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  small.mapping = THREE.EquirectangularReflectionMapping;
  small.magFilter = small.minFilter = THREE.LinearFilter;
  small.flipY = hdr.flipY;
  small.needsUpdate = true;
  return small;
}
