import { CLIMATE, LAYERS, WORLD_HALF, exactHeight, groundAt, type Climate } from './worldgen';

export { HUB_HEIGHT, HUB_RADIUS, WATER_LEVEL, WORLD_HALF } from './worldgen';

/** Baked grids (see tools/bake_world.ts): heights every hStep metres, ground and climate every gStep. */
export const GEN = { hStep: 1, gStep: 2 };
export const H_MIN = -60;
export const H_MAX = 240;
const N = (WORLD_HALF * 2) / GEN.hStep + 1;
const M = (WORLD_HALF * 2) / GEN.gStep + 1;

let heights: Float32Array | null = null;
let ground: Uint8Array | null = null;
let climate: Uint8Array | null = null;
let trail: Uint8Array | null = null;

/** Fetch the baked world. Until it has loaded, every query falls back to the (slow) generator. */
export async function loadWorld(base = '/world/gen') {
  if (heights) return;
  const get = async (f: string) => new Uint8Array(await (await fetch(`${base}/${f}`)).arrayBuffer());
  const [h, g, c, t] = await Promise.all([get('height.bin'), get('ground.bin'), get('climate.bin'), get('trail.bin')]);
  const q = new Uint16Array(h.buffer, h.byteOffset, h.byteLength / 2);
  const out = new Float32Array(q.length);
  for (let k = 0; k < q.length; k++) out[k] = H_MIN + (q[k] / 65535) * (H_MAX - H_MIN);
  heights = out;
  ground = g;
  climate = c;
  trail = t;
}

export const worldLoaded = () => heights !== null;

function lerp2(get: (k: number) => number, size: number, step: number, x: number, z: number) {
  const fx = Math.min(size - 1.001, Math.max(0, (x + WORLD_HALF) / step));
  const fz = Math.min(size - 1.001, Math.max(0, (z + WORLD_HALF) / step));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * size + i;
  return (get(k) * (1 - tx) + get(k + 1) * tx) * (1 - tz) + (get(k + size) * (1 - tx) + get(k + size + 1) * tx) * tz;
}

let heightOverride: ((x: number, z: number) => number) | null = null;
/** Replace the land's height everywhere (the realism valley world), or null for the baked world. */
export function setHeightOverride(fn: ((x: number, z: number) => number) | null) {
  heightOverride = fn;
}

export function heightAt(x: number, z: number): number {
  if (heightOverride) return heightOverride(x, z);
  const g = heights;
  if (!g) return exactHeight(x, z);
  return lerp2((k) => g[k], N, GEN.hStep, x, z);
}

export function slopeAt(x: number, z: number): number {
  const e = 1;
  const dx = heightAt(x + e, z) - heightAt(x - e, z);
  const dz = heightAt(x, z + e) - heightAt(x, z - e);
  return Math.hypot(dx, dz) / (2 * e);
}

/** Climate (snow, rain, sun, desert, marsh, forest, dry, grass), 0..1 each. */
export function climateAt(x: number, z: number): Climate {
  const c = climate;
  if (!c) return groundAt(x, z, heightAt(x, z), slopeAt(x, z)).climate;
  const n = CLIMATE.length;
  const out = {} as Climate;
  CLIMATE.forEach((name, ch) => (out[name] = lerp2((k) => c[k * n + ch], M, GEN.gStep, x, z) / 255));
  return out;
}

/** Ground layer weights in LAYERS order. */
export function layersAt(x: number, z: number): number[] {
  const g = ground;
  if (!g) return groundAt(x, z, heightAt(x, z), slopeAt(x, z)).layers;
  const n = LAYERS.length;
  return LAYERS.map((_, ch) => lerp2((k) => g[k * n + ch], M, GEN.gStep, x, z) / 255);
}

/** Distance (m) to the nearest trail centreline, up to 25.5 m. */
export function trailDistanceAt(x: number, z: number): number {
  const t = trail;
  if (!t) return 25.5;
  return lerp2((k) => t[k], M, GEN.gStep, x, z) / 10;
}

/** Raw baked grids, for building GPU textures. Null until loadWorld() has finished. */
export function bakedGrids() {
  return heights && ground && climate && trail ? { heights, ground, climate, trail, N, M } : null;
}
