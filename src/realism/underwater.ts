import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraViewMatrix, cos, exp, float, fract, hash, instanceIndex, length, luminance, max, mix, mx_noise_float, mx_worley_noise_vec2, normalGeometry, normalize,
  normalWorld, positionGeometry, positionLocal, positionWorld, pow, sin, smoothstep, step, texture, time, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { quality, qualityPreset } from '../engine/quality';
import { rng } from '../world/noise';
import { LAKE, riverNear, WATER_Y } from './river';

type F = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
const f = (n: unknown) => n as F;
const v3 = (n: unknown) => n as V3;

/** The wreck's resting place on the lake floor. */
const WRECK = { x: LAKE.x + 1.5, z: LAKE.z - 1, yaw: 0.62 };

// ---------------------------------------------------------------- the water's extent, sampled once

type Grid = { x0: number; z0: number; cell: number; nx: number; nz: number; h: Float32Array };
const DRY = 10;

/**
 * Ground heights over the river's and lake's reach (DRY elsewhere), on the valley ground's own 2 m
 * grid, so the bed laid over it runs parallel to the ground mesh and never dips through it.
 */
function sampleGround(heightAt: (x: number, z: number) => number): Grid {
  const cell = 2;
  const x0 = -246;
  const z0 = -170;
  const nx = Math.ceil((125 - x0) / cell) + 1;
  const nz = Math.ceil((190 - z0) / cell) + 1;
  const h = new Float32Array(nx * nz).fill(DRY);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const x = x0 + i * cell;
      const z = z0 + j * cell;
      const near = Math.hypot(x - LAKE.x, z - LAKE.z) < LAKE.r + 12 || (() => {
        const r = riverNear(x, z);
        return r.d < r.w + 12;
      })();
      if (near) h[j * nx + i] = heightAt(x, z);
    }
  return { x0, z0, cell, nx, nz, h };
}

function groundAt(g: Grid, x: number, z: number) {
  const fx = (x - g.x0) / g.cell;
  const fz = (z - g.z0) / g.cell;
  const i = Math.floor(fx);
  const j = Math.floor(fz);
  if (i < 0 || j < 0 || i >= g.nx - 1 || j >= g.nz - 1) return DRY;
  const tx = fx - i;
  const tz = fz - j;
  const a = g.h[j * g.nx + i];
  const b = g.h[j * g.nx + i + 1];
  const c = g.h[(j + 1) * g.nx + i];
  const d = g.h[(j + 1) * g.nx + i + 1];
  return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
}

// ---------------------------------------------------------------- light under the water

/** Uniforms every underwater material reads. */
const U = {
  /** 0 at night, 1 in full day: scales the caustics. */
  light: uniform(1),
  /** 1 while the camera is under the surface. */
  under: uniform(0),
};

/** Depth below the surface at this fragment. */
const depthHere = () => max(float(WATER_Y).sub(positionWorld.y), 0);

/** Sunlight reaching this depth: red goes first, then green, leaving a blue-green. */
function absorb(col: V3) {
  const d = depthHere();
  const kept = exp(vec3(0.22, 0.075, 0.06).mul(d).negate());
  return v3(col.mul(kept).add(vec3(0.004, 0.018, 0.02).mul(float(1).sub(exp(d.mul(-0.2))))));
}

/** Animated caustic network: two drifting cell patterns, bright along their cell edges. */
function caustics(xz: V2) {
  const t = time.mul(0.5);
  // a slow warp bends the cells so they never tile into neat polygons
  const w = xz.add(vec2(sin(xz.y.mul(0.9).add(t)), cos(xz.x.mul(0.8).sub(t.mul(0.8)))).mul(0.35));
  const a = mx_worley_noise_vec2(vec3(w.mul(1.15), t));
  const b = mx_worley_noise_vec2(vec3(w.mul(1.6).add(vec2(5.2, 1.3)), t.mul(1.13).add(9.0)));
  const ea = float(1).sub(smoothstep(0.0, 0.16, a.y.sub(a.x)));
  const eb = float(1).sub(smoothstep(0.0, 0.16, b.y.sub(b.x)));
  // brighter and dimmer stretches, as the surface's swell focuses the light unevenly
  const patchy = smoothstep(-0.5, 0.6, mx_noise_float(vec3(xz.mul(0.12), t.mul(0.3))));
  return f(pow(ea, 4.0).add(pow(eb, 4.0)).mul(0.1).add(pow(ea.mul(eb), 1.5).mul(1.8)).mul(patchy.mul(0.85).add(0.15)));
}

/** Caustic light on surfaces under the water, strongest facing up and near the surface. */
function causticLight(albedo: V3, strength: number) {
  const d = depthHere();
  const fade = smoothstep(0.05, 1.2, d).mul(exp(d.mul(-0.13)));
  const facing = normalWorld.y.mul(0.65).add(0.35).clamp(0, 1);
  return v3(albedo.mul(vec3(0.85, 1.0, 0.95)).mul(caustics(positionWorld.xz)).mul(fade.mul(facing).mul(U.light).mul(strength)));
}

// ---------------------------------------------------------------- the lake and river bed

