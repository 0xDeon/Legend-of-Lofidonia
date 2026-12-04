import * as THREE from 'three/webgpu';

const RES = 512;
const ROWS_PER_FRAME = 4;
/** Frames between texture uploads: the shadows creep slowly, a 1 MB upload every frame is waste. */
const UPLOAD_EVERY = 4;
const MAX_DIST = 260;

/**
 * Baked lighting for the landscape, sampled by the terrain and grass shaders:
 * R = cast shadow from the terrain itself toward the sun (or moon), recomputed a few rows per frame
 * so ridges throw long shadows across valleys as the day turns; G = ambient occlusion from the
 * surrounding horizon, so gullies and valley floors sit darker than open ridges.
 */
export function createTerrainLight(worldHalf: number, heightAt: (x: number, z: number) => number) {
  const cell = (worldHalf * 2) / RES;
  const h = new Float32Array(RES * RES);
  let maxH = -Infinity;
  for (let j = 0; j < RES; j++)
    for (let i = 0; i < RES; i++) {
      const v = heightAt(-worldHalf + (i + 0.5) * cell, -worldHalf + (j + 0.5) * cell);
      h[j * RES + i] = v;
      maxH = Math.max(maxH, v);
    }
  const at = (i: number, j: number) => h[Math.min(RES - 1, Math.max(0, j)) * RES + Math.min(RES - 1, Math.max(0, i))];
  const sample = (fx: number, fz: number) => {
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    return (at(i, j) * (1 - tx) + at(i + 1, j) * tx) * (1 - tz) + (at(i, j + 1) * (1 - tx) + at(i + 1, j + 1) * tx) * tz;
  };

  const data = new Uint8Array(RES * RES * 4).fill(255);
  // ambient occlusion: how much of the sky each point sees, from the horizon in 8 directions
  const DIRS = 8;
  const STEPS = [1, 2, 4, 7, 12, 20, 32];
  for (let j = 0; j < RES; j++)
    for (let i = 0; i < RES; i++) {
      const h0 = at(i, j);
      let open = 0;
      for (let d = 0; d < DIRS; d++) {
        const a = (d / DIRS) * Math.PI * 2;
        const dx = Math.cos(a);
        const dz = Math.sin(a);
        let horizon = 0;
        for (const s of STEPS) horizon = Math.max(horizon, (sample(i + dx * s, j + dz * s) - h0) / (s * cell));
        open += 1 - Math.atan(horizon) / (Math.PI / 2);
      }
      data[(j * RES + i) * 4 + 1] = Math.round(Math.pow(open / DIRS, 1.6) * 255);
    }

  const tex = new THREE.DataTexture(data, RES, RES, THREE.RGBAFormat);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;

  const dir = new THREE.Vector3(0, 1, 0);
  let row = 0;
  let frames = 0;

  function shadeRow(j: number) {
    const horiz = Math.hypot(dir.x, dir.z);
    const dx = horiz > 1e-4 ? dir.x / horiz : 0;
    const dz = horiz > 1e-4 ? dir.z / horiz : 0;
    const rise = horiz > 1e-4 ? dir.y / horiz : 100;
    for (let i = 0; i < RES; i++) {
      const h0 = at(i, j) + 0.4;
      let lit = 1;
      let s = 0.75;
      while (s * cell < MAX_DIST) {
        const ray = h0 + s * cell * rise;
        if (ray > maxH) break;
        const diff = ray - sample(i + dx * s, j + dz * s);
        // soft edge: the further the occluder, the wider the penumbra
        lit = Math.min(lit, Math.max(0, Math.min(1, 0.5 + (diff * 3) / (s * cell * 0.25 + 1))));
        if (lit <= 0) break;
        s *= 1.12;
        s += 0.35;
      }
      data[(j * RES + i) * 4] = Math.round(lit * 255);
    }
  }

  return {
    texture: tex,
    /** Unit vector toward the light. Re-shades a band of rows each call. */
    update(lightDir: THREE.Vector3) {
      dir.copy(lightDir);
      for (let k = 0; k < ROWS_PER_FRAME; k++) {
        shadeRow(row);
        row = (row + 1) % RES;
      }
      if (++frames % UPLOAD_EVERY === 0) tex.needsUpdate = true;
    },
    /** Shade the whole map at once (first frame, so there's no visible sweep). */
    prime(lightDir: THREE.Vector3) {
      dir.copy(lightDir);
      for (let j = 0; j < RES; j++) shadeRow(j);
      tex.needsUpdate = true;
    },
  };
}

/** GLSL to read the map: returns vec2(shadow, ao) for a world xz. */
export const TERRAIN_LIGHT_GLSL = (worldHalf: number) => `
uniform sampler2D uTerrainLight;
vec2 terrainLight(vec2 xz) {
  return texture2D(uTerrainLight, (xz + ${worldHalf.toFixed(1)}) / ${(worldHalf * 2).toFixed(1)}).rg;
}`;
