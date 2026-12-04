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