/** Silt, sand and algae over the carved bed, with caustics: one mesh following the ground just above it. */
function createBed(g: Grid, withCaustics: boolean) {
  const idx = new Int32Array(g.nx * g.nz).fill(-1);
  const pos: number[] = [];
  const tris: number[] = [];
  const wet = (i: number, j: number) => g.h[j * g.nx + i] < 0.2;
  for (let j = 0; j < g.nz - 1; j++)
    for (let i = 0; i < g.nx - 1; i++) {
      if (!(wet(i, j) || wet(i + 1, j) || wet(i, j + 1) || wet(i + 1, j + 1))) continue;
      const v = [j * g.nx + i, j * g.nx + i + 1, (j + 1) * g.nx + i, (j + 1) * g.nx + i + 1].map((k) => {
        if (idx[k] < 0) {
          idx[k] = pos.length / 3;
          const ii = k % g.nx;
          const jj = (k - ii) / g.nx;
          pos.push(g.x0 + ii * g.cell, Math.min(g.h[k], 2) + 0.07, g.z0 + jj * g.cell);
        }
        return idx[k];
      });
      tris.push(v[0], v[2], v[1], v[1], v[2], v[3]);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(tris);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, roughness: 0.95, metalness: 0 });
  const xz = positionWorld.xz;
  const d = depthHere();
  const n1 = mx_noise_float(vec3(xz.mul(0.13), 0.0));
  const n2 = mx_noise_float(vec3(xz.mul(0.8), 3.0));
  const n3 = mx_noise_float(vec3(xz.mul(5.0), 7.0));
  let col = mix(vec3(0.36, 0.31, 0.21), vec3(0.17, 0.15, 0.1), smoothstep(0.2, 2.4, d));
  col = mix(col, vec3(0.08, 0.075, 0.055), smoothstep(4.0, 9.0, d).mul(0.55));
  col = col.mul(n3.mul(0.18).add(0.9));
  // carpets of algae and moss in drifts, a green fuzz speckled through them
  const flat = smoothstep(0.55, 0.9, normalWorld.y);
  const moss = smoothstep(0.0, 0.4, n1.mul(0.7).add(n2.mul(0.3)).add(flat.mul(0.25)).sub(0.1)).mul(smoothstep(0.15, 0.8, d));
  const green = mix(vec3(0.05, 0.085, 0.022), vec3(0.11, 0.15, 0.04), smoothstep(-0.3, 0.6, n3));
  col = mix(col, green, moss.mul(0.85));
  const albedo = absorb(col);
  mat.colorNode = albedo;
  if (withCaustics) mat.emissiveNode = causticLight(albedo, 1.1);
  mat.opacityNode = smoothstep(0.2, -0.45, positionWorld.y.sub(0.07));
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- fish

