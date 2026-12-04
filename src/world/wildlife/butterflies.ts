import * as THREE from 'three/webgpu';
import { Discard, If, abs, atan, attribute, cos, diffuseColor, fract, int, length, max, min, mix, normalLocal, normalize, positionGeometry, positionLocal, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import type { F, V2 } from '../nodes';
import { rand, ringPoint, type WildFrame, type WildWorld } from './common';

const COUNT = 56;
const RANGE = 24;

/** Species: base colour and pattern id the shader draws. */
const KINDS: [string, number][] = [
  ['#e8761c', 0], // monarch: orange, black veins and border, white dots
  ['#f4f2ea', 1], // cabbage white: black wing tips and a spot
  ['#4d86e8', 2], // common blue: dark rim, pale fringe
  ['#f3dc3c', 3], // brimstone: plain sulphur yellow
  ['#b8322a', 4], // peacock: rust red with eye spots
];

/** Two wing quads hinged on the body axis (forward +z). `wuv` x runs out along the wing, y back to front. */
function wingGeometry() {
  const p: number[] = [];
  const uv: number[] = [];
  const side: number[] = [];
  for (const s of [-1, 1]) {
    const quad = [
      [0, -0.5],
      [1, -0.5],
      [1, 0.6],
      [0, -0.5],
      [1, 0.6],
      [0, 0.6],
    ];
    for (const [x, z] of quad) {
      p.push(s * x, 0, z);
      uv.push(x, (z + 0.5) / 1.1);
      side.push(s);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('wuv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(p.length).fill(0).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  return g;
}

const ell = (p: V2, c: [number, number], r: [number, number], a: number): F => {
  const q = p.sub(vec2(...c));
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  return length(vec2(q.x.mul(ca).add(q.y.mul(sa)), q.y.mul(ca).sub(q.x.mul(sa))).div(vec2(...r)));
};

/** Lambert material that hinges the wings per instance (`aWing`) and paints each species' pattern (`aKind`). */
class ButterflyMaterial extends THREE.MeshLambertNodeMaterial {
  override setupPosition(builder: THREE.NodeBuilder) {
    const side = attribute<'float'>('side', 'float');
    const aWing = attribute<'float'>('aWing', 'float');
    const r = abs(positionGeometry.x);
    positionLocal.assign(vec3(side.mul(r).mul(cos(aWing)), r.mul(sin(aWing)), positionGeometry.z));
    normalLocal.assign(normalize(vec3(side.negate().mul(sin(aWing)), cos(aWing), 0)));
    return super.setupPosition(builder);
  }

  override setupDiffuseColor(builder: THREE.NodeBuilder) {
    super.setupDiffuseColor(builder);
    const u = attribute<'vec2'>('wuv', 'vec2');
    const fore = ell(u, [0.42, 0.66], [0.56, 0.3], 0.55);
    const hind = ell(u, [0.3, 0.3], [0.36, 0.3], -0.3);
    const d = min(fore, hind);
    const body = step(u.x, 0.045).mul(step(0.08, u.y)).mul(step(u.y, 0.92));
    Discard(d.greaterThan(1).and(body.lessThan(0.5)));
    const k = int(attribute<'float'>('aKind', 'float').add(0.5));
    const base = diffuseColor.rgb;
    const dark = vec3(0.04, 0.035, 0.03);
    const rim = smoothstep(0.78, 0.9, d);
    const c = vec3(base).toVar();
    If(k.equal(0), () => {
      const ang = atan(u.y.sub(0.45), u.x);
      const vein = smoothstep(0.035, 0, abs(fract(ang.mul(2.2)).sub(0.5)).mul(u.x));
      c.assign(mix(base, dark, max(rim, vein.mul(0.8))));
      const dots = step(0.86, d).mul(step(0.6, fract(ang.mul(9)))).mul(step(d, 0.97));
      c.assign(mix(c, vec3(0.95), dots));
    })
      .ElseIf(k.equal(1), () => {
        const tipSpot = smoothstep(0.2, 0.12, length(u.sub(vec2(0.85, 0.85))));
        const spot = smoothstep(0.07, 0.05, length(u.sub(vec2(0.5, 0.62))));
        c.assign(mix(base, dark.mul(3), max(tipSpot, spot)));
      })
      .ElseIf(k.equal(2), () => {
        c.assign(mix(base, dark.mul(2), rim));
        c.assign(mix(c, vec3(0.92), smoothstep(0.95, 0.99, d)));
        c.assign(mix(c, base.mul(1.25), smoothstep(0.5, 0, u.x).mul(0.4)));
      })
      .ElseIf(k.equal(3), () => {
        c.assign(base.mul(mix(1, 0.85, rim)));
        c.assign(mix(c, vec3(0.9, 0.45, 0.1), smoothstep(0.05, 0.03, length(u.sub(vec2(0.45, 0.6))))));
      })
      .Else(() => {
        const eye = length(u.sub(vec2(0.68, 0.78)));
        c.assign(mix(base, dark, rim.mul(0.8)));
        c.assign(mix(c, vec3(0.15, 0.25, 0.6), smoothstep(0.11, 0.09, eye)));
        c.assign(mix(c, vec3(0.95, 0.85, 0.5), smoothstep(0.075, 0.06, eye).mul(smoothstep(0.04, 0.05, eye))));
        c.assign(mix(c, dark, smoothstep(0.045, 0.035, eye)));
      });
    c.assign(mix(c, base.mul(0.5), smoothstep(0.35, 0, u.x).mul(0.35)));
    diffuseColor.rgb.assign(mix(c, vec3(0.06, 0.05, 0.04), body));
  }

  override customProgramCacheKey() {
    return 'butterfly' + super.customProgramCacheKey();
  }
}

type Fly = {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  target: THREE.Vector3;
  yaw: number;
  mode: 'fly' | 'rest';
  timer: number;
  phase: number;
  rate: number;
  wing: number;
  size: number;
  alive: boolean;
};

/**
 * Butterflies over the meadows by day: jittery fluttering flight between flowers, landing to bask
 * with wings slowly opening and closing, startled off by the player.
 */
export function createButterflies(world: WildWorld) {
  const geo = wingGeometry();
  const wingAttr = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1);
  const kindAttr = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1);
  wingAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aWing', wingAttr);
  geo.setAttribute('aKind', kindAttr);
  const mat = new ButterflyMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, COUNT);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;

  const flies: Fly[] = [];
  for (let i = 0; i < COUNT; i++) {
    const [col, kind] = KINDS[Math.floor(Math.random() * KINDS.length)];
    mesh.setColorAt(i, new THREE.Color(col).offsetHSL(rand(-0.02, 0.02), 0, rand(-0.04, 0.04)));
    kindAttr.setX(i, kind);
    flies.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), target: new THREE.Vector3(), yaw: 0, mode: 'fly', timer: 0, phase: rand(0, 6), rate: rand(9, 13), wing: 0, size: rand(0.05, 0.08), alive: false });
  }

  const ok = (x: number, z: number) => world.meadow(x, z) > 0.4 && world.snow(x, z) < 0.3 && world.heightAt(x, z) > world.waterLevel + 0.6;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const sc = new THREE.Vector3();
  const steer = new THREE.Vector3();

  function pickTarget(b: Fly) {
    const p = ringPoint(b.pos.x, b.pos.z, 1.5, 6, ok, 4) ?? { x: b.pos.x + rand(-3, 3), z: b.pos.z + rand(-3, 3) };
    b.target.set(p.x, world.heightAt(p.x, p.z) + rand(0.8, 2.2), p.z);
  }

  return {
    mesh,
    update(f: WildFrame) {
      const { dt, t, focus } = f;
      const active = f.day > 0.45 && f.rain < 0.25;
      flies.forEach((b, i) => {
        if (!b.alive || Math.hypot(b.pos.x - focus.x, b.pos.z - focus.z) > RANGE + 4) {
          b.alive = false;
          if (active && Math.random() < dt * 2) {
            const p = ringPoint(focus.x, focus.z, 4, RANGE, ok, 6);
            if (p) {
              b.pos.set(p.x, world.heightAt(p.x, p.z) + rand(0.9, 1.8), p.z);
              b.vel.set(0, 0, 0);
              b.mode = 'fly';
              b.alive = true;
              pickTarget(b);
            }
          }
        }
        if (b.alive && !active && Math.random() < dt * 0.5) b.alive = false;
        if (!b.alive) {
          mesh.setMatrixAt(i, m.makeScale(0, 0, 0));
          return;
        }
        const ground = world.heightAt(b.pos.x, b.pos.z);
        const near = Math.hypot(b.pos.x - focus.x, b.pos.z - focus.z) < 1.6;
        if (b.mode === 'rest') {
          b.timer -= dt;
          b.phase += dt * 1.3;
          b.wing = 0.15 + (Math.sin(b.phase) * 0.5 + 0.5) * 1.2;
          if (b.timer <= 0 || near) {
            b.mode = 'fly';
            pickTarget(b);
          }
        } else {
          b.phase += dt * b.rate;
          b.wing = 0.25 + (Math.sin(b.phase * Math.PI * 2) * 0.5 + 0.5) * 1.25;
          steer.subVectors(b.target, b.pos);
          const dist = steer.length();
          steer.normalize().multiplyScalar(1.6);
          steer.x += Math.sin(t * 5.3 + b.phase) * 1.4;
          steer.z += Math.cos(t * 4.7 + b.phase * 1.3) * 1.4;
          steer.y += Math.sin(b.phase * Math.PI * 2) * 2.2;
          b.vel.lerp(steer, Math.min(1, dt * 3));
          b.pos.addScaledVector(b.vel, dt);
          b.pos.y = Math.max(b.pos.y, ground + 0.5);
          if (b.vel.x * b.vel.x + b.vel.z * b.vel.z > 0.01) b.yaw = Math.atan2(b.vel.x, b.vel.z);
          if (dist < 0.4) {
            if (Math.random() < 0.35) {
              b.mode = 'rest';
              b.timer = rand(2, 6);
              b.pos.y = ground + rand(0.6, 1.0);
              b.vel.set(0, 0, 0);
            } else pickTarget(b);
          }
        }
        e.set(b.mode === 'rest' ? 0 : -0.25, b.yaw, 0);
        q.setFromEuler(e);
        mesh.setMatrixAt(i, m.compose(b.pos, q, sc.setScalar(b.size)));
        wingAttr.setX(i, b.wing);
      });
      mesh.instanceMatrix.needsUpdate = true;
      wingAttr.needsUpdate = true;
    },
  };
}
