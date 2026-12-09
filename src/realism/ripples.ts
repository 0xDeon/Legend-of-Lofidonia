import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';

const RATE = 30;
/** Wave speed squared, in cells per step: about 1.5 m/s at 30 steps a second on a 0.25 m grid. */
const C2 = 0.035;
const DAMP = 0.985;
const RECENTRE = 8;

/**
 * Ripples on still water: a height field round the focus (`size` cells across `extent` metres either
 * side), stepped on the CPU as a damped wave and handed to the water shader as a texture. Drops make
 * rings that spread and die away; a body moving through drags a wake behind it. The field follows its
 * focus in whole cells, so the ripples stay put in the world; a jump further than the field clears it.
 */
export function createRipples(size = 256, extent = 64) {
  const n = size;
  const cell = (extent * 2) / n;
  let cur = new Float32Array(n * n);
  let prev = new Float32Array(n * n);
  let next = new Float32Array(n * n);
  const half = new Uint16Array(n * n);
  const texture = new THREE.DataTexture(half, n, n, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  const centre = uniform(new THREE.Vector2());
  let acc = 0;
  let live = 0;

  const cellOf = (x: number, z: number) => [(x - centre.value.x + extent) / cell - 0.5, (z - centre.value.y + extent) / cell - 0.5];

  const shift = (a: Float32Array, dx: number, dz: number) => {
    const out = new Float32Array(n * n);
    for (let j = 0; j < n; j++) {
      const sj = j + dz;
      if (sj < 0 || sj >= n) continue;
      for (let i = 0; i < n; i++) {
        const si = i + dx;
        if (si >= 0 && si < n) out[j * n + i] = a[sj * n + si];
      }
    }
    return out;
  };

  const step = () => {
    for (let j = 1; j < n - 1; j++)
      for (let i = 1; i < n - 1; i++) {
        const k = j * n + i;
        const c = cur[k];
        next[k] = (2 * c - prev[k] + C2 * (cur[k - 1] + cur[k + 1] + cur[k - n] + cur[k + n] - 4 * c)) * DAMP;
      }
    const t = prev;
    prev = cur;
    cur = next;
    next = t;
  };

  return {
    texture,
    centre,
    extent,
    /** Disturb the water at a world point; `strength` is the height (m) pushed up at its middle. */
    addDrop(x: number, z: number, strength: number) {
      const [ci, cj] = cellOf(x, z);
      const R = 2;
      for (let dj = -R; dj <= R; dj++)
        for (let di = -R; di <= R; di++) {
          const i = Math.round(ci) + di;
          const j = Math.round(cj) + dj;
          if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) continue;
          const d2 = (i - ci) ** 2 + (j - cj) ** 2;
          cur[j * n + i] += strength * Math.exp(-d2 / (R * 0.6) ** 2);
        }
      live = 10;
    },
    /** Height (m) of the ripples at a world point, 0 outside the field. */
    heightAt(x: number, z: number) {
      const [fi, fj] = cellOf(x, z);
      const i = Math.floor(fi);
      const j = Math.floor(fj);
      if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return 0;
      const u = fi - i;
      const v = fj - j;
      const k = j * n + i;
      return (cur[k] * (1 - u) + cur[k + 1] * u) * (1 - v) + (cur[k + n] * (1 - u) + cur[k + n + 1] * u) * v;
    },
    update(dt: number, follow: THREE.Vector3) {
      const dx = Math.round((follow.x - centre.value.x) / cell);
      const dz = Math.round((follow.z - centre.value.y) / cell);
      if (Math.hypot(dx, dz) * cell > RECENTRE) {
        if (Math.abs(dx) >= n || Math.abs(dz) >= n) {
          cur.fill(0);
          prev.fill(0);
        } else {
          cur = shift(cur, dx, dz);
          prev = shift(prev, dx, dz);
        }
        centre.value.x += dx * cell;
        centre.value.y += dz * cell;
        live = Math.max(live, 1 / RATE);
      }
      if (live <= 0) return;
      acc = Math.min(acc + dt, 3 / RATE);
      if (acc < 1 / RATE) return;
      while (acc >= 1 / RATE) {
        acc -= 1 / RATE;
        step();
        live -= 1 / RATE;
      }
      // long since still: let what little is left go flat
      if (live <= 0) cur.fill(0), prev.fill(0);
      for (let k = 0; k < n * n; k++) half[k] = THREE.DataUtils.toHalfFloat(cur[k]);
      texture.needsUpdate = true;
    },
  };
}

/** Droplets thrown up where something runs through water: small bright flecks arcing back down. */
export function createSplashes() {
  const N = 160;
  const mat = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(0.75, 0.82, 0.85), transparent: true, opacity: 0.75, depthWrite: false });
  const mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.025, 0), mat, N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.name = 'splashes';
  const ps = Array.from({ length: N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, floor: 0 }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  for (let i = 0; i < N; i++) mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
  let next = 0;
  const rand = (a: number, b: number) => a + Math.random() * (b - a);
  return {
    mesh,
    /** Throw `count` droplets up from the water at (x, y, z), harder the faster `speed` (m/s). */
    burst(x: number, y: number, z: number, speed: number, count: number) {
      for (let k = 0; k < count; k++) {
        const p = ps[next++ % N];
        const a = rand(0, Math.PI * 2);
        const out = rand(0.3, 1) * speed * 0.25;
        p.p.set(x + Math.cos(a) * 0.3, y + 0.05, z + Math.sin(a) * 0.3);
        p.v.set(Math.cos(a) * out, rand(1.2, 2.4) * Math.min(1.6, speed / 5), Math.sin(a) * out);
        p.floor = y;
        p.life = 1.2;
      }
    },
    update(dt: number) {
      ps.forEach((p, i) => {
        if (p.life <= 0) return;
        p.life -= dt;
        p.v.y -= 9.8 * dt;
        p.p.addScaledVector(p.v, dt);
        if (p.p.y < p.floor) p.life = 0;
        mesh.setMatrixAt(i, m.compose(p.p, q, s.setScalar(p.life > 0 ? 1 : 0)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