/** A low-poly fish 1 m long, nose toward +z; fins carry fin = 1. */
function fishGeometry() {
  const RINGS = 11;
  const SIDES = 8;
  const pos: number[] = [];
  const fin: number[] = [];
  const idx: number[] = [];
  const hh = (t: number) => 0.018 + 0.112 * Math.pow(Math.sin(Math.PI * Math.min(1, Math.pow(t, 0.72))), 0.85);
  // nose tip
  pos.push(0, -0.005, 0.52);
  fin.push(0);
  for (let r = 0; r < RINGS; r++) {
    const t = (r + 1) / RINGS;
    const z = 0.5 - t * 0.82;
    const h = hh(t);
    for (let s = 0; s < SIDES; s++) {
      const a = (s / SIDES) * Math.PI * 2;
      const y = Math.sin(a) * h * (Math.sin(a) < 0 ? 0.92 : 1) - 0.004;
      pos.push(Math.cos(a) * h * 0.5, y, z);
      fin.push(0);
    }
  }
  for (let s = 0; s < SIDES; s++) idx.push(0, 1 + ((s + 1) % SIDES), 1 + s);
  for (let r = 0; r < RINGS - 1; r++)
    for (let s = 0; s < SIDES; s++) {
      const a = 1 + r * SIDES + s;
      const b = 1 + r * SIDES + ((s + 1) % SIDES);
      const c = a + SIDES;
      const d = b + SIDES;
      idx.push(a, b, c, b, d, c);
    }
  // close the tail end
  const last = 1 + (RINGS - 1) * SIDES;
  const capC = pos.length / 3;
  pos.push(0, 0, 0.5 - 0.82);
  fin.push(0);
  for (let s = 0; s < SIDES; s++) idx.push(capC, last + s, last + ((s + 1) % SIDES));
  const tri = (pts: number[][]) => {
    const base = pos.length / 3;
    for (const p of pts) {
      pos.push(p[0], p[1], p[2]);
      fin.push(1);
    }
    idx.push(base, base + 1, base + 2);
  };
  // forked tail
  tri([[0, 0.022, -0.3], [0, 0.14, -0.5], [0, 0, -0.42]]);
  tri([[0, 0.022, -0.3], [0, 0, -0.42], [0, -0.022, -0.3]]);
  tri([[0, -0.022, -0.3], [0, 0, -0.42], [0, -0.13, -0.5]]);
  // dorsal, anal and paired fins
  tri([[0, 0.11, 0.1], [0, 0.19, -0.04], [0, 0.085, -0.12]]);
  tri([[0, -0.07, -0.08], [0, -0.12, -0.18], [0, -0.04, -0.22]]);
  tri([[0.04, -0.03, 0.27], [0.13, -0.07, 0.14], [0.045, -0.05, 0.2]]);
  tri([[-0.04, -0.03, 0.27], [-0.045, -0.05, 0.2], [-0.13, -0.07, 0.14]]);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('fin', new THREE.Float32BufferAttribute(fin, 1));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

type Fish = { x: number; y: number; z: number; vx: number; vy: number; vz: number; size: number; phase: number; ox: number; oy: number; oz: number; seed: number };
type School = { fish: number[]; cx: number; cy: number; cz: number; tx: number; ty: number; tz: number; hx: number; hz: number; hr: number; speed: number; timer: number; scared: number; solo: boolean };

function createFish(g: Grid, counts: { lake: number[]; river: number[]; big: number }) {
  const r = rng(907);
  const depth = (x: number, z: number) => WATER_Y - groundAt(g, x, z);
  const fish: Fish[] = [];
  const kinds: number[] = [];
  const schools: School[] = [];
  const pickWet = (hx: number, hz: number, hr: number, min: number) => {
    for (let k = 0; k < 40; k++) {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * hr;
      const x = hx + Math.cos(a) * d;
      const z = hz + Math.sin(a) * d;
      if (depth(x, z) > min) return { x, z };
    }
    return null;
  };
  const addSchool = (hx: number, hz: number, hr: number, n: number, kind: number, size: number, speed: number) => {
    const at = pickWet(hx, hz, hr, 1.2);
    if (!at) return;
    const gy = groundAt(g, at.x, at.z);
    const s: School = { fish: [], cx: at.x, cy: (gy + WATER_Y) / 2, cz: at.z, tx: at.x, ty: (gy + WATER_Y) / 2, tz: at.z, hx, hz, hr, speed, timer: 0, scared: 0, solo: n === 1 };
    const spread = 0.8 + Math.sqrt(n) * 0.28;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const rad = Math.sqrt(r()) * spread;
      s.fish.push(fish.length);
      fish.push({
        x: s.cx + Math.cos(a) * rad, y: s.cy, z: s.cz + Math.sin(a) * rad, vx: 0, vy: 0, vz: 0,
        size: size * (0.8 + r() * 0.4), phase: r() * 10, ox: Math.cos(a) * rad, oy: (r() - 0.5) * spread * 0.5, oz: Math.sin(a) * rad, seed: r(),
      });
      kinds.push(kind);
    }
    schools.push(s);
  };
  counts.lake.forEach((n, i) => addSchool(LAKE.x, LAKE.z, LAKE.r * 0.8, n, i % 2 === 0 ? 1 : 0, 0.27, 0.7));
  // river schools at pools spread along the course
  const POOLS: [number, number][] = [[86, -112], [66, -55], [50, -12], [44, 8], [36, 34], [10, 125], [-40, 158], [-100, 150], [-160, 120], [-205, 72]];
  counts.river.forEach((n, i) => {
    const [x, z] = POOLS[i % POOLS.length];
    addSchool(x, z, 14, n, i % 3 === 1 ? 1 : 0, 0.2, 0.8);
  });
  for (let i = 0; i < counts.big; i++) addSchool(LAKE.x, LAKE.z, LAKE.r * 0.75, 1, 2, 0.75, 0.45);

  const N = fish.length;
  const geo = fishGeometry();
  const P = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const R = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const K = new THREE.InstancedBufferAttribute(new Float32Array(N * 2), 2);
  for (let i = 0; i < N; i++) K.setXY(i, kinds[i], fish[i].seed);
  geo.setAttribute('fpos', P);
  geo.setAttribute('frot', R);
  geo.setAttribute('fkind', K);
  geo.instanceCount = N;

  const ap = attribute<'vec4'>('fpos', 'vec4');
  const ar = attribute<'vec4'>('frot', 'vec4');
  const ak = attribute<'vec2'>('fkind', 'vec2');
  const gp = positionGeometry;
  const tail = smoothstep(0.25, -0.5, gp.z);
  const wag = sin(ar.z.sub(gp.z.mul(7.0))).mul(ar.w).mul(tail.mul(tail).mul(0.9).add(0.08));
  const rot = (p: V3) => {
    const cp = cos(ar.y);
    const sp = sin(ar.y);
    const cy = cos(ar.x);
    const sy = sin(ar.x);
    const y1 = p.y.mul(cp).add(p.z.mul(sp));
    const z1 = p.z.mul(cp).sub(p.y.mul(sp));
    return vec3(p.x.mul(cy).add(z1.mul(sy)), y1, z1.mul(cy).sub(p.x.mul(sy)));
  };
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = rot(vec3(gp.x.add(wag), gp.y, gp.z).mul(ap.w)).add(ap.xyz);
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(rot(normalGeometry)), 0)).xyz);

  // colour from the body's own coordinates: dark back, pale belly, each kind's markings
  const lp = varying(gp);
  const kind = varying(ak.x);
  const seed = varying(ak.y);
  const isFin = varying(attribute<'float'>('fin', 'float'));
  const up = smoothstep(-0.04, 0.07, lp.y);
  const belly = smoothstep(0.0, -0.08, lp.y);
  const k1 = step(0.5, kind).mul(step(kind, 1.5));
  const k2 = step(1.5, kind);
  const back = mix(mix(vec3(0.07, 0.08, 0.04), vec3(0.04, 0.07, 0.025), k1), vec3(0.1, 0.075, 0.03), k2);
  const side = mix(mix(vec3(0.42, 0.4, 0.31), vec3(0.34, 0.36, 0.08), k1), vec3(0.42, 0.3, 0.1), k2);
  const under = mix(vec3(0.72, 0.7, 0.62), vec3(0.7, 0.66, 0.45), k1.add(k2).min(1));
  let body = mix(mix(side, back, up), under, belly);
  // trout: a rosy lateral band and dark speckles; perch: dark bars; carp: a scale net
  const band = smoothstep(0.035, 0.0, abs(lp.y.add(0.005))).mul(float(1).sub(k1).sub(k2));
  body = mix(body, vec3(0.45, 0.16, 0.13), band.mul(0.45));
  const spots = smoothstep(0.45, 0.6, mx_noise_float(vec3(lp.yz.mul(34.0), seed.mul(50.0)))).mul(float(1).sub(k1).sub(k2)).mul(smoothstep(-0.03, 0.03, lp.y));
  body = mix(body, vec3(0.03, 0.03, 0.02), spots.mul(0.8));
  const bars = smoothstep(0.35, 0.8, sin(lp.z.mul(36.0).add(1.0))).mul(k1).mul(smoothstep(-0.05, 0.03, lp.y)).mul(smoothstep(-0.32, -0.2, lp.z));
  body = mix(body, vec3(0.03, 0.04, 0.015), bars.mul(0.75));
  const scales = abs(sin(lp.z.mul(130.0).add(lp.y.mul(70.0)))).mul(abs(sin(lp.z.mul(130.0).sub(lp.y.mul(70.0))))).mul(k2);
  body = body.mul(float(1).sub(scales.mul(0.25)));
  // an eye
  const eye = smoothstep(0.024, 0.018, length(vec2(lp.y.sub(0.022), lp.z.sub(0.38)))).mul(step(0.012, abs(lp.x)));
  body = mix(body, vec3(0.01, 0.01, 0.01), eye);
  const finCol = mix(mix(body.mul(0.7), vec3(0.32, 0.26, 0.14), 0.5), vec3(0.55, 0.16, 0.04), k1.mul(step(lp.y, 0.05)).mul(0.8));
  const albedo = absorb(v3(mix(body, finCol, isFin)));
  mat.colorNode = albedo;
  mat.roughnessNode = mix(0.32, 0.6, up.add(isFin).min(1));
  mat.metalnessNode = float(1).sub(up).mul(float(1).sub(isFin)).mul(0.35);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;

  const sep = 0.35;
  function update(dt: number, t: number, threat: THREE.Vector3) {
    for (const s of schools) {
      s.timer -= dt;
      s.scared = Math.max(0, s.scared - dt * 0.4);
      const tdx = threat.x - s.cx;
      const tdz = threat.z - s.cz;
      const tdy = threat.y - s.cy;
      const td = Math.hypot(tdx, tdy, tdz);
      if (td < 7 && threat.y < WATER_Y + 1.5 && s.scared < 0.6) {
        s.scared = 1;
        // dart away from the threat
        const away = pickWet(s.cx - (tdx / (td + 0.01)) * 9, s.cz - (tdz / (td + 0.01)) * 9, 4, 0.9);
        if (away) {
          s.tx = away.x;
          s.tz = away.z;
          s.timer = 4;
        }
      }
      const dxt = s.tx - s.cx;
      const dzt = s.tz - s.cz;
      const dist = Math.hypot(dxt, dzt);
      if (s.timer <= 0 || dist < 1) {
        const at = pickWet(s.hx, s.hz, s.hr, 1.1);
        if (at) {
          s.tx = at.x;
          s.tz = at.z;
          const gy = groundAt(g, at.x, at.z);
          s.ty = gy + 0.4 + r() * Math.max(0.1, WATER_Y - 0.6 - gy - 0.4);
        }
        s.timer = 6 + r() * 10;
      }
      const sp = s.speed * (1 + s.scared * 3) * dt;
      if (dist > 0.01) {
        const nx = s.cx + (dxt / dist) * Math.min(sp, dist);
        const nz = s.cz + (dzt / dist) * Math.min(sp, dist);
        if (depth(nx, nz) > 0.8) {
          s.cx = nx;
          s.cz = nz;
        } else s.timer = 0;
      }
      s.cy += (s.ty - s.cy) * Math.min(1, dt * 0.4);
      const gy = groundAt(g, s.cx, s.cz);
      s.cy = Math.min(WATER_Y - 0.35, Math.max(gy + 0.35, s.cy));

      const maxV = (s.solo ? 0.9 : 1.6) * s.speed * (1 + s.scared * 2.5);
      for (const i of s.fish) {
        const fi = fish[i];
        const wob = t * 0.25 + fi.seed * 20;
        const gx = s.cx + fi.ox * (1 + 0.25 * Math.sin(wob)) + Math.sin(wob * 1.7) * 0.3;
        const gyy = s.cy + fi.oy;
        const gz = s.cz + fi.oz * (1 + 0.25 * Math.cos(wob)) + Math.cos(wob * 1.3) * 0.3;
        let ax = (gx - fi.x) * 0.9 - fi.vx * 0.6;
        let ay = (gyy - fi.y) * 0.9 - fi.vy * 0.9;
        let az = (gz - fi.z) * 0.9 - fi.vz * 0.6;
        if (!s.solo)
          for (const j of s.fish) {
            if (j === i) continue;
            const o = fish[j];
            const ex = fi.x - o.x;
            const ey = fi.y - o.y;
            const ez = fi.z - o.z;
            const e2 = ex * ex + ey * ey + ez * ez;
            if (e2 < sep * sep && e2 > 1e-6) {
              const k = (sep - Math.sqrt(e2)) * 8;
              ax += ex * k;
              ay += ey * k;
              az += ez * k;
            }
          }
        const fx = fi.x - threat.x;
        const fy = fi.y - threat.y;
        const fz = fi.z - threat.z;
        const fd = Math.hypot(fx, fy, fz);
        if (fd < 4.5) {
          const k = ((4.5 - fd) / (fd + 0.05)) * 7;
          ax += fx * k;
          ay += fy * k * 0.4;
          az += fz * k;
        }
        fi.vx += ax * dt;
        fi.vy += ay * dt;
        fi.vz += az * dt;
        const v = Math.hypot(fi.vx, fi.vy, fi.vz);
        const cap = fd < 4.5 ? maxV * 2.5 : maxV;
        if (v > cap) {
          fi.vx *= cap / v;
          fi.vy *= cap / v;
          fi.vz *= cap / v;
        }
        const nx = fi.x + fi.vx * dt;
        const nz = fi.z + fi.vz * dt;
        if (depth(nx, nz) > 0.6) {
          fi.x = nx;
          fi.z = nz;
        } else {
          fi.vx = (s.cx - fi.x) * 0.5;
          fi.vz = (s.cz - fi.z) * 0.5;
        }
        const floor = groundAt(g, fi.x, fi.z);
        fi.y = Math.min(WATER_Y - 0.15, Math.max(floor + 0.12 + fi.size * 0.15, fi.y + fi.vy * dt));
        const hv = Math.hypot(fi.vx, fi.vz);
        const sp2 = Math.hypot(hv, fi.vy);
        fi.phase += dt * (3.5 + (sp2 / fi.size) * 1.6) * (s.solo ? 0.6 : 1);
        P.setXYZW(i, fi.x, fi.y, fi.z, fi.size);
        const yaw = Math.atan2(fi.vx, fi.vz);
        const prev = R.getX(i);
        // turn smoothly, the short way round, and hold the heading when nearly still
        let dy = yaw - prev;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        const turn = hv > 0.02 ? Math.min(1, dt * 6) : 0;
        R.setXYZW(i, prev + dy * turn, Math.max(-0.5, Math.min(0.5, Math.atan2(fi.vy, hv + 0.05))), fi.phase, Math.min(0.17, 0.06 + (sp2 / fi.size) * 0.05));
      }
    }
    P.needsUpdate = true;
    R.needsUpdate = true;
  }
  return { mesh, update, count: N, tris: (geo.index!.count / 3) * N };
}

