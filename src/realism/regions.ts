import * as THREE from 'three/webgpu';
import { texture, vec2, float } from 'three/tsl';
import { fbm } from '../world/noise';

/**
 * The valley's outer ring holds four biomes, one to each side, past the woods round the village:
 * snowy mountains to the north (-z), desert dunes to the east (+x), a marsh basin to the west (-x)
 * and dead woods to the south (+z). Borders wander with noise and blend over ~20 m.
 */
export type Biome = { alpine: number; desert: number; marsh: number; deadwood: number };
export type BiomeName = keyof Biome;

/** Where the ring starts and is fully in (m from the centre). */
const RING: [number, number] = [150, 200];
const CENTRES: Record<BiomeName, number> = { desert: 0, deadwood: Math.PI / 2, marsh: Math.PI, alpine: -Math.PI / 2 };
/** Height of the marsh's open water (m, same space as the valley's heights). */
export const MARSH_WATER = 3.2;

const smooth = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function biomeAt(x: number, z: number): Biome {
  const ring = smooth(Math.hypot(x, z), RING[0], RING[1]);
  const th = Math.atan2(z, x) + fbm(x * 0.006 + 3, z * 0.006 - 5, 2) * 0.6;
  const out = {} as Biome;
  for (const [name, c] of Object.entries(CENTRES) as [BiomeName, number][]) out[name] = ring * smooth(Math.cos(th - c), Math.cos(0.95), Math.cos(0.6));
  return out;
}

/** The biome with the most weight here, or null in the green valley. */
export function biomeNameAt(x: number, z: number): BiomeName | null {
  const b = biomeAt(x, z);
  let best: BiomeName | null = null;
  let w = 0.5;
  for (const k of Object.keys(b) as BiomeName[]) if (b[k] > w) (best = k), (w = b[k]);
  return best;
}

/** Reshapes the valley's land per biome: mountains, dunes, a flat wet basin, and the dead woods' low rises. */
export function biomeHeight(x: number, z: number, h: number, b = biomeAt(x, z)) {
  const d = Math.hypot(x, z);
  const ridge = 1 - Math.abs(fbm(x * 0.008 + 11, z * 0.008 + 4, 4));
  const mountain = Math.max(0, d - 140) * (0.22 + ridge * 0.3);
  const dunes = Math.sin(x * 0.045 + fbm(x * 0.01, z * 0.01, 2) * 4) * 2.2 + fbm(x * 0.03, z * 0.03, 2) * 1.5;
  let y = h + b.alpine * mountain + b.desert * (dunes - (h - 4) * 0.5);
  // the marsh: flattened to just round the water, islands and channels from noise
  const marshFloor = MARSH_WATER - 0.35 + fbm(x * 0.05 + 7, z * 0.05, 3) * 1.1;
  y = y + (marshFloor - y) * smooth(b.marsh, 0.25, 0.75);
  return y;
}

/**
 * Baked biome weights over [-extent, extent]² for shaders: r alpine, g desert, b marsh, a deadwood.
 * `woods` (0..1 over the same square) goes in a second map, for leaf litter under trees.
 */
export function biomeTextures(extent: number, woods: (x: number, z: number) => number, N = 256) {
  const data = new Uint8Array(N * N * 4);
  const litter = new Uint8Array(N * N * 4);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = -extent + ((i + 0.5) / N) * extent * 2;
      const z = -extent + ((j + 0.5) / N) * extent * 2;
      const b = biomeAt(x, z);
      const k = (j * N + i) * 4;
      data[k] = b.alpine * 255;
      data[k + 1] = b.desert * 255;
      data[k + 2] = b.marsh * 255;
      data[k + 3] = b.deadwood * 255;
      litter[k] = Math.min(1, woods(x, z)) * 255;
      litter[k + 3] = 255;
    }
  const mk = (d: Uint8Array) => {
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  const tex = mk(data);
  const woodsTex = mk(litter);
  const at = (xz: THREE.Node<'vec2'>) => xz.add(vec2(extent, extent)).div(extent * 2);
  return {
    tex,
    woodsTex,
    /** biome weights at world xz (vec4: alpine, desert, marsh, deadwood) */
    sample: (xz: THREE.Node<'vec2'>) => texture(tex, at(xz)).level(float(0)),
    woods: (xz: THREE.Node<'vec2'>) => texture(woodsTex, at(xz)).level(float(0)).r,
  };
}
