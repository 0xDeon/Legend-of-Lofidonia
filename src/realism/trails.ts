import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

/** Share of a print left after each second: about half after 20 s, gone after a minute and a half. */
const FADE = 0.97;
const RECENTRE = 8;

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Footprints and hoof trails pressed into deep snow: a field round the player (`size` cells across
 * `extent` metres either side) of how deep the snow is trodden, 0..1, handed to the ground shader as
 * a texture. Prints slowly fill back in. The field follows its focus in whole cells, so the prints
 * stay put in the world; a jump further than the field clears it.
 */
export function createTrails(size = 256, extent = 32) {
  const n = size;
  const cell = (extent * 2) / n;
  let field = new Float32Array(n * n);
  const half = new Uint16Array(n * n);
  const texture = new THREE.DataTexture(half, n, n, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const centre = uniform(new THREE.Vector2());
  let dirty = false;
  let sinceUpload = 0;
  let sinceFade = 0;

  const cellOf = (x: number, z: number) => [(x - centre.value.x + extent) / cell - 0.5, (z - centre.value.y + extent) / cell - 0.5];

  const upload = () => {
    for (let k = 0; k < n * n; k++) half[k] = THREE.DataUtils.toHalfFloat(field[k]);
    texture.needsUpdate = true;
    dirty = false;
    sinceUpload = 0;
  };

  return {
    texture,
    centre,
    extent,
    size,
    /** Press a print of radius `r` (m) into the snow at a world point. */
    stamp(x: number, z: number, r: number) {
      const [ci, cj] = cellOf(x, z);
      const edge = r + cell * 0.5;
      const R = Math.ceil(edge / cell);
      for (let dj = -R; dj <= R; dj++)
        for (let di = -R; di <= R; di++) {
          const i = Math.round(ci) + di;
          const j = Math.round(cj) + dj;
          // never the outermost cells: the texture clamps to them across the whole map
          if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) continue;
          const d = Math.hypot(i - ci, j - cj) * cell;
          const v = smooth(edge, r, d);
          const k = j * n + i;
          if (v > field[k]) (field[k] = v), (dirty = true);
        }
    },
    /** How deep the snow is trodden at a world point, 0..1. */
    depthAt(x: number, z: number) {
      const [fi, fj] = cellOf(x, z);
      const i = Math.floor(fi);
      const j = Math.floor(fj);
      if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return 0;
      const u = fi - i;
      const v = fj - j;
      const k = j * n + i;
      return (field[k] * (1 - u) + field[k + 1] * u) * (1 - v) + (field[k + n] * (1 - u) + field[k + n + 1] * u) * v;
    },
    update(dt: number, follow: THREE.Vector3) {
      const dx = Math.round((follow.x - centre.value.x) / cell);
      const dz = Math.round((follow.z - centre.value.y) / cell);
      if (Math.hypot(dx, dz) * cell > RECENTRE) {
        const out = new Float32Array(n * n);
        if (Math.abs(dx) < n && Math.abs(dz) < n)
          for (let j = Math.max(0, -dz); j < Math.min(n, n - dz); j++)
            for (let i = Math.max(0, -dx); i < Math.min(n, n - dx); i++) out[j * n + i] = field[(j + dz) * n + i + dx];
        for (let k = 0; k < n; k++) out[k] = out[(n - 1) * n + k] = out[k * n] = out[k * n + n - 1] = 0;
        field = out;
        centre.value.x += dx * cell;
        centre.value.y += dz * cell;
        // at once: the shader reads the field against the new centre from this frame on
        upload();
      }
      sinceFade += dt;
      if (sinceFade >= 0.5) {
        const f = Math.pow(FADE, sinceFade);
        let any = false;
        for (let k = 0; k < n * n; k++) if (field[k] > 0) (field[k] = field[k] < 0.01 ? 0 : field[k] * f), (any = true);
        sinceFade = 0;
        dirty ||= any;
      }
      sinceUpload += dt;
      if (dirty && sinceUpload >= 0.1) upload();
    },
  };
}