// ---------------------------------------------------------------- plants

/** Reed clump: thin tapering blades from one root, unit height. */
function reedGeometry() {
  const r = rng(31);
  const parts: THREE.BufferGeometry[] = [];
  for (let b = 0; b < 5; b++) {
    const a = r() * Math.PI * 2;
    const rad = r() * 0.12;
    const lean = 0.05 + r() * 0.18;
    const h = 0.65 + r() * 0.35;
    const w = 0.018 + r() * 0.012;
    const g = new THREE.PlaneGeometry(1, 1, 1, 3).translate(0, 0.5, 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const x = p.getX(i) * w * (1 - y * 0.85);
      p.setXYZ(i, x + Math.cos(a) * (rad + lean * y * y), y * h, Math.sin(a) * (rad + lean * y * y));
    }
    g.rotateY(0);
    parts.push(g);
  }
  return finishPlant(mergeGeometries(parts));
}

/** Ribbon clump for waterweed and kelp: wavy-edged, gently twisting ribbons, unit height. */
function ribbonGeometry() {
  const r = rng(53);
  const parts: THREE.BufferGeometry[] = [];
  for (let b = 0; b < 4; b++) {
    const a = r() * Math.PI * 2;
    const rad = 0.03 + r() * 0.08;
    const h = 0.6 + r() * 0.4;
    const twist = (r() - 0.5) * 2.2;
    const g = new THREE.PlaneGeometry(1, 1, 1, 7).translate(0, 0.5, 0);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const w = 0.045 * (0.35 + Math.sin(Math.min(1, y * 1.15) * Math.PI) * 0.9) * (1 + Math.sin(y * 31 + b) * 0.18);
      const ang = a + twist * y;
      const x = p.getX(i) * w;
      const bend = Math.sin(y * 4.5 + b * 1.7) * 0.07 * y + y * y * 0.12;
      p.setXYZ(i, Math.cos(a) * (rad + bend) + Math.cos(ang) * x, y * h, Math.sin(a) * (rad + bend) + Math.sin(ang) * x);
    }
    parts.push(g);
  }
  return finishPlant(mergeGeometries(parts));
}

