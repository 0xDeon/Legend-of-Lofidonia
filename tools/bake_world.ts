/**
 * Bake the world: heights, ground layers and climate, written to public/world/gen for the game.
 * Run after changing src/world/worldgen.ts:  npm run bake:world
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { CLIMATE, LAYERS, WORLD_HALF, erode, exactHeight, groundAt } from '../src/world/worldgen';
import { GEN, H_MAX, H_MIN } from '../src/world/terrain';

const out = 'public/world/gen';
mkdirSync(out, { recursive: true });
const t0 = performance.now();

// heights on the fine grid
const { hStep, gStep } = GEN;
const N = (WORLD_HALF * 2) / hStep + 1;
const h = new Float32Array(N * N);
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) h[j * N + i] = exactHeight(-WORLD_HALF + i * hStep, -WORLD_HALF + j * hStep);
  if (j % 200 === 0) console.log(`heights ${Math.round((j / N) * 100)}%`);
}
erode(h, N, hStep, WORLD_HALF);
const hq = new Uint16Array(N * N);
for (let k = 0; k < h.length; k++) hq[k] = Math.round(((Math.min(H_MAX, Math.max(H_MIN, h[k])) - H_MIN) / (H_MAX - H_MIN)) * 65535);
writeFileSync(`${out}/height.bin`, Buffer.from(hq.buffer));

// ground layers and climate on the coarser grid
const at = (x: number, z: number) => {
  const fx = Math.min(N - 1.001, Math.max(0, (x + WORLD_HALF) / hStep));
  const fz = Math.min(N - 1.001, Math.max(0, (z + WORLD_HALF) / hStep));
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  const tx = fx - i;
  const tz = fz - j;
  const k = j * N + i;
  return (h[k] * (1 - tx) + h[k + 1] * tx) * (1 - tz) + (h[k + N] * (1 - tx) + h[k + N + 1] * tx) * tz;
};
const M = (WORLD_HALF * 2) / gStep + 1;
const ground = new Uint8Array(M * M * LAYERS.length);
const climate = new Uint8Array(M * M * CLIMATE.length);
for (let j = 0; j < M; j++) {
  for (let i = 0; i < M; i++) {
    const x = -WORLD_HALF + i * gStep;
    const z = -WORLD_HALF + j * gStep;
    const y = at(x, z);
    const slope = Math.hypot(at(x + 1, z) - at(x - 1, z), at(x, z + 1) - at(x, z - 1)) / 2;
    const g = groundAt(x, z, y, slope);
    const k = j * M + i;
    g.layers.forEach((v, c) => (ground[k * LAYERS.length + c] = Math.round(v * 255)));
    CLIMATE.forEach((name, c) => (climate[k * CLIMATE.length + c] = Math.round(Math.min(1, Math.max(0, g.climate[name])) * 255)));
  }
  if (j % 100 === 0) console.log(`ground ${Math.round((j / M) * 100)}%`);
}
writeFileSync(`${out}/ground.bin`, Buffer.from(ground.buffer));
writeFileSync(`${out}/climate.bin`, Buffer.from(climate.buffer));
console.log(`baked ${N}x${N} heights, ${M}x${M} ground/climate in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
