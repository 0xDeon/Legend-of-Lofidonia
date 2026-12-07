import * as THREE from 'three/webgpu';

/**
 * Magic circles: rings of runes drawn in light, laid on the ground, stacked in the sky over a target
 * or standing in front of the hand that casts. Each is drawn once into a canvas (rings, a star of
 * `sides` points, runes round the bands, small circles at the star's points) and reused; on screen
 * it opens out from nothing, turns, throbs and fades.
 */

const cache = new Map<string, THREE.CanvasTexture>();

function rune(g: CanvasRenderingContext2D, x: number, y: number, s: number, seed: number) {
  // a little glyph of 2-4 strokes, the same for the same seed
  let k = seed * 9301 + 49297;
  const r = () => ((k = (k * 9301 + 49297) % 233280) / 233280);
  g.beginPath();
  const n = 2 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    const a = [x + (r() - 0.5) * s, y + (r() - 0.5) * s];
    const b = [x + (r() - 0.5) * s, y + (r() - 0.5) * s];
    g.moveTo(a[0], a[1]);
    if (r() < 0.4) g.arc(x, y, s * 0.3 * r() + s * 0.1, r() * 6, r() * 6 + 2);
    else g.lineTo(b[0], b[1]);
  }
  g.stroke();
}

export function sigilTexture(sides: number, seed: number) {
  const key = `${sides}:${seed}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineCap = 'round';
  g.shadowColor = '#fff';
  g.shadowBlur = 10;
  const ring = (r: number, w: number) => {
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  };
  const R = S * 0.48;
  ring(R, 7);
  ring(R * 0.94, 2.5);
  // runes round the outer band
  g.lineWidth = 3;
  const outer = 44;
  for (let i = 0; i < outer; i++) {
    const a = (i / outer) * Math.PI * 2;
    g.save();
    g.rotate(a);
    rune(g, 0, -R * 0.885, R * 0.07, seed * 100 + i);
    g.restore();
  }
  ring(R * 0.82, 4);
  // tick marks
  g.lineWidth = 2;
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const l = i % 10 === 0 ? 0.07 : 0.03;
    g.beginPath();
    g.moveTo(Math.cos(a) * R * 0.82, Math.sin(a) * R * 0.82);
    g.lineTo(Math.cos(a) * R * (0.82 - l), Math.sin(a) * R * (0.82 - l));
    g.stroke();
  }
  // the star: every second point joined (or the polygon, for few sides)
  const pts = Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
    return [Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72];
  });
  g.lineWidth = 4;
  g.beginPath();
  const step = sides >= 5 ? 2 : 1;
  for (let i = 0; i <= sides; i++) {
    const p = pts[(i * step) % sides];
    if (i === 0) g.moveTo(p[0], p[1]);
    else g.lineTo(p[0], p[1]);
  }
  g.stroke();
  g.lineWidth = 2.5;
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])));
  g.closePath();
  g.stroke();
  // little circles with a rune in each, at the points
  for (let i = 0; i < sides; i++) {
    const [x, y] = pts[i];
    g.lineWidth = 3;
    g.beginPath();
    g.arc(x, y, R * 0.075, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2;
    rune(g, x, y, R * 0.08, seed * 7 + i);
  }
  ring(R * 0.5, 3);
  ring(R * 0.46, 1.5);
  g.lineWidth = 2.5;
  for (let i = 0; i < 24; i++) {
    g.save();
    g.rotate((i / 24) * Math.PI * 2);
    rune(g, 0, -R * 0.4, R * 0.06, seed * 31 + i);
    g.restore();
  }
  ring(R * 0.3, 4);
  // an eye of light at the middle
  const glow = g.createRadialGradient(0, 0, 0, 0, 0, R * 0.26);
  glow.addColorStop(0, 'rgba(255,255,255,0.9)');
  glow.addColorStop(0.35, 'rgba(255,255,255,0.25)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = glow;
  g.beginPath();
  g.arc(0, 0, R * 0.26, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  cache.set(key, t);
  return t;
}

type Sigil = {
  m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  at: number;
  life: number;
  size: number;
  spin: number;
  colour: THREE.Color;
  bright: number;
  follow?: () => THREE.Object3D | THREE.Vector3 | null;
  on: boolean;
};

export function createSigils(scene: THREE.Scene, low: boolean) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const pool: Sigil[] = Array.from({ length: low ? 16 : 36 }, () => {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false }));
    m.visible = false;
    m.renderOrder = 12;
    m.frustumCulled = false;
    scene.add(m);
    return { m, at: 0, life: 1, size: 1, spin: 1, colour: new THREE.Color(), bright: 2.5, on: false };
  });
  let next = 0;
  let now = 0;
  const up = new THREE.Vector3(0, 0, 1);
  const tmp = new THREE.Vector3();

  return {
    /**
     * A circle `size` metres across at `at`, facing `normal` (up for one on the ground or in the
     * sky), lasting `life` seconds. `sides`: points of its star.
     */
    spawn(at: THREE.Vector3, normal: THREE.Vector3, size: number, colour: THREE.ColorRepresentation, life: number, o: { sides?: number; spin?: number; bright?: number; seed?: number; follow?: () => THREE.Vector3 | null } = {}) {
      const s = pool[next++ % pool.length];
      s.on = true;
      s.at = now;
      s.life = life;
      s.size = size;
      s.spin = o.spin ?? 0.6;
      s.bright = o.bright ?? 2.6;
      s.colour.set(colour);
      s.follow = o.follow;
      s.m.material.map = sigilTexture(o.sides ?? 6, o.seed ?? Math.floor(Math.random() * 7));
      s.m.material.needsUpdate = true;
      s.m.position.copy(at);
      s.m.quaternion.setFromUnitVectors(up, tmp.copy(normal).normalize());
      s.m.visible = true;
      return s.m;
    },
    /** Change a circle's size while it lives (a target marker that grows with the charge). */
    resize(m: THREE.Object3D, size: number) {
      const s = pool.find((x) => x.m === m && x.on);
      if (s) s.size = size;
    },
    /** Let a circle go now: it fades out over a moment. */
    end(m: THREE.Object3D) {
      const s = pool.find((x) => x.m === m && x.on);
      if (s) s.life = Math.min(s.life, now - s.at + 0.3);
    },
    update(dt: number, t: number) {
      now = t;
      for (const s of pool) {
        if (!s.on) continue;
        const age = now - s.at;
        const k = age / s.life;
        if (k >= 1) {
          s.on = false;
          s.m.visible = false;
          continue;
        }
        const f = s.follow?.();
        if (f) s.m.position.copy(f as THREE.Vector3);
        // opens out fast with a little overshoot, holds, then fades as it widens a touch
        const out = Math.min(0.6, s.life * 0.25);
        const left = s.life - age;
        const open = Math.min(1, age / 0.35);
        const grow = open < 1 ? 1 - (1 - open) ** 3 * (1 - 1.3 * open) : 1 + Math.max(0, 1 - left / out) * 0.25;
        s.m.scale.setScalar(s.size * Math.max(0.01, grow));
        s.m.rotateZ(s.spin * dt);
        const fade = Math.min(1, left / out);
        const throb = 0.85 + 0.15 * Math.sin(age * 9);
        s.m.material.color.copy(s.colour).multiplyScalar(s.bright * fade * throb);
      }
    },
    dispose() {
      for (const s of pool) scene.remove(s.m);
    },
  };
}

export type Sigils = ReturnType<typeof createSigils>;