/** A floating lily pad with its notch, radius 1 at y 0. */
function lilyGeometry() {
  const g = new THREE.CircleGeometry(1, 14, 0.25, Math.PI * 2 - 0.5).rotateX(-Math.PI / 2);
  return finishPlant(g);
}

function finishPlant(g: THREE.BufferGeometry) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  g.computeVertexNormals();
  return g;
}

function plantMaterial(current: V2, withCaustics: boolean) {
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, roughness: 0.75, metalness: 0 });
  const gy = positionGeometry.y.clamp(0, 1);
  const sway = attribute<'float'>('isway', 'float');
  const ph = hash(instanceIndex.add(7)).mul(40.0);
  const bend = pow(gy, 1.5).mul(sway);
  const along = sin(time.mul(0.9).add(ph).sub(gy.mul(2.0))).mul(0.45).add(0.55);
  const across = sin(time.mul(1.7).add(ph.mul(1.3)).sub(gy.mul(3.0))).mul(0.35);
  const side = vec2(current.y.negate(), current.x);
  const off = current.mul(along).add(side.mul(across)).mul(bend);
  // a pad only bobs
  const bob = sin(time.mul(1.1).add(ph)).mul(0.008).mul(step(sway, 0.02));
  mat.positionNode = positionLocal.add(vec3(off.x, off.dot(off).mul(-0.4).add(bob), off.y));
  // dark at the root, fresher toward the tip, a fine vein
  const shade = mix(0.35, 1.05, smoothstep(0.0, 0.7, gy)).add(step(sway, 0.02).mul(0.6));
  const vein = sin(positionGeometry.x.mul(900.0).add(positionGeometry.z.mul(900.0))).mul(0.04).add(0.96);
  const albedo = absorb(v3(vec3(1, 1, 1).mul(shade).mul(vein)));
  mat.colorNode = albedo;
  if (withCaustics) mat.emissiveNode = causticLight(albedo, 1.2);
  return mat;
}

// ---------------------------------------------------------------- stones and the wreck (one material)

/** Kenney's colormap texels used to colour procedural pieces in the wreck material. */
const TEXEL = { iron: [24, 450], stone: [100, 440], clay: [400, 420] } as const;

function paintUV(g: THREE.BufferGeometry, texel: readonly [number, number]) {
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) a.set([(texel[0] + 0.5) / 512, (texel[1] + 0.5) / 512], i * 2);
  g.setAttribute('uv', new THREE.BufferAttribute(a, 2));
  return g;
}

function keepPNU(g: THREE.BufferGeometry) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
  return g;
}

function stoneGeometry(detail: number) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 1 + Math.sin(x * 4.1 + z * 2.3) * 0.12 + Math.sin(y * 5.3 + x * 1.7) * 0.1;
    p.setXYZ(i, x * k, y * k * 0.62, z * k);
  }
  g.computeVertexNormals();
  return paintUV(g, TEXEL.stone);
}

function anchorGeometry() {
  const parts = [
    new THREE.CylinderGeometry(0.07, 0.08, 2.3, 8).translate(0, 1.15, 0),
    new THREE.CylinderGeometry(0.06, 0.06, 1.5, 8).rotateZ(Math.PI / 2).translate(0, 2.05, 0),
    new THREE.TorusGeometry(0.16, 0.035, 6, 12).translate(0, 2.45, 0),
    new THREE.TorusGeometry(0.85, 0.07, 6, 16, Math.PI).rotateZ(Math.PI).translate(0, 0.85, 0),
    new THREE.ConeGeometry(0.2, 0.45, 4).rotateZ(-0.4).translate(-0.82, 0.98, 0),
    new THREE.ConeGeometry(0.2, 0.45, 4).rotateZ(0.4).translate(0.82, 0.98, 0),
  ].map((g) => paintUV(keepPNU(g), TEXEL.iron));
  return mergeGeometries(parts);
}

function amphoraGeometry() {
  const prof: [number, number][] = [[0.0, 0], [0.05, 0.02], [0.1, 0.08], [0.17, 0.22], [0.2, 0.36], [0.17, 0.5], [0.09, 0.6], [0.06, 0.66], [0.065, 0.74], [0.08, 0.76], [0.06, 0.77]];
  const g = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 10);
  return paintUV(keepPNU(g), TEXEL.clay);
}

function wreckMaterial(map: THREE.Texture, withCaustics: boolean) {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0 });
  const base = texture(map, uv()).rgb;
  const p = positionWorld;
  const n1 = mx_noise_float(p.mul(0.7));
  const n2 = mx_noise_float(p.mul(3.1).add(11.0));
  // faded and darkened by the years, furred with algae where things face up, silted on top
  let col = mix(base, vec3(luminance(base)), 0.6).mul(0.56);
  col = col.mul(vec3(0.95, 0.92, 0.82));
  const up = smoothstep(-0.2, 0.85, normalWorld.y);
  const algae = smoothstep(0.05, 0.45, n1.mul(0.55).add(n2.mul(0.3)).add(up.mul(0.55)).sub(0.25));
  col = mix(col, mix(vec3(0.045, 0.075, 0.02), vec3(0.1, 0.13, 0.035), n2.mul(0.5).add(0.5)), algae.mul(0.85));
  col = mix(col, vec3(0.19, 0.17, 0.12), smoothstep(0.8, 0.98, normalWorld.y).mul(smoothstep(0.0, 0.5, n1)).mul(0.5));
  const albedo = absorb(v3(col));
  mat.colorNode = albedo;
  mat.roughnessNode = mix(float(0.92), float(0.7), algae);
  if (withCaustics) mat.emissiveNode = causticLight(albedo, 1.8);
  return mat;
}

