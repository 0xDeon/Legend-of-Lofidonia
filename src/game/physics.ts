import * as THREE from 'three/webgpu';

/**
 * A small rigid-body world for wreckage: every body is a few spheres fixed in its own frame (a chunk
 * is one, a trunk is a row of them), so contacts push at the right point and things tip, roll and
 * topple. Bodies land on the (deformable) ground and on each other, settle and go to sleep. Fixed
 * bodies (stumps, walls left standing) have infinite mass. The pool has a cap: the oldest wreckage is
 * dropped when it is full.
 */

const G = 18;
const SUB = 2;

export type Sphere = [number, number, number, number];

export type Body = {
  id: number;
  p: THREE.Vector3;
  v: THREE.Vector3;
  q: THREE.Quaternion;
  w: THREE.Vector3;
  spheres: Sphere[];
  /** Bounding radius round p. */
  reach: number;
  invMass: number;
  invI: number;
  asleep: boolean;
  /** Rubble: grinds to a stop on the ground instead of rolling like a ball. */
  rough: boolean;
  still: number;
  /** Anything to keep with the body (its mesh). */
  data?: unknown;
  removed?: boolean;
};

export function createPhysics(ground: (x: number, z: number) => number, cap = 400) {
  const bodies: Body[] = [];
  let nextId = 1;
  const onRemove = new Set<(b: Body) => void>();
  const tmp = new THREE.Vector3();
  const r = new THREE.Vector3();
  const vRel = new THREE.Vector3();
  const cross = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const dq = new THREE.Quaternion();
  const n = new THREE.Vector3();
  const sa = new THREE.Vector3();
  const sb = new THREE.Vector3();

  const worldSphere = (b: Body, s: Sphere, out: THREE.Vector3) => out.set(s[0], s[1], s[2]).applyQuaternion(b.q).add(b.p);

  /** Push body `b` at world point `at` (offset `rr` from its middle) along unit `nn`; returns the impulse. */
  function impulse(b: Body, rr: THREE.Vector3, nn: THREE.Vector3, e: number, mu: number, other?: Body, rr2?: THREE.Vector3) {
    vRel.copy(b.v).add(cross.crossVectors(b.w, rr));
    if (other && rr2) vRel.sub(other.v).sub(cross.crossVectors(other.w, rr2));
    const vn = vRel.dot(nn);
    if (vn >= 0) return 0;
    const k = (o: Body, x: THREE.Vector3) => o.invMass + o.invI * cross.crossVectors(x, nn).lengthSq();
    const denom = k(b, rr) + (other && rr2 ? k(other, rr2) : 0);
    if (denom <= 0) return 0;
    const j = (-(1 + e) * vn) / denom;
    const apply = (o: Body, x: THREE.Vector3, s: number, dir: THREE.Vector3, mag: number) => {
      o.v.addScaledVector(dir, s * mag * o.invMass);
      o.w.addScaledVector(cross.crossVectors(x, dir), s * mag * o.invI);
    };
    apply(b, rr, 1, nn, j);
    if (other && rr2) apply(other, rr2, -1, nn, j);
    // friction along the slide
    tan.copy(vRel).addScaledVector(nn, -vn);
    const vt = tan.length();
    if (vt > 1e-5) {
      tan.divideScalar(-vt);
      const kt = b.invMass + b.invI * cross.crossVectors(rr, tan).lengthSq() + (other && rr2 ? other.invMass + other.invI * cross.crossVectors(rr2, tan).lengthSq() : 0);
      const jt = Math.min(vt / Math.max(kt, 1e-6), mu * j);
      apply(b, rr, 1, tan, jt);
      if (other && rr2) apply(other, rr2, -1, tan, jt);
    }
    return j;
  }

  const wake = (b: Body) => {
    b.asleep = false;
    b.still = 0;
  };

  function sub(dt: number) {
    for (const b of bodies) {
      if (b.asleep || !b.invMass) continue;
      b.v.y -= G * dt;
      b.p.addScaledVector(b.v, dt);
      const wl = b.w.length();
      if (wl > 1e-6) {
        dq.setFromAxisAngle(tmp.copy(b.w).divideScalar(wl), wl * dt);
        b.q.premultiply(dq).normalize();
      }
      // air and rolling drag
      b.w.multiplyScalar(Math.exp(-0.4 * dt));
    }
    // ground
    for (const b of bodies) {
      if (b.asleep || !b.invMass) continue;
      let touching = false;
      for (const s of b.spheres) {
        worldSphere(b, s, sa);
        const g = ground(sa.x, sa.z);
        const pen = g + s[3] - sa.y;
        if (pen <= 0) continue;
        const e = 0.6;
        n.set(ground(sa.x - e, sa.z) - ground(sa.x + e, sa.z), 2 * e, ground(sa.x, sa.z - e) - ground(sa.x, sa.z + e)).normalize();
        b.p.addScaledVector(n, pen / Math.max(1, b.spheres.length * 0.5));
        r.copy(sa).sub(b.p).addScaledVector(n, -s[3]);
        impulse(b, r, n, 0.25, 0.7);
        touching = true;
      }
      // rubble is not round: on the ground it grinds and tumbles to a stop instead of rolling away,
      // and once slow it grips the slope it lies on
      if (touching && b.rough) {
        const slow = b.v.lengthSq() < 4 && b.w.lengthSq() < 16;
        b.w.multiplyScalar(Math.exp(-(slow ? 16 : 4) * dt));
        tan.copy(b.v).addScaledVector(n, -b.v.dot(n));
        b.v.addScaledVector(tan, -(1 - Math.exp(-(slow ? 14 : 1.6) * dt)));
        if (slow && n.y > 0.7) b.v.addScaledVector(n, -Math.min(0, b.v.dot(n))).addScaledVector(tmp.set(0, G * dt, 0).addScaledVector(n, -G * dt * n.y), 1);
      }
    }
    // each other: broad phase on a hash of bounding spheres
    const cell = 3;
    const grid = new Map<string, Body[]>();
    for (const b of bodies) {
      const x0 = Math.floor((b.p.x - b.reach) / cell);
      const x1 = Math.floor((b.p.x + b.reach) / cell);
      const z0 = Math.floor((b.p.z - b.reach) / cell);
      const z1 = Math.floor((b.p.z + b.reach) / cell);
      for (let i = x0; i <= x1; i++)
        for (let j = z0; j <= z1; j++) {
          const k = `${i},${j}`;
          const list = grid.get(k);
          if (list) list.push(b);
          else grid.set(k, [b]);
        }
    }
    const seen = new Set<number>();
    for (const list of grid.values()) {
      for (let i = 0; i < list.length; i++)
        for (let j = i + 1; j < list.length; j++) {
          let a = list[i];
          let b = list[j];
          if (!a.invMass && !b.invMass) continue;
          if (a.asleep && b.asleep) continue;
          if (a.p.distanceToSquared(b.p) > (a.reach + b.reach) ** 2) continue;
          const key = a.id < b.id ? a.id * 1e6 + b.id : b.id * 1e6 + a.id;
          if (seen.has(key)) continue;
          seen.add(key);
          if (!a.invMass) [a, b] = [b, a];
          for (const s of a.spheres) {
            worldSphere(a, s, sa);
            for (const t of b.spheres) {
              worldSphere(b, t, sb);
              const d = sa.distanceTo(sb);
              const pen = s[3] + t[3] - d;
              if (pen <= 0 || d < 1e-6) continue;
              n.copy(sa).sub(sb).divideScalar(d);
              const total = a.invMass + b.invMass;
              a.p.addScaledVector(n, (pen * a.invMass) / total);
              b.p.addScaledVector(n, (-pen * b.invMass) / total);
              const contact = tmp.copy(sb).addScaledVector(n, t[3]);
              const ra = r.copy(contact).sub(a.p);
              const rb = new THREE.Vector3().copy(contact).sub(b.p);
              if (impulse(a, ra, n, 0.2, 0.6, b, rb) > 0.5) {
                if (a.invMass) wake(a);
                if (b.invMass) wake(b);
              }
            }
          }
        }
    }
    // rest
    for (const b of bodies) {
      if (b.asleep || !b.invMass) continue;
      if (b.v.lengthSq() < 0.04 && b.w.lengthSq() < 0.04) {
        b.still += dt;
        if (b.still > 0.4) {
          b.asleep = true;
          b.v.set(0, 0, 0);
          b.w.set(0, 0, 0);
        }
      } else b.still = 0;
    }
  }

  return {
    bodies,
    /**
     * Add a body at `at`: spheres [x, y, z, radius] in its own frame, `centre` its middle in that
     * frame (default: the spheres' average). Mass Infinity makes it fixed.
     */
    add(o: { at: THREE.Vector3; spheres: Sphere[]; mass: number; q?: THREE.Quaternion; centre?: THREE.Vector3; v?: THREE.Vector3; w?: THREE.Vector3; data?: unknown; rough?: boolean }) {
      const c = o.centre ?? o.spheres.reduce((acc, s) => acc.add(tmp.set(s[0], s[1], s[2])), new THREE.Vector3()).divideScalar(o.spheres.length);
      const spheres = o.spheres.map((s) => [s[0] - c.x, s[1] - c.y, s[2] - c.z, s[3]] as Sphere);
      const q = o.q?.clone() ?? new THREE.Quaternion();
      const p = o.at.clone().add(c.clone().applyQuaternion(q));
      let reach = 0;
      for (const s of spheres) reach = Math.max(reach, Math.hypot(s[0], s[1], s[2]) + s[3]);
      const fixed = !Number.isFinite(o.mass);
      // a solid ball as wide as the body for the turning inertia
      const b: Body = {
        id: nextId++,
        p,
        v: o.v?.clone() ?? new THREE.Vector3(),
        q,
        w: o.w?.clone() ?? new THREE.Vector3(),
        spheres,
        reach,
        invMass: fixed ? 0 : 1 / o.mass,
        invI: fixed ? 0 : 1 / (0.4 * o.mass * reach * reach),
        asleep: false,
        rough: !!o.rough,
        still: 0,
        data: o.data,
      };
      bodies.push(b);
      while (bodies.length > cap) {
        const i = bodies.findIndex((x) => x.invMass > 0);
        const [old] = bodies.splice(i < 0 ? 0 : i, 1);
        old.removed = true;
        for (const f of onRemove) f(old);
      }
      return b;
    },
    remove(b: Body) {
      const i = bodies.indexOf(b);
      if (i < 0) return;
      bodies.splice(i, 1);
      b.removed = true;
      for (const f of onRemove) f(b);
    },
    /** Throw everything near `at` outward and up (a blast through wreckage already lying there). */
    blast(at: THREE.Vector3, radius: number, speed: number) {
      for (const b of bodies) {
        if (!b.invMass) continue;
        const d = b.p.distanceTo(at);
        if (d > radius) continue;
        const k = 1 - d / radius;
        tmp.copy(b.p).sub(at).setY(0).normalize();
        b.v.addScaledVector(tmp, speed * k).y += speed * k * 0.8;
        b.w.add(tmp.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(10 * k));
        wake(b);
      }
    },
    /**
     * A field round `centre` for one step of `dt`: draws loose bodies within `radius` toward it at up
     * to `pull` m/s², swirls them round it at `swirl` and lifts them at `lift` (a black hole, a
     * whirlwind).
     */
    pull(centre: THREE.Vector3, radius: number, pull: number, swirl: number, lift: number, dt: number) {
      for (const b of bodies) {
        if (!b.invMass) continue;
        tmp.copy(centre).sub(b.p);
        const d = tmp.length();
        if (d > radius || d < 0.01) continue;
        const k = 1 - d / radius;
        tmp.divideScalar(d);
        b.v.addScaledVector(tmp, pull * (0.4 + k) * dt);
        b.v.x += (-tmp.z * swirl * (0.3 + k)) * dt;
        b.v.z += (tmp.x * swirl * (0.3 + k)) * dt;
        b.v.y += lift * (0.3 + k) * dt;
        b.w.x += (Math.random() - 0.5) * 6 * dt;
        b.w.z += (Math.random() - 0.5) * 6 * dt;
        wake(b);
      }
    },
    /** The ground changed: wake anything resting there so it settles into the new shape. */
    wakeNear(x: number, z: number, r2: number) {
      for (const b of bodies) if (b.invMass && (b.p.x - x) ** 2 + (b.p.z - z) ** 2 < r2 * r2) wake(b);
    },
    onRemove(f: (b: Body) => void) {
      onRemove.add(f);
    },
    step(dt: number) {
      const h = Math.min(dt, 1 / 30) / SUB;
      for (let i = 0; i < SUB; i++) sub(h);
    },
  };
}

export type Physics = ReturnType<typeof createPhysics>;
