import * as THREE from 'three/webgpu';
import { attribute, cos, mix, positionGeometry, positionLocal, select, sign, sin, vec3 } from 'three/tsl';
import { animalSounds } from '../../game/animalAudio';
import { rand, ringPoint, type WildFrame, type WildWorld } from './common';
import { makeAnimal, type AnimalRig } from './models';

/**
 * Bird mesh, forward +z, ~0.6 m wingspan at scale 1. Attribute `wing` is a vertex's distance out along
 * the wing (0 for body), so the shader can flap and fold the wings per instance.
 */
function birdGeometry() {
  const p: number[] = [];
  const w: number[] = [];
  const tri = (a: number[], b: number[], c: number[], wa = 0, wb = 0, wc = 0) => {
    p.push(...a, ...b, ...c);
    w.push(wa, wb, wc);
  };
  const N = [0, 0.005, 0.17];
  const T = [0, 0.005, -0.13];
  const L = [-0.035, 0, 0.01];
  const R = [0.035, 0, 0.01];
  const U = [0, 0.04, 0.03];
  const D = [0, -0.03, 0.02];
  tri(N, U, R); tri(N, R, D); tri(N, D, L); tri(N, L, U);
  tri(T, R, U); tri(T, D, R); tri(T, L, D); tri(T, U, L);
  // tail fan
  tri([0, 0.005, -0.1], [-0.055, 0.005, -0.24], [0.055, 0.005, -0.24]);
  // wings: root front, root back, elbow, tip
  for (const s of [-1, 1]) {
    const rf = [s * 0.03, 0.012, 0.07];
    const rb = [s * 0.03, 0.012, -0.05];
    const el = [s * 0.16, 0.012, 0.03];
    const eb = [s * 0.15, 0.012, -0.09];
    const tp = [s * 0.31, 0.012, -0.07];
    const wr = (v: number[]) => Math.abs(v[0]) - 0.03;
    tri(rf, rb, el, 0, 0, wr(el));
    tri(rb, eb, el, 0, wr(eb), wr(el));
    tri(el, eb, tp, wr(el), wr(eb), wr(tp));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('wing', new THREE.Float32BufferAttribute(w, 1));
  g.computeVertexNormals();
  return g;
}

/** Lambert material that flaps and folds the wings per instance (`aWing`: angle, spread) before instancing. */
class BirdMaterial extends THREE.MeshLambertNodeMaterial {
  override setupPosition(builder: THREE.NodeBuilder) {
    const p = positionGeometry;
    const wing = attribute<'float'>('wing', 'float');
    const aWing = attribute<'vec2'>('aWing', 'vec2');
    const a = aWing.x.mul(mix(0.7, 1.15, wing.div(0.28)));
    const r = wing.mul(mix(0.2, 1.0, aWing.y));
    const flapped = vec3(sign(p.x).mul(r.mul(cos(a)).add(0.03)), p.y.add(r.mul(sin(a))), mix(p.z.sub(wing.mul(0.55)), p.z, aWing.y));
    positionLocal.assign(select(wing.greaterThan(0), flapped, p));
    return super.setupPosition(builder);
  }

  override customProgramCacheKey() {
    return 'bird' + super.customProgramCacheKey();
  }
}

type Bird = {
  scale: number;
  pos: THREE.Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  /** wing angle (rad) and spread (0 folded .. 1 open) */
  wing: number;
  spread: number;
  flapT: number;
  visible: number;
};

type Ground = Bird & { vel: THREE.Vector3; mode: 'ground' | 'fly' | 'gone'; timer: number; group: number; pitchT: number };

/** Birds closer than this (m) are the animated models; further ones are the instanced flock. */
const RIG_NEAR = 40;
const FLOCKS = 3;
const PER_FLOCK = 9;
const RAPTORS = 2;
const GROUND_GROUPS = 3;
const PER_GROUP = 4;

/**
 * Birds: flocks wheeling over the land (flap bursts then glides, banking in turns), hawks circling
 * high on thermals, and little ground birds that hop and peck in the meadows and burst into the air
 * when the player comes close.
 */
export function createBirds(world: WildWorld) {
  const total = FLOCKS * PER_FLOCK + RAPTORS + GROUND_GROUPS * PER_GROUP;
  const geo = birdGeometry();
  const wingAttr = new THREE.InstancedBufferAttribute(new Float32Array(total * 2), 2);
  wingAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aWing', wingAttr);
  const mat = new BirdMaterial({ side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(geo, mat, total);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;

  const palette = { flock: ['#2a2a30', '#34302e', '#1f2228'], raptor: ['#5b4330', '#6b5038'], ground: ['#7d5d3c', '#8a6a48', '#a0522d', '#5d5248'] };
  const birds: Bird[] = [];
  const mk = (scale: number, color: string): Bird => {
    const b: Bird = { scale, pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, wing: 0, spread: 1, flapT: Math.random() * 10, visible: 1 };
    mesh.setColorAt(birds.length, new THREE.Color(color).offsetHSL(0, 0, rand(-0.03, 0.03)));
    birds.push(b);
    return b;
  };

  type Flock = { c: THREE.Vector2; target: THREE.Vector2; radius: number; alt: number; speed: number; members: { b: Bird; off: number; rOff: number; hOff: number; glideSeed: number }[] };
  const flocks: Flock[] = [];
  for (let f = 0; f < FLOCKS; f++) {
    const flock: Flock = { c: new THREE.Vector2(), target: new THREE.Vector2(), radius: rand(14, 30), alt: rand(22, 40), speed: rand(0.35, 0.55) * (Math.random() < 0.5 ? -1 : 1), members: [] };
    for (let i = 0; i < PER_FLOCK; i++)
      flock.members.push({ b: mk(rand(0.85, 1.05), palette.flock[i % 3]), off: i * 0.14 + rand(-0.05, 0.05), rOff: rand(-3, 3), hOff: rand(-2, 2), glideSeed: rand(0, 10) });
    flocks.push(flock);
  }
  const raptors = Array.from({ length: RAPTORS }, (_, i) => ({ b: mk(2.6, palette.raptor[i % 2]), c: new THREE.Vector2(), radius: rand(30, 50), alt: rand(50, 70), ang: rand(0, 6), speed: rand(0.12, 0.18) }));
  const ground: Ground[] = [];
  for (let g = 0; g < GROUND_GROUPS; g++)
    for (let i = 0; i < PER_GROUP; i++) {
      const b = mk(rand(0.42, 0.55), palette.ground[(g + i) % 4]) as Ground;
      Object.assign(b, { vel: new THREE.Vector3(), mode: 'gone', timer: rand(0, 4), group: g, pitchT: 0 });
      ground.push(b);
    }

  // swap the simple birds for animated models once they have streamed in
  const firstGround = FLOCKS * PER_FLOCK + RAPTORS;
  const rigs: { fly: AnimalRig; walk: AnimalRig | null; base: number }[] = [];
  let rigsReady = false;
  const group = new THREE.Group();
  void Promise.all(
    birds.map(async (_b, i) => ({ fly: await makeAnimal('dove'), walk: i >= firstGround ? await makeAnimal('pigeon') : null })),
  )
    .then((list) => {
      for (const r of list) {
        r.fly.object.visible = false;
        group.add(r.fly.object);
        if (r.walk) {
          r.walk.object.visible = false;
          r.walk.play('idle');
          group.add(r.walk.object);
        }
        rigs.push({ ...r, base: r.fly.object.scale.x });
      }
      rigsReady = true;
    })
    .catch((e) => console.warn('bird models failed', e));

  let placed = false;
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  const sc = new THREE.Vector3();

  function newFlockTarget(f: Flock, focus: THREE.Vector3) {
    const a = Math.random() * Math.PI * 2;
    const r = rand(30, 110);
    f.target.set(focus.x + Math.cos(a) * r, focus.z + Math.sin(a) * r);
  }

  /** Flap bursts and glides: returns wing angle and advances the bird's flap clock. */
  function flap(b: Bird, dt: number, rate: number, gliding: boolean) {
    if (gliding) {
      b.wing += (0.08 - b.wing) * Math.min(1, dt * 6);
      return;
    }
    b.flapT += dt * rate;
    b.wing = Math.sin(b.flapT * Math.PI * 2) * 0.85 + 0.1;
  }

  const meadowOk = (x: number, z: number) => world.meadow(x, z) > 0.45 && world.heightAt(x, z) > world.waterLevel + 0.5;

  function landGroup(g: number, focus: THREE.Vector3) {
    const p = ringPoint(focus.x, focus.z, 22, 42, meadowOk);
    if (!p) return;
    for (const b of ground) {
      if (b.group !== g) continue;
      b.mode = 'ground';
      b.pos.set(p.x + rand(-1.5, 1.5), 0, p.z + rand(-1.5, 1.5));
      b.pos.y = world.heightAt(b.pos.x, b.pos.z);
      b.yaw = rand(0, Math.PI * 2);
      b.timer = rand(0.2, 1.5);
      b.spread = 0;
      b.wing = 0.3;
    }
  }

  group.add(mesh);
  return {
    mesh: group,
    update(f: WildFrame) {
      const { dt, t, focus } = f;
      const show = THREE.MathUtils.smoothstep(f.day, 0.15, 0.45) * (1 - Math.min(1, f.rain * 1.4));
      if (!placed) {
        for (const fl of flocks) {
          newFlockTarget(fl, focus);
          fl.c.copy(fl.target);
        }
        for (const r of raptors) r.c.set(focus.x + rand(-60, 60), focus.z + rand(-60, 60));
        placed = true;
      }

      for (const fl of flocks) {
        const toT = fl.target.clone().sub(fl.c);
        if (toT.length() < 5 || Math.hypot(fl.c.x - focus.x, fl.c.y - focus.z) > 170) newFlockTarget(fl, focus);
        fl.c.addScaledVector(toT.normalize(), dt * 4.5);
        const groundH = world.heightAt(fl.c.x, fl.c.y);
        for (const mem of fl.members) {
          const b = mem.b;
          const ang = t * fl.speed + mem.off * 2.2;
          const r = fl.radius + mem.rOff + Math.sin(t * 0.3 + mem.glideSeed) * 3;
          const nx = fl.c.x + Math.cos(ang) * r;
          const nz = fl.c.y + Math.sin(ang) * r;
          const ny = Math.max(groundH, world.heightAt(nx, nz)) + fl.alt + mem.hOff + Math.sin(t * 0.7 + mem.glideSeed) * 1.5;
          const dx = nx - b.pos.x;
          const dz = nz - b.pos.z;
          if (dx * dx + dz * dz > 1e-6 && b.pos.lengthSq() > 0) b.yaw = Math.atan2(dx, dz);
          b.pos.set(nx, ny, nz);
          b.roll = -Math.sign(fl.speed) * 0.35;
          b.pitch = 0;
          b.spread = 1;
          flap(b, dt, 4.2, Math.sin(t * 0.6 + mem.glideSeed) > 0.35);
          b.visible = show;
        }
      }

      for (const r of raptors) {
        r.ang += dt * r.speed;
        if (Math.hypot(r.c.x - focus.x, r.c.y - focus.z) > 140) r.c.set(focus.x + rand(-60, 60), focus.z + rand(-60, 60));
        const b = r.b;
        const nx = r.c.x + Math.cos(r.ang) * r.radius;
        const nz = r.c.y + Math.sin(r.ang) * r.radius;
        b.yaw = Math.atan2(-Math.sin(r.ang), Math.cos(r.ang));
        b.pos.set(nx, world.heightAt(r.c.x, r.c.y) + r.alt + Math.sin(t * 0.2) * 4, nz);
        b.roll = 0.3;
        b.spread = 1;
        flap(b, dt, 1.6, Math.sin(t * 0.25 + r.radius) > -0.7);
        b.visible = show;
      }

      // ground birds: hop and peck, then flush together when the player comes near
      for (let g = 0; g < GROUND_GROUPS; g++) {
        const members = ground.filter((b) => b.group === g);
        const lead = members[0];
        if (lead.mode === 'gone') {
          lead.timer -= dt;
          if (lead.timer <= 0 && show > 0.5) landGroup(g, focus);
          continue;
        }
        if (lead.mode === 'ground') {
          const d = Math.min(...members.map((b) => Math.hypot(b.pos.x - focus.x, b.pos.z - focus.z)));
          const scare = f.threat > 4.5 ? 10 : 5.5;
          if (d < scare || d > 60 || show < 0.3) {
            for (const b of members) {
              const away = Math.atan2(b.pos.x - focus.x, b.pos.z - focus.z) + rand(-0.6, 0.6);
              b.mode = 'fly';
              b.vel.set(Math.sin(away) * rand(5, 7), rand(3.5, 5), Math.cos(away) * rand(5, 7));
              b.timer = rand(4, 6);
              b.flapT = rand(0, 1);
            }
            if (d > 60 || show < 0.3) for (const b of members) b.mode = 'gone';
            else animalSounds.takeoff(lead.pos, members.length);
          }
        }
        let allGone = true;
        for (const b of members) {
          if (b.mode === 'ground') {
            allGone = false;
            b.timer -= dt;
            b.pitchT = Math.max(0, b.pitchT - dt);
            if (b.timer <= 0) {
              const roll = Math.random();
              if (roll < 0.45) {
                // hop forward
                const step = rand(0.12, 0.3);
                b.pos.x += Math.sin(b.yaw) * step;
                b.pos.z += Math.cos(b.yaw) * step;
                b.pitchT = 0.15;
              } else if (roll < 0.8) b.pitchT = 0.35; // peck
              else b.yaw += rand(-1.5, 1.5);
              b.timer = rand(0.25, 1.1);
            }
            const hop = b.pitchT > 0 && b.pitchT < 0.16 ? Math.sin((b.pitchT / 0.15) * Math.PI) * 0.06 : 0;
            b.pos.y = world.heightAt(b.pos.x, b.pos.z) + 0.02 + hop;
            b.pitch = b.pitchT > 0.16 ? 0.6 : -0.15;
            b.roll = 0;
            b.spread = 0;
            b.wing = 0.25;
            b.visible = 1;
            animalSounds.idle(b, g % 2 ? 'dove' : 'pigeon', b.pos, t);
          } else if (b.mode === 'fly') {
            allGone = false;
            b.timer -= dt;
            b.vel.y += dt * 0.4;
            b.pos.addScaledVector(b.vel, dt);
            b.yaw = Math.atan2(b.vel.x, b.vel.z);
            b.pitch = -0.4;
            b.spread = Math.min(1, b.spread + dt * 8);
            flap(b, dt, 9, false);
            if (b.timer <= 0) b.mode = 'gone';
          }
        }
        if (allGone && (lead.mode as Ground['mode']) === 'gone') {
          lead.timer = rand(8, 20);
          for (const b of members) b.visible = 0;
        }
      }
      for (const b of ground) if (b.mode === 'gone') b.visible = 0;

      // close birds are the real animated models; further out (where a dove is a few pixels) the light
      // instanced flock with shader wings stands in, saving thousands of bone updates a frame
      mesh.visible = true;
      birds.forEach((b, i) => {
        const dist = Math.hypot(b.pos.x - f.focus.x, b.pos.y - f.focus.y, b.pos.z - f.focus.z);
        let rigged = false;
        if (rigsReady) {
          const r = rigs[i];
          const onGround = i >= firstGround && (b as Ground).mode === 'ground';
          rigged = dist < RIG_NEAR || (onGround && !!r.walk);
          const air = r.fly.object;
          const feet = r.walk?.object;
          air.visible = rigged && b.visible > 0.01 && !onGround;
          if (feet) feet.visible = rigged && b.visible > 0.01 && onGround;
          const o = onGround && feet ? feet : air;
          if (rigged) {
            o.position.copy(b.pos);
            o.rotation.set(onGround ? 0 : b.pitch, b.yaw, b.roll, 'YXZ');
            if (!onGround) o.scale.setScalar(r.base * b.scale);
            // flapping drives the clip; gliding nearly freezes the wings
            const flapping = Math.abs(b.wing - 0.08) > 0.02;
            r.fly.play('walk', flapping ? 1.1 : 0.08);
            if (o.visible) (onGround && r.walk ? r.walk : r.fly).update(f.dt, dist, false);
          }
        }
        e.set(b.pitch, b.yaw, b.roll);
        q.setFromEuler(e);
        mesh.setMatrixAt(i, m.compose(b.pos, q, sc.setScalar(rigged ? 1e-5 : b.scale * b.visible + 1e-5)));
        wingAttr.setXY(i, b.wing, b.spread);
      });
      mesh.instanceMatrix.needsUpdate = true;
      wingAttr.needsUpdate = true;
    },
  };
}
