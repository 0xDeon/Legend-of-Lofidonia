import * as THREE from 'three/webgpu';
import { Discard, Fn, fract, instancedBufferAttribute, instancedDynamicBufferAttribute, length, max, min, modelViewMatrix, pow, sin, smoothstep, uniform, uv, varying, vec4 } from 'three/tsl';
import { rand, type WildFrame, type WildWorld } from './common';

/**
 * Glowing points carried around the player: fireflies blinking over the grass at night, and pollen
 * and dust drifting in the air by day. Each point wanders on its own slow path and re-seeds when it
 * falls out of range.
 */
function createMotes(world: WildWorld, o: { count: number; range: number; low: number; high: number; size: number; color: string; blink: boolean; opacity: number; maxPx: number; glow: number }) {
  const pos = new Float32Array(o.count * 3);
  const phase = new Float32Array(o.count);
  const home = Array.from({ length: o.count }, () => ({ x: 0, z: 0, y: 0, seed: rand(0, 100), on: false }));
  for (let i = 0; i < o.count; i++) phase[i] = rand(0, 100);
  const posBuf = new THREE.InstancedInterleavedBuffer(pos, 3);
  const uniforms = {
    uTime: uniform(0),
    uFade: uniform(0),
    uColor: uniform(new THREE.Color(o.color)),
    uSize: uniform(o.size),
    uScale: uniform(400),
  };
  const mat = new THREE.PointsNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: false, fog: false });
  const p = instancedDynamicBufferAttribute<'vec3'>(posBuf, 'vec3');
  const ph = instancedBufferAttribute<'float'>(phase, 'float');
  const glow = o.blink
    ? pow(max(0.0, sin(uniforms.uTime.mul(fract(ph).mul(0.7).add(0.5)).add(ph))), 2.5)
    : sin(uniforms.uTime.mul(0.8).add(ph)).mul(0.4).add(0.6);
  const vGlow = varying(glow);
  const depth = modelViewMatrix.mul(vec4(p, 1)).z.negate();
  // motes right in front of the lens fade out instead of filling the view
  const vNear = varying(smoothstep(1.2, 3.5, depth));
  mat.positionNode = p;
  // size in CSS pixels, capped (three scales it by the pixel ratio itself, so it stays the same on
  // screen at any render resolution, including when dynamic resolution drops below 1)
  mat.sizeNode = min(uniforms.uSize.mul(uniforms.uScale).div(depth.max(0.1)).mul(glow.mul(0.6).add(0.6)), o.maxPx);
  mat.colorNode = Fn(() => {
    const d = length(uv().sub(0.5));
    const s = smoothstep(0.5, 0.0, d);
    const a = s.mul(s).add(smoothstep(0.18, 0.0, d)).mul(vGlow).mul(vNear).mul(uniforms.uFade).mul(o.opacity);
    Discard(a.lessThan(0.003));
    return vec4(uniforms.uColor.mul(a).mul(o.glow), a);
  })();
  // one instanced quad per mote: WebGPU points are always 1px
  const points = new THREE.Sprite(mat);
  points.count = o.count;
  points.frustumCulled = false;

  return {
    points,
    update(f: WildFrame, want: number) {
      uniforms.uTime.value = f.t;
      uniforms.uFade.value += (want - uniforms.uFade.value) * Math.min(1, f.dt * 0.5);
      points.visible = uniforms.uFade.value > 0.01;
      if (!points.visible) return;
      for (let i = 0; i < o.count; i++) {
        const h = home[i];
        if (!h.on || Math.hypot(h.x - f.focus.x, h.z - f.focus.z) > o.range) {
          const a = rand(0, Math.PI * 2);
          const r = Math.sqrt(Math.random()) * o.range;
          h.x = f.focus.x + Math.cos(a) * r;
          h.z = f.focus.z + Math.sin(a) * r;
          h.y = rand(o.low, o.high);
          h.on = true;
        }
        h.x += (Math.sin(f.t * 0.31 + h.seed) * 0.25 + f.wind.x * 0.15) * f.dt;
        h.z += (Math.cos(f.t * 0.27 + h.seed * 1.7) * 0.25 + f.wind.y * 0.15) * f.dt;
        const y = world.heightAt(h.x, h.z) + h.y + Math.sin(f.t * 0.5 + h.seed) * 0.3;
        pos[i * 3] = h.x;
        pos[i * 3 + 1] = Math.max(y, world.waterLevel + 0.2);
        pos[i * 3 + 2] = h.z;
      }
      posBuf.needsUpdate = true;
    },
    resize(height: number) {
      uniforms.uScale.value = height * 0.5;
    },
  };
}