async function loadKit(base: string) {
  const loader = new GLTFLoader();
  const names = ['ship-wreck', 'barrel', 'chest', 'crate', 'crate-bottles', 'mast', 'platform-planks', 'cannon', 'cannon-ball', 'bottle-large', 'boat-row-small'] as const;
  let map: THREE.Texture | null = null;
  const geos: Record<string, THREE.BufferGeometry> = {};
  await Promise.all(
    names.map(async (n) => {
      const gl = await loader.loadAsync(`${base}/${n}.glb`);
      gl.scene.updateMatrixWorld(true);
      const parts: THREE.BufferGeometry[] = [];
      gl.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        map ??= (m.material as THREE.MeshStandardMaterial).map;
        const g = keepPNU(m.geometry.clone().applyMatrix4(m.matrixWorld));
        parts.push(g.index ? g : g.setIndex([...Array(g.attributes.position.count).keys()]));
      });
      geos[n] = parts.length === 1 ? parts[0] : mergeGeometries(parts);
    }),
  );
  return { map: map!, geos };
}

/** The wreck and everything spilled from it, baked into one mesh. */
function layWreck(g: Grid, geos: Record<string, THREE.BufferGeometry>) {
  const r = rng(4242);
  const out: THREE.BufferGeometry[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const put = (geo: THREE.BufferGeometry, x: number, z: number, s: number, rx: number, ry: number, rz: number, sink: number, lift = 0) => {
    q.setFromEuler(e.set(rx, ry, rz, 'YXZ'));
    m4.compose(new THREE.Vector3(x, groundAt(g, x, z) - sink + lift, z), q, new THREE.Vector3(s, s, s));
    out.push(geo.clone().applyMatrix4(m4));
  };
  // the hull, keeled over and nosing into the silt
  put(geos['ship-wreck'], WRECK.x, WRECK.z, 1.55, -0.07, WRECK.yaw, 0.42, 1.5);
  const cosY = Math.cos(WRECK.yaw);
  const sinY = Math.sin(WRECK.yaw);
  const spot = (minD: number, maxD: number) => {
    for (let k = 0; k < 30; k++) {
      const a = r() * Math.PI * 2;
      const d = minD + r() * (maxD - minD);
      const x = WRECK.x + Math.cos(a) * d;
      const z = WRECK.z + Math.sin(a) * d;
      // keep clear of the hull: it is long along its own z axis
      const lx = (x - WRECK.x) * cosY - (z - WRECK.z) * sinY;
      const lz = (x - WRECK.x) * sinY + (z - WRECK.z) * cosY;
      if ((lx / 4.6) ** 2 + (lz / 9.5) ** 2 < 1) continue;
      if (groundAt(g, x, z) < -1.5) return { x, z };
    }
    return { x: WRECK.x + minD, z: WRECK.z };
  };
  const scatter = (name: string, n: number, s: number, opts: { lie?: number; tilt?: number; sink?: number; min?: number; max?: number; flip?: boolean } = {}) => {
    for (let i = 0; i < n; i++) {
      const at = spot(opts.min ?? 3, opts.max ?? 13);
      const lie = r() < (opts.lie ?? 0);
      const tilt = (opts.tilt ?? 0.25) * (r() - 0.5) * 2;
      const rx = (lie ? Math.PI / 2 : 0) + tilt + (opts.flip ? Math.PI : 0);
      put(geos[name], at.x, at.z, s * (0.9 + r() * 0.2), rx, r() * Math.PI * 2, (r() - 0.5) * (opts.tilt ?? 0.25), (opts.sink ?? 0.1) * s * (0.5 + r()), lie ? s * 0.55 : opts.flip ? s * 0.5 : 0);
    }
  };
  // the broken mast lies along the floor beside the hull
  const ma = spot(7, 9);
  put(geos['mast'], ma.x, ma.z, 1.15, Math.PI / 2 - 0.06, WRECK.yaw + 0.9, 0.1, 0.25, 0.35);
  scatter('platform-planks', 6, 0.95, { tilt: 0.6, sink: 0.12 });
  scatter('barrel', 8, 0.72, { lie: 0.55, tilt: 0.3, sink: 0.25 });
  scatter('crate', 5, 0.9, { tilt: 0.45, sink: 0.2 });
  scatter('crate-bottles', 2, 0.9, { tilt: 0.3, sink: 0.2 });
  scatter('chest', 2, 1.05, { tilt: 0.3, sink: 0.15, min: 3, max: 7 });
  scatter('cannon', 2, 0.9, { tilt: 0.5, sink: 0.25, min: 3, max: 8 });
  scatter('cannon-ball', 10, 0.32, { sink: 0.3, min: 2.5, max: 9 });
  scatter('bottle-large', 5, 0.42, { lie: 0.8, sink: 0.1 });
  scatter('boat-row-small', 1, 1.25, { flip: true, tilt: 0.2, sink: 0.25, min: 10, max: 13 });
  const anchor = anchorGeometry();
  const an = spot(6, 10);
  put(anchor, an.x, an.z, 1.1, Math.PI / 2 - 0.25, r() * 6, 0.2, 0.15, 0.12);
  const amph = amphoraGeometry();
  for (let i = 0; i < 8; i++) {
    const at = spot(4, 12);
    const lie = r() < 0.6;
    put(amph, at.x, at.z, 1.3 + r() * 0.4, lie ? Math.PI / 2 + (r() - 0.5) * 0.5 : (r() - 0.5) * 0.4, r() * 6, 0, lie ? -0.12 : 0.15, 0);
  }
  return mergeGeometries(out);
}

// ---------------------------------------------------------------- shafts and drifting motes

function createShafts(n: number) {
  const LEN = 11;
  const geo = new THREE.CylinderGeometry(1, 1, LEN, 10, 1, true).translate(0, -LEN / 2, 0);
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
  const view = normalize(cameraPosition.sub(positionWorld));
  const edge = pow(abs(view.dot(normalWorld)), 1.6);
  const along = uv().y;
  const ends = smoothstep(0.0, 0.7, along).mul(smoothstep(1.0, 0.92, along));
  const shimmer = sin(time.mul(0.7).add(positionWorld.x.mul(0.5)).add(positionWorld.z.mul(0.3))).mul(0.3).add(0.7);
  const far = smoothstep(40.0, 15.0, length(positionWorld.sub(cameraPosition)));
  mat.colorNode = vec3(0.45, 0.85, 0.75).mul(edge.mul(ends).mul(shimmer).mul(far).mul(U.under).mul(U.light).mul(0.022));
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const r = rng(77);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0.28, -1, 0.18).normalize());
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * LAKE.r * 0.6;
    const w = 0.35 + r() * 0.9;
    m4.compose(new THREE.Vector3(LAKE.x + Math.cos(a) * d, WATER_Y, LAKE.z + Math.sin(a) * d), q, new THREE.Vector3(w, 1, w));
    mesh.setMatrixAt(i, m4);
  }
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

