import * as THREE from 'three';
import { rng } from './noise';
import { applyWind } from './wind';

const CHUNK = 16;
const RADIUS = 3; // chunks around the player in each direction -> 7x7
const PER_CHUNK = 1100;

function bladeGeometry(): THREE.BufferGeometry {
  const segs = 4;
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
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const c = new THREE.Color();
  let cx = Number.NaN;
  let cz = Number.NaN;

  function fill(ccx: number, ccz: number) {
    let k = 0;
    for (let i = -RADIUS; i <= RADIUS; i++) {
      for (let j = -RADIUS; j <= RADIUS; j++) {
        const gx = ccx + i;
        const gz = ccz + j;
        const r = rng((gx * 73856093) ^ (gz * 19349663));
        for (let b = 0; b < PER_CHUNK; b++) {
          const x = (gx + r()) * CHUNK;
          const z = (gz + r()) * CHUNK;
          const d = ok(x, z);
          const keep = r() < d;
          const h = 0.35 + r() * 0.55;
          q.setFromAxisAngle(up, r() * Math.PI * 2);
          if (keep) {
            p.set(x, heightAt(x, z) - 0.02, z);
            s.set(1 + r() * 0.6, h, 1);
          } else {
            p.set(0, -1000, 0);
            s.set(0, 0, 0);
          }
          m.compose(p, q, s);
          mesh.setMatrixAt(k, m);
          c.setHSL(0.22 + r() * 0.06, 0.45 + r() * 0.2, 0.32 + r() * 0.12);
          mesh.setColorAt(k, c);
          k++;
        }
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }

  return {
    mesh,
    update(pos: THREE.Vector3) {
      const ncx = Math.floor(pos.x / CHUNK);
      const ncz = Math.floor(pos.z / CHUNK);
      if (ncx !== cx || ncz !== cz) {
        cx = ncx;
        cz = ncz;
        fill(cx, cz);
      }
    },
  };
}
