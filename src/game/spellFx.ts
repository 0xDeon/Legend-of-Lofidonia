import * as THREE from 'three/webgpu';
import { abs, normalView, pow } from 'three/tsl';
import { rubbleGeometry } from './rubble';

/** Opacity that fades to nothing at a sphere's rim. */
export const softEdge = pow(abs(normalView.z), 1.6);

/**
 * The look of spells, built from a few pools that are made once and reused: glowing particles and
 * smoke (one instanced quad mesh each, turned to the camera), flying chunks of rock and ice (one
 * instanced mesh), shockwave and warning rings, fireball cores, flashes of light, marks left on the
 * ground, and crescent cuts. On low quality every pool is smaller and there are no lights.
 */

type Ground = (x: number, z: number) => number;

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  draw(c.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const dotTex = () =>
  canvasTex(64, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,1)');
    r.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });

const puffTex = () =>
  canvasTex(64, (g, s) => {
    for (let i = 0; i < 9; i++) {
      const x = s / 2 + (Math.random() - 0.5) * s * 0.35;
      const y = s / 2 + (Math.random() - 0.5) * s * 0.35;
      const r = g.createRadialGradient(x, y, 0, x, y, s * 0.3);
      r.addColorStop(0, 'rgba(255,255,255,0.35)');
      r.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, s, s);
    }
  });

const ringTex = () =>
  canvasTex(256, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, s * 0.3, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(255,255,255,0)');
    r.addColorStop(0.75, 'rgba(255,255,255,0.25)');
    r.addColorStop(0.93, 'rgba(255,255,255,1)');
    r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });

const crescentTex = () =>
  canvasTex(256, (g, s) => {
    // a thin moon: bright along its outer edge, open toward the bottom (the cut travels up the texture)
    g.translate(s / 2, s * 0.62);
    for (let i = 0; i < 26; i++) {
      const k = i / 25;
      g.beginPath();
      g.ellipse(0, 0, s * 0.48, s * 0.5 * (0.55 + 0.45 * k), 0, Math.PI * 1.06, Math.PI * 1.94);
      g.strokeStyle = `rgba(255,255,255,${(0.05 + 0.95 * k ** 3).toFixed(3)})`;
      g.lineWidth = 2 + (1 - k) * 4;
      g.stroke();
    }
  });