function createMotes(count: number) {
  const pos = new Float32Array(count * 3);
  const r = rng(91);
  for (let i = 0; i < pos.length; i++) pos[i] = r();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, sizeAttenuation: true });
  const p = attribute<'vec3'>('position', 'vec3');
  const B = float(14);
  const s = fract(p.x.mul(91.7).add(p.z.mul(13.1)));
  const drift = vec3(sin(time.mul(0.15).add(s.mul(40.0))).mul(0.03), time.mul(-0.004).mul(s.add(0.4)), time.mul(0.012));
  const local = fract(p.add(drift).sub(cameraPosition.div(B))).sub(0.5).mul(B);
  const wp = cameraPosition.add(local);
  mat.positionNode = wp;
  const fadeR = smoothstep(B.mul(0.5), B.mul(0.15), length(local));
  const inWater = step(wp.y, WATER_Y - 0.05);
  mat.colorNode = vec3(0.55, 0.68, 0.6);
  mat.opacityNode = fadeR.mul(inWater).mul(U.under).mul(0.55);
  mat.sizeNode = float(0.015).add(s.mul(0.02));
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  return pts;
}

// ---------------------------------------------------------------- everything

export type Underwater = {
  group: THREE.Group;
  /** Call each frame; `player` (default: the camera) is what the fish flee from. */
  update(t: number, dt: number, camera: THREE.Camera, player?: THREE.Vector3): void;
  ready: Promise<void>;
  /** 0 at night to 1 by day: scales the caustics and light shafts. */
  light: typeof U.light;
  /** Triangles and draw calls added, once ready. */
  stats: { tris: number; draws: number };
};

/**
 * Life under the valley's river and lake: schools of trout and perch and a few big carp, reeds at
 * the margins, waterweed and kelp ribbons, lily pads, pebbles, stones and moss, a silt-and-algae bed
 * with caustics, and the lost wreck on the lake floor with its spilled cargo (Kenney Pirate Kit, CC0).
 * One material per kind: bed, fish, plants, wreck-and-stones, shafts, motes.
 */
