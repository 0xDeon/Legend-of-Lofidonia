import * as THREE from 'three';
import { rng } from './noise';
import { applyWind } from './wind';

const CHUNK = 14;
const RADIUS = 3; // chunks around the player in each direction -> 7x7
const PER_CHUNK = 720;

function bladeGeometry(): THREE.BufferGeometry {
  const segs = 3;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const w = 0.045 * (1 - t * 0.85);
    const bend = t * t * 0.12;
    pos.push(-w, t, bend, w, t, bend);
    uv.push(0, t, 1, t);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Dense swaying grass in chunks around the player. `ok(x, z)` returns 0..1 density; `heightAt` places blades.
 */
export function createGrass(heightAt: (x: number, z: number) => number, ok: (x: number, z: number) => number) {
  const geo = bladeGeometry();
  const mat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, side: THREE.DoubleSide });
  applyWind(mat, 1, 0.55);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    prev(shader, r);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vGrassT;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvGrassT = uv.y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vGrassT;')
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\ndiffuseColor.rgb *= mix(vec3(0.32, 0.4, 0.18), vec3(1.0), smoothstep(0.0, 1.0, vGrassT));',
      );
  };
  const n = (RADIUS * 2 + 1) ** 2 * PER_CHUNK;
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  const SLOTS = (RADIUS * 2 + 1) ** 2;
  type Chunk = { mats: Float32Array; cols: Float32Array };
  const cache = new Map<string, Chunk>();
  const slotOf = new Map<string, number>();
  const free: number[] = [];
  for (let i = SLOTS - 1; i >= 0; i--) free.push(i);
  const queue: [number, number][] = [];
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0).setPosition(0, -1000, 0);
  for (let i = 0; i < n; i++) mesh.setMatrixAt(i, hidden);

  function build(gx: number, gz: number): Chunk {
    const mats = new Float32Array(PER_CHUNK * 16);
    const cols = new Float32Array(PER_CHUNK * 3);
    const r = rng((gx * 73856093) ^ (gz * 19349663));
    for (let b = 0; b < PER_CHUNK; b++) {
      const x = (gx + r()) * CHUNK;
      const z = (gz + r()) * CHUNK;
      const keep = r() < ok(x, z);
      const h = 0.35 + r() * 0.55;
      q.setFromAxisAngle(up, r() * Math.PI * 2);
      const w = 1 + r() * 0.6;
      if (keep) m.compose(p.set(x, heightAt(x, z) - 0.02, z), q, sc.set(w, h, 1));
      else m.copy(hidden);
      m.toArray(mats, b * 16);
      c.setHSL(0.22 + r() * 0.06, 0.45 + r() * 0.2, 0.32 + r() * 0.12);
      c.toArray(cols, b * 3);
    }
    return { mats, cols };
  }

  function place(key: string, gx: number, gz: number) {
    let ch = cache.get(key);
    if (!ch) {
      ch = build(gx, gz);
      cache.set(key, ch);
      if (cache.size > 160) cache.delete(cache.keys().next().value!);
    }
    const slot = free.pop()!;
    slotOf.set(key, slot);
    const im = mesh.instanceMatrix;
    (im.array as Float32Array).set(ch.mats, slot * PER_CHUNK * 16);
    im.addUpdateRange(slot * PER_CHUNK * 16, PER_CHUNK * 16);
    im.needsUpdate = true;
    const ic = mesh.instanceColor!;
    (ic.array as Float32Array).set(ch.cols, slot * PER_CHUNK * 3);
    ic.addUpdateRange(slot * PER_CHUNK * 3, PER_CHUNK * 3);
    ic.needsUpdate = true;
  }

  let cx = Number.NaN;
  let cz = Number.NaN;

  return {
    mesh,
    update(pos: THREE.Vector3) {
      const ncx = Math.floor(pos.x / CHUNK);
      const ncz = Math.floor(pos.z / CHUNK);
      if (ncx !== cx || ncz !== cz) {
        cx = ncx;
        cz = ncz;
        const want = new Set<string>();
        queue.length = 0;
        for (let i = -RADIUS; i <= RADIUS; i++)
          for (let j = -RADIUS; j <= RADIUS; j++) {
            const key = `${cx + i},${cz + j}`;
            want.add(key);
            if (!slotOf.has(key)) queue.push([cx + i, cz + j]);
          }
        for (const [key, slot] of slotOf) {
          if (want.has(key)) continue;
          slotOf.delete(key);
          free.push(slot);
        }
        // nearest chunks first
        queue.sort((a, b) => Math.hypot(b[0] - cx, b[1] - cz) - Math.hypot(a[0] - cx, a[1] - cz));
      }
      const t0 = performance.now();
      while (queue.length && (performance.now() - t0 < 3 || slotOf.size < 9)) {
        const [gx, gz] = queue.pop()!;
        place(`${gx},${gz}`, gx, gz);
      }
    },
  };
}