export function createAmbientParticles(world: WildWorld) {
  const fireflies = createMotes(world, { count: 140, range: 22, low: 0.3, high: 2.4, size: 0.08, color: '#c8ff6a', blink: true, opacity: 1, maxPx: 14, glow: 1.3 });
  const pollen = createMotes(world, { count: 260, range: 14, low: 0.2, high: 4, size: 0.035, color: '#fff2c4', blink: false, opacity: 0.35, maxPx: 8, glow: 2 });
  const group = new THREE.Group();
  group.add(fireflies.points, pollen.points);
  return {
    group,
    update(f: WildFrame, snow: number) {
      const calm = (1 - Math.min(1, f.rain * 2)) * (1 - snow);
      fireflies.update(f, (1 - f.day) * calm);
      pollen.update(f, f.day * calm);
    },
    resize(h: number) {
      fireflies.resize(h);
      pollen.resize(h);
    },
  };
}

/** Leaves thrown out of a bush when something dives in or bursts out of it. */
export function createLeafBurst() {
  const N = 60;
  const geo = new THREE.PlaneGeometry(0.07, 0.05);
  const mat = new THREE.MeshLambertMaterial({ color: '#4f7a2c', side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, N);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  const ps = Array.from({ length: N }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), spin: new THREE.Vector3(), rot: new THREE.Euler(), life: 0 }));
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  let next = 0;
  const greens = ['#4f7a2c', '#5f8a36', '#6b7d2a', '#8a7a3a'].map((c) => new THREE.Color(c));
  ps.forEach((_, i) => mesh.setColorAt(i, greens[i % greens.length]));
  for (let i = 0; i < N; i++) mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
  return {
    mesh,
    burst(x: number, y: number, z: number, r: number, n = 8) {
      for (let k = 0; k < n; k++) {
        const p = ps[next++ % N];
        const a = rand(0, Math.PI * 2);
        p.p.set(x + Math.cos(a) * r * 0.5, y + rand(0.2, 0.8) * Math.max(0.6, r), z + Math.sin(a) * r * 0.5);
        p.v.set(Math.cos(a) * rand(0.5, 1.5), rand(1, 2.5), Math.sin(a) * rand(0.5, 1.5));
        p.spin.set(rand(-8, 8), rand(-8, 8), rand(-8, 8));
        p.life = rand(1.2, 2);
      }
    },
    update(dt: number, groundAt: (x: number, z: number) => number) {
      ps.forEach((p, i) => {
        if (p.life <= 0) return;
        p.life -= dt;
        p.v.y -= dt * 3;
        p.v.multiplyScalar(1 - dt * 1.8);
        p.p.addScaledVector(p.v, dt);
        p.p.y = Math.max(p.p.y, groundAt(p.p.x, p.p.z) + 0.02);
        p.rot.x += p.spin.x * dt;
        p.rot.y += p.spin.y * dt;
        p.rot.z += p.spin.z * dt;
        q.setFromEuler(p.rot);
        mesh.setMatrixAt(i, m.compose(p.p, q, s.setScalar(p.life > 0 ? Math.min(1, p.life * 2) : 0)));
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