const rendTex = () => {
  // a long needle: black core, a white-hot rim, red glow; fat near the front, both tips sharp
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 64;
  const g = c.getContext('2d')!;
  const needle = (hh: number) => {
    g.beginPath();
    g.moveTo(4, 32);
    g.quadraticCurveTo(330, 32 - hh * 2, 508, 32);
    g.quadraticCurveTo(330, 32 + hh * 2, 4, 32);
    g.closePath();
    g.fill();
  };
  g.shadowColor = 'rgba(255,20,36,1)';
  g.shadowBlur = 10;
  g.fillStyle = 'rgba(255,24,40,0.6)';
  needle(15);
  g.shadowBlur = 0;
  g.fillStyle = 'rgba(255,36,50,1)';
  needle(12);
  g.fillStyle = 'rgba(255,190,196,1)';
  needle(10);
  g.fillStyle = 'rgba(0,0,0,1)';
  needle(8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

/** A sword's cut: a straight blade of light, fattest just ahead of its middle and sharp at both tips, black through its heart, red at its edges. */
export const swingTex = () => {
  const W = 512;
  const H = 128;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  const blade = (hh: number, fill: string, blur = 0) => {
    g.beginPath();
    g.moveTo(6, H / 2);
    g.quadraticCurveTo(W * 0.62, H / 2 - hh * 2, W - 6, H / 2);
    g.quadraticCurveTo(W * 0.62, H / 2 + hh * 2, 6, H / 2);
    g.closePath();
    g.shadowColor = fill;
    g.shadowBlur = blur;
    g.fillStyle = fill;
    g.fill();
    g.shadowBlur = 0;
  };
  blade(24, 'rgba(255,24,40,0.7)', 18);
  blade(19, 'rgba(255,36,50,1)');
  blade(16, 'rgba(255,196,200,1)');
  blade(13, 'rgba(0,0,0,1)');
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

const scorchTex = () =>
  canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(10,8,6,0.95)');
    r.addColorStop(0.55, 'rgba(25,18,12,0.7)');
    r.addColorStop(1, 'rgba(30,20,10,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = s * (0.2 + Math.random() * 0.25);
      g.fillStyle = 'rgba(15,10,6,0.6)';
      g.beginPath();
      g.arc(s / 2 + Math.cos(a) * d, s / 2 + Math.sin(a) * d, 2 + Math.random() * 7, 0, Math.PI * 2);
      g.fill();
    }
  });

const frostTex = () =>
  canvasTex(128, (g, s) => {
    const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    r.addColorStop(0, 'rgba(235,248,255,0.9)');
    r.addColorStop(0.6, 'rgba(200,235,255,0.55)');
    r.addColorStop(1, 'rgba(200,235,255,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(255,255,255,0.8)';
    g.lineWidth = 1.5;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.beginPath();
      g.moveTo(s / 2, s / 2);
      g.lineTo(s / 2 + Math.cos(a) * s * 0.45, s / 2 + Math.sin(a) * s * 0.45);
      g.stroke();
    }
  });

const cutTex = () =>
  canvasTex(128, (g, s) => {
    const r = g.createLinearGradient(0, 0, 0, s);
    r.addColorStop(0, 'rgba(20,10,8,0)');
    r.addColorStop(0.42, 'rgba(20,10,8,0.2)');
    r.addColorStop(0.5, 'rgba(15,6,4,0.95)');
    r.addColorStop(0.58, 'rgba(20,10,8,0.2)');
    r.addColorStop(1, 'rgba(20,10,8,0)');
    g.fillStyle = r;
    g.fillRect(0, 0, s, s);
  });

export type DecalKind = 'scorch' | 'frost' | 'cut';
export type DebrisKind = 'rock' | 'dirt' | 'ice' | 'gold' | 'leaf';

const DEBRIS_COLOURS: Record<DebrisKind, number[]> = {
  rock: [0x6b665e, 0x7a7266, 0x5a554d, 0x8a8174],
  dirt: [0x5b4330, 0x6e5238, 0x4a3626, 0x3f5a2a],
  ice: [0xcdeeff, 0xa8dcff, 0xe8f8ff, 0x8fcbf0],
  gold: [0xffd25a, 0xffe7a0, 0xffb42a, 0xfff2c8],
  leaf: [0x3f6a2a, 0x557d33, 0x2f5220, 0x6e8f3a],
};

export function createSpellFx(scene: THREE.Scene, ground: Ground, low: boolean) {
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const tmpC = new THREE.Color();
  const zeroM = new THREE.Matrix4().makeScale(0, 0, 0);

  // --- glow particles and smoke: instanced quads turned to the camera ---
  type P = { on: boolean; p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; size: number; grow: number; g: number; drag: number; c: THREE.Color };
  function particlePool(n: number, map: THREE.Texture, blending: THREE.Blending) {
    const mesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, blending, fog: false }),
      n,
    );
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.renderOrder = 10;
    for (let i = 0; i < n; i++) {
      mesh.setMatrixAt(i, zeroM);
      mesh.setColorAt(i, tmpC.set(0));
    }
    scene.add(mesh);
    const ps: P[] = Array.from({ length: n }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), age: 0, life: 1, size: 1, grow: 0, g: 0, drag: 0, c: new THREE.Color() }));
    let next = 0;
    return {
      mesh,
      emit(at: THREE.Vector3, v: THREE.Vector3, life: number, size: number, colour: THREE.ColorRepresentation, g = 0, drag = 1, grow = 0) {
        const q = ps[next++ % n];
        q.on = true;
        q.p.copy(at);
        q.v.copy(v);
        q.age = 0;
        q.life = life;
        q.size = size;
        q.grow = grow;
        q.g = g;
        q.drag = drag;
        q.c.set(colour);
      },
      update(dt: number, cam: THREE.Camera, additive: boolean) {
        tmpQ.copy(cam.quaternion);
        for (let i = 0; i < n; i++) {
          const q = ps[i];
          if (!q.on) continue;
          q.age += dt;
          if (q.age >= q.life) {
            q.on = false;
            mesh.setMatrixAt(i, zeroM);
            continue;
          }
          q.v.y -= q.g * dt;
          q.v.multiplyScalar(Math.exp(-q.drag * dt));
          q.p.addScaledVector(q.v, dt);
          const k = 1 - q.age / q.life;
          const s = q.size * (1 + q.grow * (1 - k)) * (additive ? 0.5 + 0.5 * k : 1);
          tmpM.compose(q.p, tmpQ, tmpS.set(s, s, s));
          mesh.setMatrixAt(i, tmpM);
          // additive fades to black; smoke fades by thinning toward the sky's light
          mesh.setColorAt(i, additive ? tmpC.copy(q.c).multiplyScalar(k * k) : tmpC.copy(q.c).lerp(new THREE.Color(0xb8b4ac), 1 - k));
        }
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      },
    };
  }
  const glow = particlePool(low ? 220 : 700, dotTex(), THREE.AdditiveBlending);
  const smoke = particlePool(low ? 40 : 140, puffTex(), THREE.NormalBlending);

  // --- debris: chunks thrown out that bounce, roll to rest, then sink away ---
  const DEBRIS = low ? 70 : 240;
  const debrisMesh = new THREE.InstancedMesh(
    rubbleGeometry(7).scale(0.5, 0.5, 0.5),
    new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }),
    DEBRIS,
  );
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  debrisMesh.frustumCulled = false;
  debrisMesh.castShadow = !low;
  for (let i = 0; i < DEBRIS; i++) {
    debrisMesh.setMatrixAt(i, zeroM);
    debrisMesh.setColorAt(i, tmpC.set(0x777777));
  }
  scene.add(debrisMesh);
  type D = { on: boolean; p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; size: number; shape: THREE.Vector3; age: number; life: number; rest: number };
  const debris: D[] = Array.from({ length: DEBRIS }, () => ({ on: false, p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), size: 0.2, shape: new THREE.Vector3(1, 1, 1), age: 0, life: 6, rest: 0 }));
  let nextDebris = 0;
  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3();

  // --- rings: shockwaves (flat, growing) and warnings (pulsing) ---
  const ringT = ringTex();
  const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  type R = { m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; at: number; secs: number; from: number; to: number; c: THREE.Color; pulse: boolean; on: boolean; follow?: () => THREE.Vector3 | null };
  const rings: R[] = Array.from({ length: 14 }, () => {
    const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ map: ringT, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, side: THREE.DoubleSide }));
    m.visible = false;
    m.renderOrder = 9;
    scene.add(m);
    return { m, at: 0, secs: 1, from: 1, to: 2, c: new THREE.Color(), pulse: false, on: false };
  });
  let nextRing = 0;


  // --- light: a few point lights kept in the scene at zero, so a flash never recompiles a shader ---
  type L = { l: THREE.PointLight; at: number; secs: number; peak: number };
  const lights: L[] = low
    ? []
    : Array.from({ length: 3 }, () => {
        const l = new THREE.PointLight(0xffffff, 0, 40, 1.6);
        l.castShadow = false;
        scene.add(l);
        return { l, at: -10, secs: 1, peak: 0 };
      });
  let nextLight = 0;

  // --- marks on the ground ---
  const decalTex: Record<DecalKind, THREE.Texture> = { scorch: scorchTex(), frost: frostTex(), cut: cutTex() };
  const decalGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  type Dc = { m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; at: number; on: boolean; opacity: number; lasts: number };
  const decals: Dc[] = Array.from({ length: low ? 24 : 64 }, () => {
    const m = new THREE.Mesh(decalGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
    m.visible = false;
    m.renderOrder = 1;
    scene.add(m);
    return { m, at: 0, on: false, opacity: 1, lasts: 40 };
  });
  let nextDecal = 0;

  // --- crescent cuts ---
  const crescent = crescentTex();
  const slashGeo = new THREE.PlaneGeometry(1, 1);
  type S = { m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; at: number; secs: number; on: boolean; v: THREE.Vector3; size: number; grow: number; c: THREE.Color };
  const slashes: S[] = Array.from({ length: 28 }, () => {
    const m = new THREE.Mesh(slashGeo, new THREE.MeshBasicMaterial({ map: crescent, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    m.visible = false;
    m.renderOrder = 11;
    scene.add(m);
    return { m, at: 0, secs: 0.3, on: false, v: new THREE.Vector3(), size: 1, grow: 0, c: new THREE.Color() };
  });
  let nextSlash = 0;

  // --- swings: red sword cuts with a black heart (normal blending, so the black shows) ---
  const swing = swingTex();
  const swings: S[] = Array.from({ length: low ? 24 : 64 }, () => {
    const m = new THREE.Mesh(slashGeo, new THREE.MeshBasicMaterial({ map: swing, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    m.visible = false;
    m.renderOrder = 12;
    scene.add(m);
    return { m, at: 0, secs: 0.3, on: false, v: new THREE.Vector3(), size: 1, grow: 0, c: new THREE.Color() };
  });
  let nextSwing = 0;

  // --- rends: straight red cuts with a black core, drawn across in a blink, then closing up ---
  const RENDS = low ? 70 : 240;
  const rendMesh = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0),
    new THREE.MeshBasicMaterial({ map: rendTex(), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }),
    RENDS,
  );
  rendMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rendMesh.frustumCulled = false;
  rendMesh.renderOrder = 12;
  for (let i = 0; i < RENDS; i++) {
    rendMesh.setMatrixAt(i, zeroM);
    rendMesh.setColorAt(i, tmpC.set(0));
  }
  scene.add(rendMesh);
  type Rd = { on: boolean; at: number; secs: number; from: THREE.Vector3; dir: THREE.Vector3; len: number; w: number; drawn: number };
  const rends: Rd[] = Array.from({ length: RENDS }, () => ({ on: false, at: 0, secs: 0.4, from: new THREE.Vector3(), dir: new THREE.Vector3(), len: 1, w: 1, drawn: 0.05 }));
  let nextRend = 0;
  const rx = new THREE.Vector3();
  const ry = new THREE.Vector3();
  const rz = new THREE.Vector3();
  const rm = new THREE.Matrix4();
  const basis = new THREE.Matrix4();
  const bx = new THREE.Vector3();
  const by = new THREE.Vector3();
  const bz = new THREE.Vector3();

  let now = 0;
  const v3 = new THREE.Vector3();
  const p3 = new THREE.Vector3();
  const rnd = (a: number, b: number) => a + Math.random() * (b - a);
  const scale = low ? 0.35 : 1;

  const api = {
    low,
    /** Glowing bits flung out from `at`. */
    sparks(at: THREE.Vector3, n: number, colour: THREE.ColorRepresentation, speed: number, o: { up?: number; life?: number; size?: number; g?: number; drag?: number; white?: boolean } = {}) {
      const count = Math.max(1, Math.round(n * scale));
      for (let i = 0; i < count; i++) {
        v3.set(rnd(-1, 1), rnd(-0.2, 1) + (o.up ?? 0.3), rnd(-1, 1)).normalize().multiplyScalar(speed * rnd(0.35, 1));
        glow.emit(at, v3, (o.life ?? 0.7) * rnd(0.6, 1.2), (o.size ?? 0.25) * rnd(0.6, 1.4), o.white && i % 3 === 0 ? 0xffffff : colour, o.g ?? 9, o.drag ?? 1.5);
      }
    },
    /** One glowing particle with its own path (orb trails, aura flames, motes drawn into a charge). */
    mote(at: THREE.Vector3, v: THREE.Vector3, life: number, size: number, colour: THREE.ColorRepresentation, g = 0, drag = 0, grow = 0) {
      glow.emit(at, v, life, size, colour, g, drag, grow);
    },
    smoke(at: THREE.Vector3, n: number, size = 2, colour: THREE.ColorRepresentation = 0x3a3633) {
      const count = Math.max(1, Math.round(n * scale));
      for (let i = 0; i < count; i++) {
        v3.set(rnd(-1, 1), rnd(0.6, 1.8), rnd(-1, 1)).multiplyScalar(rnd(0.6, 2.2));
        smoke.emit(v3.clone().multiplyScalar(0.3).add(at), v3, rnd(1.6, 3.2), size * rnd(0.6, 1.3), colour, -0.4, 1.2, 1.4);
      }
    },
    debris(at: THREE.Vector3, n: number, speed: number, kind: DebrisKind, o: { up?: number; size?: number; dir?: THREE.Vector3; spread?: number } = {}) {
      const count = Math.max(1, Math.round(n * scale));
      const cols = DEBRIS_COLOURS[kind];
      for (let i = 0; i < count; i++) {
        const d = debris[nextDebris];
        debrisMesh.setColorAt(nextDebris, tmpC.set(cols[i % cols.length]));
        nextDebris = (nextDebris + 1) % DEBRIS;
        d.on = true;
        d.p.copy(at).add(v3.set(rnd(-0.4, 0.4), rnd(0, 0.4), rnd(-0.4, 0.4)));
        if (o.dir) {
          const sp = o.spread ?? 0.5;
          d.v.copy(o.dir).add(v3.set(rnd(-sp, sp), rnd(0, sp) + (o.up ?? 0.6), rnd(-sp, sp))).normalize().multiplyScalar(speed * rnd(0.4, 1.1));
        } else d.v.set(rnd(-1, 1), rnd(0.3, 1) + (o.up ?? 0.8), rnd(-1, 1)).normalize().multiplyScalar(speed * rnd(0.4, 1.1));
        d.q.setFromEuler(new THREE.Euler(rnd(0, 6.3), rnd(0, 6.3), rnd(0, 6.3)));
        d.w.set(rnd(-12, 12), rnd(-12, 12), rnd(-12, 12));
        d.size = (o.size ?? 0.35) * rnd(0.4, 1.3);
        d.shape.set(rnd(0.5, 1.5), rnd(0.35, 1), rnd(0.5, 1.4));
        d.age = 0;
        d.life = rnd(4, 7);
        d.rest = 0;
      }
      if (debrisMesh.instanceColor) debrisMesh.instanceColor.needsUpdate = true;
    },
    /** A flat ring on the ground growing from `from` to `to` metres across `secs`; `pulse`: a warning that throbs instead. */
    ring(at: THREE.Vector3, colour: THREE.ColorRepresentation, from: number, to: number, secs: number, pulse = false, follow?: () => THREE.Vector3 | null) {
      const r = rings[nextRing++ % rings.length];
      r.on = true;
      r.at = now;
      r.secs = secs;
      r.from = from;
      r.to = to;
      r.pulse = pulse;
      r.follow = follow;
      r.c.set(colour);
      r.m.position.copy(at);
      r.m.rotation.set(0, 0, 0);
      r.m.visible = true;
      return r;
    },
    /** A ring standing upright, facing `normal` (the blast front of a projectile). */
    wall(at: THREE.Vector3, normal: THREE.Vector3, colour: THREE.ColorRepresentation, from: number, to: number, secs: number) {
      const r = api.ring(at, colour, from, to, secs);
      r.m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
      return r;
    },
    /**
     * A fireball: a cluster of soft glowing puffs bursting out from `from` to `to` metres across over
     * `secs`, hot white in the middle, the spell's colour at the edge. No hard rim, unlike a sphere.
     */
    ball(at: THREE.Vector3, colour: THREE.ColorRepresentation, from: number, to: number, secs: number) {
      const n = Math.max(6, Math.round((low ? 12 : 34) * scale));
      for (let i = 0; i < n; i++) {
        v3.set(rnd(-1, 1), rnd(-0.5, 1), rnd(-1, 1)).normalize();
        const r = rnd(0.2, 1);
        p3.copy(at).addScaledVector(v3, from * 0.5 * r);
        v3.multiplyScalar(((to - from) / secs) * r * 0.7);
        glow.emit(p3, v3, secs * rnd(0.8, 1.4), to * rnd(0.4, 0.75), i % 4 === 0 ? 0xffffff : i % 4 === 1 ? 0xffe0a0 : colour, 0, 2.2, 0.6);
      }
    },
    flash(at: THREE.Vector3, colour: THREE.ColorRepresentation, peak: number, secs: number) {
      if (!lights.length) return;
      const L = lights[nextLight++ % lights.length];
      L.l.position.copy(at);
      L.l.color.set(colour);
      L.at = now;
      L.secs = secs;
      L.peak = peak;
    },
    /** A mark on the ground at x, z; `len` stretches it into a line along `yaw` (cuts and trenches). */
    decal(x: number, z: number, kind: DecalKind, size: number, yaw = Math.random() * Math.PI * 2, len = 1, lasts = 40) {
      const d = decals[nextDecal++ % decals.length];
      d.on = true;
      d.at = now;
      d.lasts = lasts;
      d.opacity = kind === 'frost' ? 0.85 : 0.9;
      d.m.material.map = decalTex[kind];
      d.m.material.needsUpdate = true;
      d.m.material.opacity = d.opacity;
      d.m.position.set(x, ground(x, z) + 0.04, z);
      d.m.rotation.y = yaw;
      d.m.scale.set(size, 1, size * len);
      d.m.visible = true;
    },
    /** A red-and-black sword cut: like `slash`, bulging along `dir` with its edge along `edge`. */
    cut(at: THREE.Vector3, dir: THREE.Vector3, edge: THREE.Vector3, size: number, secs: number, speed = 0, grow = 0.4) {
      const s = swings[nextSwing++ % swings.length];
      s.on = true;
      s.at = now;
      s.secs = secs;
      s.size = size;
      s.grow = grow;
      s.v.copy(dir).multiplyScalar(speed);
      bx.copy(edge).normalize();
      by.copy(dir).normalize();
      bz.crossVectors(bx, by).normalize();
      bx.crossVectors(by, bz).normalize();
      basis.makeBasis(bx, by, bz);
      s.m.quaternion.setFromRotationMatrix(basis);
      s.m.position.copy(at);
      s.m.visible = true;
    },
    /** A straight red cut with a black core from `from` along unit `dir`, `len` long, drawn in `drawn` secs, gone after `secs`. */
    rend(from: THREE.Vector3, dir: THREE.Vector3, len: number, w: number, secs: number, drawn = 0.05) {
      const r = rends[nextRend++ % RENDS];
      r.on = true;
      r.at = now;
      r.secs = secs;
      r.from.copy(from);
      r.dir.copy(dir).normalize();
      r.len = len;
      r.w = w;
      r.drawn = drawn;
    },
    /**
     * A crescent cut at `at`, bulging along unit `dir`, its edge along `edge`. It flies on at `speed`
     * and widens as it goes, gone after `secs`.
     */
    slash(at: THREE.Vector3, dir: THREE.Vector3, edge: THREE.Vector3, colour: THREE.ColorRepresentation, size: number, secs: number, speed = 0, grow = 0.5) {
      const s = slashes[nextSlash++ % slashes.length];
      s.on = true;
      s.at = now;
      s.secs = secs;
      s.size = size;
      s.grow = grow;
      s.c.set(colour);
      s.v.copy(dir).multiplyScalar(speed);
      bx.copy(edge).normalize();
      by.copy(dir).normalize();
      bz.crossVectors(bx, by).normalize();
      bx.crossVectors(by, bz).normalize();
      basis.makeBasis(bx, by, bz);
      s.m.quaternion.setFromRotationMatrix(basis);
      s.m.position.copy(at);
      s.m.visible = true;
    },
    update(dt: number, t: number, cam: THREE.Camera) {
      now = t;
      glow.update(dt, cam, true);
      smoke.update(dt, cam, false);

      for (let i = 0; i < RENDS; i++) {
        const r = rends[i];
        if (!r.on) continue;
        const age = now - r.at;
        if (age >= r.secs) {
          r.on = false;
          rendMesh.setMatrixAt(i, zeroM);
          continue;
        }
        const drawn = Math.min(1, age / r.drawn);
        const k = Math.max(0, (age - r.drawn) / Math.max(0.01, r.secs - r.drawn));
        // long axis along the cut, face turned to the camera round it
        rx.copy(r.dir);
        rz.copy(cam.position).sub(r.from);
        rz.addScaledVector(rx, -rz.dot(rx));
        if (rz.lengthSq() < 1e-6) rz.set(0, 1, 0);
        rz.normalize();
        ry.crossVectors(rz, rx);
        const wNow = r.w * (k < 0.15 ? 1 + k * 2 : 1.3 * (1 - (k - 0.15) / 0.85) ** 1.5);
        rm.makeBasis(rx.multiplyScalar(r.len * drawn), ry.multiplyScalar(wNow), rz);
        rm.setPosition(r.from);
        rendMesh.setMatrixAt(i, rm);
        rendMesh.setColorAt(i, tmpC.setScalar(1.6 + 3 * (1 - k)));
      }
      rendMesh.instanceMatrix.needsUpdate = true;
      if (rendMesh.instanceColor) rendMesh.instanceColor.needsUpdate = true;

      for (let i = 0; i < DEBRIS; i++) {
        const d = debris[i];
        if (!d.on) continue;
        d.age += dt;
        if (d.age > d.life) {
          d.on = false;
          debrisMesh.setMatrixAt(i, zeroM);
          continue;
        }
        const g = ground(d.p.x, d.p.z);
        if (d.rest < 1) {
          d.v.y -= 18 * dt;
          d.p.addScaledVector(d.v, dt);
          if (d.p.y < g + d.size * 0.5) {
            d.p.y = g + d.size * 0.5;
            if (Math.abs(d.v.y) < 1.2) d.rest = 1;
            d.v.y = -d.v.y * 0.35;
            d.v.x *= 0.6;
            d.v.z *= 0.6;
            d.w.multiplyScalar(0.6);
          }
          const w = d.w.length();
          if (w > 0.01) d.q.premultiply(spin.setFromAxisAngle(axis.copy(d.w).divideScalar(w), w * dt));
        } else d.p.y = g + d.size * 0.5 - Math.max(0, d.age - d.life + 1.2) * d.size * 0.9;
        tmpM.compose(d.p, d.q, tmpS.copy(d.shape).multiplyScalar(d.size));
        debrisMesh.setMatrixAt(i, tmpM);
      }
      debrisMesh.instanceMatrix.needsUpdate = true;

      for (const r of rings) {
        if (!r.on) continue;
        const k = (now - r.at) / r.secs;
        if (k >= 1) {
          r.on = false;
          r.m.visible = false;
          continue;
        }
        const f = r.follow?.();
        if (f) r.m.position.copy(f);
        if (r.pulse) {
          const throb = 0.5 + 0.5 * Math.sin(now * (10 + k * 30));
          r.m.scale.setScalar(r.from + (r.to - r.from) * (1 - k) * 0.15);
          r.m.material.color.copy(r.c).multiplyScalar(0.6 + throb * 1.6);
        } else {
          const e = 1 - (1 - k) ** 3;
          r.m.scale.setScalar(r.from + (r.to - r.from) * e);
          r.m.material.color.copy(r.c).multiplyScalar(2.2 * (1 - k) ** 1.5);
        }
      }

      for (const L of lights) {
        const k = (now - L.at) / L.secs;
        L.l.intensity = k >= 0 && k < 1 ? L.peak * (1 - k) ** 2 : 0;
      }

      for (const d of decals) {
        if (!d.on) continue;
        const age = now - d.at;
        if (age > d.lasts) {
          d.on = false;
          d.m.visible = false;
        } else if (age > d.lasts - 8) d.m.material.opacity = d.opacity * (d.lasts - age) / 8;
      }

      for (const s of swings) {
        if (!s.on) continue;
        const k = (now - s.at) / s.secs;
        if (k >= 1) {
          s.on = false;
          s.m.visible = false;
          continue;
        }
        s.m.position.addScaledVector(s.v, dt);
        // snaps open, then thins away along its length
        const sz = s.size * (1 + s.grow * k);
        s.m.scale.set(sz * Math.min(1, k * 12), sz * 0.25 * (1 - k * k), 1);
        s.m.material.color.setScalar(1.4 + 3 * (1 - k));
      }

      for (const s of slashes) {
        if (!s.on) continue;
        const k = (now - s.at) / s.secs;
        if (k >= 1) {
          s.on = false;
          s.m.visible = false;
          continue;
        }
        s.m.position.addScaledVector(s.v, dt);
        const sz = s.size * (1 + s.grow * k);
        s.m.scale.set(sz, sz * 0.55, 1);
        s.m.material.color.copy(s.c).lerp(tmpC.set(0xffffff), 0.5 * (1 - k)).multiplyScalar(2.6 * (1 - k * k));
      }
    },
    dispose() {
      scene.remove(glow.mesh, smoke.mesh, debrisMesh, ...rings.map((r) => r.m), ...lights.map((l) => l.l), ...decals.map((d) => d.m), ...slashes.map((s) => s.m), ...swings.map((s) => s.m), rendMesh);
    },
  };
  return api;
}

export type SpellFx = ReturnType<typeof createSpellFx>;