export function createUnderwater(opts: { heightAt(x: number, z: number): number; windDir?: V2; base: string }): Underwater {
  const group = new THREE.Group();
  group.name = 'underwater';
  const q = quality();
  const low = qualityPreset() === 'low';
  const k = low ? 0.4 : Math.min(1.4, q.propDensity);
  const fx = !low;
  const stats = { tris: 0, draws: 0 };
  const add = (o: THREE.Mesh | THREE.Points | THREE.InstancedMesh, tris: number) => {
    group.add(o);
    stats.tris += tris;
    stats.draws += 1;
  };

  const g = sampleGround(opts.heightAt);
  const bed = createBed(g, fx);
  add(bed, bed.geometry.index!.count / 3);

  const fish = createFish(g, {
    lake: [28, 24, 20].map((n) => Math.max(6, Math.round(n * k))),
    river: Array.from({ length: low ? 5 : 10 }, (_, i) => Math.max(5, Math.round((10 + (i % 3) * 4) * k))),
    big: low ? 3 : 6,
  });
  add(fish.mesh, fish.tris);

  // plants: scattered over the wet cells by depth band
  const r = rng(1337);
  const current = opts.windDir ?? (uniform(new THREE.Vector2(0.8, 0.6)) as unknown as V2);
  const pmat = plantMaterial(current, fx);
  const cells: number[] = [];
  for (let i = 0; i < g.h.length; i++) if (g.h[i] < 0.35) cells.push(i);
  const place = (n: number, lo: number, hi: number, near?: { x: number; z: number; r: number }) => {
    const out: { x: number; z: number; y: number }[] = [];
    for (let tries = 0; out.length < n && tries < n * 60; tries++) {
      let x: number;
      let z: number;
      if (near) {
        const a = r() * Math.PI * 2;
        const d = Math.sqrt(r()) * near.r;
        x = near.x + Math.cos(a) * d;
        z = near.z + Math.sin(a) * d;
      } else {
        const c = cells[Math.floor(r() * cells.length)];
        x = g.x0 + (c % g.nx) * g.cell + (r() - 0.5) * g.cell;
        z = g.z0 + Math.floor(c / g.nx) * g.cell + (r() - 0.5) * g.cell;
      }
      const y = groundAt(g, x, z);
      if (y >= lo && y <= hi) out.push({ x, z, y });
    }
    return out;
  };
  const m4 = new THREE.Matrix4();
  const qq = new THREE.Quaternion();
  const col = new THREE.Color();
  const sc = new THREE.Vector3();
  const plantMesh = (geo: THREE.BufferGeometry, spots: { x: number; z: number; y: number }[], f: (s: { x: number; z: number; y: number }, i: number) => { s: THREE.Vector3; y: number; c: THREE.Color; sway: number; tilt?: number }) => {
    const n = Math.max(1, spots.length);
    const sway = new Float32Array(n);
    const geom = geo.clone();
    geom.setAttribute('isway', new THREE.InstancedBufferAttribute(sway, 1));
    const im = new THREE.InstancedMesh(geom, pmat, n);
    spots.forEach((s, i) => {
      const o = f(s, i);
      qq.setFromEuler(new THREE.Euler((r() - 0.5) * (o.tilt ?? 0.15), r() * Math.PI * 2, (r() - 0.5) * (o.tilt ?? 0.15)));
      m4.compose(new THREE.Vector3(s.x, o.y, s.z), qq, o.s);
      im.setMatrixAt(i, m4);
      im.setColorAt(i, o.c);
      sway[i] = o.sway;
    });
    im.count = spots.length;
    im.frustumCulled = false;
    add(im, (geo.index ? geo.index.count : geo.attributes.position.count) / 3 * spots.length);
    return im;
  };
  // reeds and rushes along the margins, standing out of the water
  plantMesh(reedGeometry(), place(Math.round(2200 * k), -0.9, 0.3), (s) => {
    const h = 1.1 + r() * 1.2 + Math.max(0, -s.y) * 0.6;
    return { s: sc.set(1 + r() * 0.6, h, 1 + r() * 0.6).clone(), y: s.y - 0.05, c: col.setRGB(0.16 + r() * 0.08, 0.26 + r() * 0.08, 0.06 + r() * 0.04).clone(), sway: 0.06 + r() * 0.06 };
  });
  // waterweed in the river and the lake's shelves, kelp-like ribbons standing tall in the deep lake
  const weedSpots = place(Math.round(1200 * k), -6, -0.45).filter((s) => Math.hypot(s.x - WRECK.x, s.z - WRECK.z) > 6);
  const kelpSpots = place(Math.round(170 * k), -9.5, -3.5, { x: LAKE.x, z: LAKE.z, r: LAKE.r * 0.85 }).filter((s) => Math.hypot(s.x - WRECK.x, s.z - WRECK.z) > 9);
  plantMesh(ribbonGeometry(), [...weedSpots, ...kelpSpots], (s, i) => {
    const kelp = i >= weedSpots.length;
    const room = -s.y - 0.4;
    const h = kelp ? Math.min(room, 2.5 + r() * 4) : Math.min(room, 0.4 + r() * 1.1);
    const w = kelp ? 2.2 + r() * 1.4 : 0.9 + r() * 0.8;
    const c = kelp ? col.setRGB(0.14 + r() * 0.06, 0.13 + r() * 0.05, 0.035) : col.setRGB(0.07 + r() * 0.05, 0.17 + r() * 0.08, 0.04 + r() * 0.03);
    return { s: new THREE.Vector3(w, h, w), y: s.y - 0.04, c: c.clone(), sway: kelp ? 0.35 + h * 0.12 : 0.1 + h * 0.15 };
  });
  // lily pads in clusters on calm water
  const lilies: { x: number; z: number; y: number }[] = [];
  for (const c of place(Math.round(30 * k), -1.8, -0.35)) lilies.push(...place(7, -2, -0.3, { x: c.x, z: c.z, r: 1.6 }));
  plantMesh(lilyGeometry(), lilies, () => {
    const s = 0.12 + r() * 0.13;
    return { s: new THREE.Vector3(s, 1, s), y: WATER_Y + 0.012, c: col.setRGB(0.16 + r() * 0.06, 0.34 + r() * 0.1, 0.07).clone(), sway: 0, tilt: 0 };
  });

  // stones, pebbles and moss cushions, then the wreck: one material, the Kenney colormap
  const ready = (async () => {
    const kit = await loadKit(opts.base);
    const wmat = wreckMaterial(kit.map, fx);
    type Spot = { x: number; z: number; y: number; s: number; c: THREE.Color; flat: number };
    const pebbles: Spot[] = [];
    const stones: Spot[] = [];
    for (const s of place(Math.round(2600 * k), -9.5, -0.1)) pebbles.push({ ...s, s: 0.04 + r() ** 2 * 0.14, c: col.setRGB(0.95 + r() * 0.5, 0.82 + r() * 0.4, 0.62 + r() * 0.3).clone(), flat: 0.9 });
    for (const s of place(Math.round(280 * k), -9.5, -0.2)) stones.push({ ...s, s: 0.25 + r() ** 2 * 0.7, c: col.setRGB(1.0 + r() * 0.3, 0.88 + r() * 0.25, 0.72 + r() * 0.2).clone(), flat: 1 });
    for (const s of place(14, -9.5, -4, { x: LAKE.x, z: LAKE.z, r: LAKE.r })) if (Math.hypot(s.x - WRECK.x, s.z - WRECK.z) > 11) stones.push({ ...s, s: 1 + r() * 1.1, c: col.setRGB(0.85, 0.82, 0.78).clone(), flat: 1.15 });
    // moss cushions: low green mounds
    for (const s of place(Math.round(360 * k), -9.5, -0.4)) stones.push({ ...s, s: 0.15 + r() * 0.3, c: col.setRGB(0.35, 0.75, 0.22).clone(), flat: 0.35 });
    // pebbles are coarse, stones smoother: two meshes, one material
    for (const [list, detail] of [[pebbles, 0], [stones, 1]] as const) {
      const geo = stoneGeometry(detail);
      const im = new THREE.InstancedMesh(geo, wmat, list.length);
      list.forEach((s, i) => {
        qq.setFromEuler(new THREE.Euler((r() - 0.5) * 0.3, r() * 6.3, (r() - 0.5) * 0.3));
        m4.compose(new THREE.Vector3(s.x, s.y - s.s * 0.25, s.z), qq, sc.set(s.s * (0.8 + r() * 0.5), s.s * s.flat, s.s * (0.8 + r() * 0.5)));
        im.setMatrixAt(i, m4);
        im.setColorAt(i, s.c);
      });
      im.frustumCulled = false;
      add(im, (geo.attributes.position.count / 3) * list.length);
    }

    const wreckGeo = layWreck(g, kit.geos);
    const wreck = new THREE.InstancedMesh(wreckGeo, wmat, 1);
    wreck.setMatrixAt(0, new THREE.Matrix4());
    wreck.setColorAt(0, new THREE.Color(1, 1, 1));
    wreck.frustumCulled = false;
    add(wreck, wreckGeo.index!.count / 3);

    if (fx) {
      add(createShafts(12), 12 * 20);
      add(createMotes(1400), 1400 * 2);
    }
  })();

  const threat = new THREE.Vector3();
  let started = false;
  function update(t: number, dt: number, camera: THREE.Camera, player?: THREE.Vector3) {
    const cam = camera.getWorldPosition(threat);
    const under = cam.y < WATER_Y ? 1 : 0;
    U.under.value += (under - U.under.value) * Math.min(1, dt * 6);
    if (!started) {
      // settle the schools before the first frame shows them
      started = true;
      for (let i = 0; i < 40; i++) fish.update(0.1, t - 4 + i * 0.1, new THREE.Vector3(1e4, 0, 1e4));
    }
    fish.update(Math.min(dt, 0.1), t, player ?? cam);
  }

  return { group, update, ready, light: U.light, stats };
}
