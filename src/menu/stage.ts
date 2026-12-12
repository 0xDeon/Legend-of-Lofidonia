import * as THREE from "three/webgpu";
import { toonFill, toonLevel } from "../characters/toon";
import { qualityPreset } from "../engine/quality";

function canvasTex(
  w: number,
  h: number,
  draw: (c: CanvasRenderingContext2D) => void,
): THREE.CanvasTexture {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  draw(cv.getContext("2d")!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const additive = (map: THREE.Texture, color: string, opacity = 1) =>
  new THREE.MeshBasicMaterial({
    map,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

function buildFloor(): THREE.Mesh {
  const tex = canvasTex(256, 256, (c) => {
    c.fillStyle = "#1a2244";
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = "#2f3b6e";
    c.lineWidth = 3;
    for (let i = 0; i <= 256; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i, 256);
      c.moveTo(0, i);
      c.lineTo(256, i);
      c.stroke();
    }
    c.fillStyle = "rgba(255,255,255,0.04)";
    for (let i = 0; i < 400; i++)
      c.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 14);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.55,
      metalness: 0.3,
    }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  return floor;
}

function buildPlatform(): {
  group: THREE.Group;
  spinA: THREE.Object3D;
  spinB: THREE.Object3D;
} {
  const group = new THREE.Group();
  const glow = canvasTex(256, 256, (c) => {
    const g = c.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, "rgba(160,200,255,0.55)");
    g.addColorStop(0.6, "rgba(110,150,255,0.18)");
    g.addColorStop(1, "rgba(110,150,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 256, 256);
  });
  const pool = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 4.4),
    additive(glow, "#ffffff"),
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.y = 0.01;
  group.add(pool);

  const ringMat = additive(new THREE.Texture(), "#a9c8ff", 0.9);
  ringMat.map = null;
  const mk = (inner: number, outer: number, start: number, len: number) => {
    const m = new THREE.Mesh(
      new THREE.RingGeometry(inner, outer, 96, 1, start, len),
      ringMat,
    );
    m.rotation.x = -Math.PI / 2;
    return m;
  };
  const spinA = new THREE.Group();
  const spinB = new THREE.Group();
  for (let i = 0; i < 4; i++)
    spinA.add(mk(1.42, 1.5, i * (Math.PI / 2) + 0.15, Math.PI / 2 - 0.3));
  for (let i = 0; i < 6; i++)
    spinB.add(mk(1.12, 1.16, i * (Math.PI / 3), Math.PI / 4));
  spinB.add(mk(0.82, 0.85, 0, Math.PI * 2));
  for (let i = 0; i < 24; i++)
    spinA.add(mk(1.58, 1.66, (i / 24) * Math.PI * 2, 0.05));
  spinA.position.y = spinB.position.y = 0.02;
  group.add(spinA, spinB);
  return { group, spinA, spinB };
}

function buildBeam(): THREE.Mesh {
  const tex = canvasTex(64, 256, (c) => {
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, "rgba(255,255,255,0)");
    g.addColorStop(0.35, "rgba(255,255,255,0.35)");
    g.addColorStop(1, "rgba(255,255,255,0.9)");
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 256);
  });
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.0, 1.5, 7, 48, 1, true),
    additive(tex, "#7fa6ff", 0.12),
  );
  beam.position.y = 3.5;
  return beam;
}

/**
 * A banner's cloth: slate with the blue crest stripe and a gold trim, the sponsor logo in its dark oval, cut to a
 * swallowtail at the bottom (alpha-tested).
 */
function bannerTexture(logo: string): THREE.CanvasTexture {
  const S = 2;
  const W = 256;
  const H = 768;
  const tail = H * 0.86;
  let ctx: CanvasRenderingContext2D | null = null;
  const tex = canvasTex(W * S, H * S, (c) => {
    ctx = c;
    c.scale(S, S);
    const cloth = new Path2D();
    cloth.moveTo(0, 0);
    cloth.lineTo(W, 0);
    cloth.lineTo(W, H);
    cloth.lineTo(W / 2, tail);
    cloth.lineTo(0, H);
    cloth.closePath();
    c.save();
    c.clip(cloth);
    const g = c.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, "#222c3d");
    g.addColorStop(0.5, "#2c3850");
    g.addColorStop(1, "#222c3d");
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    for (let y = 0; y < H; y += 2) {
      c.fillStyle = `rgba(0,0,0,${0.05 + Math.random() * 0.05})`;
      c.fillRect(0, y, W, 1);
    }
    for (let x = 0; x < W; x += 3) {
      c.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`;
      c.fillRect(x, 0, 1, H);
    }
    c.fillStyle = "#121822";
    c.beginPath();
    c.ellipse(128, 400, 104, 150, 0, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#3d7fe0";
    c.lineWidth = 6;
    c.stroke();
    c.fillStyle = "#3d7fe0";
    c.fillRect(W / 2 - 5, 60, 10, 180);
    c.fillRect(W / 2 - 5, 560, 10, tail - 580);
    c.strokeStyle = "#f2cf3a";
    c.lineWidth = 7;
    const trim = new Path2D();
    trim.moveTo(14, 0);
    trim.lineTo(14, H - 36);
    trim.lineTo(W / 2, tail - 26);
    trim.lineTo(W - 14, H - 36);
    trim.lineTo(W - 14, 0);
    c.stroke(trim);
    c.fillStyle = "#f2cf3a";
    c.fillRect(0, 0, W, 30);
    c.fillStyle = "rgba(0,0,0,0.25)";
    c.fillRect(0, 30, W, 4);
    c.restore();
  });
  const img = new Image();
  img.onload = () => {
    const c = ctx!;
    const box = 150;
    const k = Math.min(box / img.width, box / img.height);
    const w = img.width * k;
    const h = img.height * k;
    const glow = c.createRadialGradient(128, 400, 0, 128, 400, box * 0.75);
    glow.addColorStop(0, "rgba(77,162,255,0.3)");
    glow.addColorStop(1, "rgba(77,162,255,0)");
    c.fillStyle = glow;
    c.fillRect(128 - box, 400 - box, box * 2, box * 2);
    c.drawImage(img, 128 - w / 2, 400 - h / 2, w, h);
    tex.needsUpdate = true;
  };
  img.src = logo;
  return tex;
}

/**
 * A hanging banner simulated as cloth: a grid of points joined by distance constraints (Verlet), pinned along its
 * pole's crossbar, pulled by gravity and pushed by the wind on each face according to how squarely the face meets it.
 */
class Banner {
  readonly mesh: THREE.Mesh;
  private readonly prev: Float32Array;
  private readonly pinned: Uint8Array;
  private readonly links: Int32Array;
  private readonly rest: Float32Array;
  private readonly pos: THREE.BufferAttribute;
  private acc = 0;

  constructor(
    top: THREE.Vector3,
    right: THREE.Vector3,
    width: number,
    height: number,
    logo: string,
    private iterations: number,
  ) {
    const cols = 11;
    const rows = 25;
    const geo = new THREE.PlaneGeometry(width, height, cols - 1, rows - 1);
    const p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i);
      p.setXYZ(
        i,
        top.x + right.x * u,
        top.y - height / 2 + p.getY(i),
        top.z + right.z * u,
      );
    }
    this.pos = p;
    this.prev = (p.array as Float32Array).slice();
    this.pinned = new Uint8Array(p.count);
    for (let i = 0; i < cols; i++) this.pinned[i] = 1;
    const links: number[] = [];
    const at = (c: number, r: number) => r * cols + c;
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        if (c + 1 < cols) links.push(at(c, r), at(c + 1, r));
        if (r + 1 < rows) links.push(at(c, r), at(c, r + 1));
        if (c + 1 < cols && r + 1 < rows)
          links.push(at(c, r), at(c + 1, r + 1), at(c + 1, r), at(c, r + 1));
        if (c + 2 < cols) links.push(at(c, r), at(c + 2, r));
        if (r + 2 < rows) links.push(at(c, r), at(c, r + 2));
      }
    this.links = Int32Array.from(links);
    this.rest = new Float32Array(links.length / 2);
    const a = p.array as Float32Array;
    for (let k = 0; k < this.rest.length; k++) {
      const i = this.links[k * 2] * 3;
      const j = this.links[k * 2 + 1] * 3;
      this.rest[k] = Math.hypot(
        a[i] - a[j],
        a[i + 1] - a[j + 1],
        a[i + 2] - a[j + 2],
      );
    }
    const map = bannerTexture(logo);
    map.anisotropy = 8;
    this.mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        map,
        roughness: 0.9,
        side: THREE.DoubleSide,
        alphaTest: 0.5,
      }),
    );
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
  }

  update(dt: number, wind: THREE.Vector3, t: number) {
    const STEP = 1 / 60;
    this.acc = Math.min(this.acc + dt, STEP * 3);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step(STEP, wind, t);
    }
    this.pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }

  private step(h: number, wind: THREE.Vector3, t: number) {
    const a = this.pos.array as Float32Array;
    const prev = this.prev;
    const n = this.mesh.geometry.attributes.normal.array as Float32Array;
    const DRAG = 0.985;
    for (let v = 0; v < this.pinned.length; v++) {
      if (this.pinned[v]) continue;
      const i = v * 3;
      const vx = (a[i] - prev[i]) / h;
      const vy = (a[i + 1] - prev[i + 1]) / h;
      const vz = (a[i + 2] - prev[i + 2]) / h;
      // the wind ruffles: a little swirl that runs down the cloth
      const swirl = Math.sin(t * 3.1 + a[i + 1] * 1.7 + a[i] * 2.3) * 0.9;
      const wx = wind.x - vx + swirl * 0.3;
      const wy = wind.y - vy;
      const wz = wind.z - vz + swirl;
      const push = (n[i] * wx + n[i + 1] * wy + n[i + 2] * wz) * 1.6;
      const ax = n[i] * push;
      const ay = n[i + 1] * push - 9.8;
      const az = n[i + 2] * push;
      const x = a[i];
      const y = a[i + 1];
      const z = a[i + 2];
      a[i] += (x - prev[i]) * DRAG + ax * h * h;
      a[i + 1] += (y - prev[i + 1]) * DRAG + ay * h * h;
      a[i + 2] += (z - prev[i + 2]) * DRAG + az * h * h;
      prev[i] = x;
      prev[i + 1] = y;
      prev[i + 2] = z;
    }
    for (let it = 0; it < this.iterations; it++)
      for (let k = 0; k < this.rest.length; k++) {
        const p = this.links[k * 2];
        const q = this.links[k * 2 + 1];
        const i = p * 3;
        const j = q * 3;
        const dx = a[j] - a[i];
        const dy = a[j + 1] - a[i + 1];
        const dz = a[j + 2] - a[i + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        const wp = this.pinned[p] ? 0 : 1;
        const wq = this.pinned[q] ? 0 : 1;
        const s = (d - this.rest[k]) / d / (wp + wq || 1);
        a[i] += dx * s * wp;
        a[i + 1] += dy * s * wp;
        a[i + 2] += dz * s * wp;
        a[j] -= dx * s * wq;
        a[j + 1] -= dy * s * wq;
        a[j + 2] -= dz * s * wq;
      }
  }
}

/** A steel pole with a crossbar for a banner to hang from, and a gold finial. */
function buildPole(
  base: THREE.Vector3,
  right: THREE.Vector3,
  height: number,
  bar: number,
): THREE.Group {
  const steel = new THREE.MeshStandardMaterial({
    color: "#2a3350",
    roughness: 0.35,
    metalness: 0.8,
  });
  const gold = new THREE.MeshStandardMaterial({
    color: "#f2cf3a",
    roughness: 0.3,
    metalness: 0.9,
  });
  const g = new THREE.Group();
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.06, height, 12),
    steel,
  );
  pole.position.set(base.x, height / 2, base.z);
  const cross = new THREE.Mesh(
    new THREE.CylinderGeometry(0.03, 0.03, bar, 8),
    steel,
  );
  cross.position.set(base.x, height - 0.3, base.z);
  cross.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), right);
  const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.1), gold);
  cap.scale.y = 1.8;
  cap.position.set(base.x, height + 0.1, base.z);
  const foot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.2, 0.12, 16),
    steel,
  );
  foot.position.set(base.x, -0.06, base.z);
  for (const m of [pole, cross, cap, foot]) m.castShadow = true;
  g.add(pole, cross, cap, foot);
  return g;
}

/** The hero's pedestal: a low dark-metal disc with a glowing rim, its top at y = 0. */
function buildPedestal(): THREE.Group {
  const g = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(2.0, 2.1, 0.12, 72),
    new THREE.MeshStandardMaterial({
      color: "#1b2347",
      roughness: 0.4,
      metalness: 0.6,
    }),
  );
  disc.position.y = -0.06;
  disc.receiveShadow = true;
  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(2.0, 0.018, 8, 96),
    new THREE.MeshBasicMaterial({ color: "#8fb6ff" }),
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = 0.001;
  g.add(disc, rim);
  return g;
}

function buildMotes(): THREE.Points {
  const n = 220;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 14;
    pos[i * 3 + 1] = Math.random() * 7;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 10 - 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const dot = canvasTex(32, 32, (c) => {
    const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = g;
    c.fillRect(0, 0, 32, 32);
  });
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      map: dot,
      color: "#bcd0ff",
      size: 0.06,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    }),
  );
}

/**
 * The menu's stage: the hero on a lit pedestal over a glowing grid, two sponsor banners on poles behind. The banners
 * are cloth in a gusting wind; the motes drift on the same wind.
 */
export function buildStage(scene: THREE.Scene) {
  toonFill.value = 1;
  toonLevel.value = 1;
  const low = qualityPreset() === "low";
  scene.fog = new THREE.Fog("#0d1230", 9, 22);
  const floor = buildFloor();
  floor.position.y = -0.12;
  scene.add(floor, buildPedestal());
  const { group: platform, spinA, spinB } = buildPlatform();
  scene.add(platform, buildBeam());

  const banners: Banner[] = [];
  const logos = ["/brand/sui.svg", "/brand/lofi.png"];
  [-1, 1].forEach((s, k) => {
    const yaw = -s * 0.3;
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    const x = s * 4.0;
    const z = -4;
    scene.add(buildPole(new THREE.Vector3(x, 0, z - 0.12), right, 5.25, 1.75));
    const b = new Banner(
      new THREE.Vector3(x, 4.92, z),
      right,
      1.45,
      4.4,
      logos[k],
      low ? 2 : 4,
    );
    banners.push(b);
    scene.add(b.mesh);
  });
  const motes = buildMotes();
  scene.add(motes);

  const wind = new THREE.Vector3();
  return {
    update(dt: number, t: number, still: boolean) {
      if (still) return;
      spinA.rotation.y += dt * 0.15;
      spinB.rotation.y -= dt * 0.25;
      // a steady breeze that swings slowly from side to side, with gusts on top
      const swing = Math.sin(t * 0.13) * 0.6;
      const gust =
        1.8 +
        3.2 * Math.max(0, Math.sin(t * 0.55) * Math.sin(t * 1.37 + 1.2)) +
        0.5 * Math.sin(t * 2.3);
      wind.set(Math.sin(swing) * gust, 0, 0.6 + Math.cos(swing) * gust);
      for (const b of banners) b.update(Math.min(dt, 0.05), wind, t);
      const mp = motes.geometry.attributes.position as THREE.BufferAttribute;
      const a = mp.array as Float32Array;
      for (let i = 0; i < mp.count; i++) {
        const k = i * 3;
        a[k] += wind.x * 0.06 * dt;
        a[k + 1] += dt * 0.1;
        a[k + 2] += (wind.z - 0.6) * 0.04 * dt;
        if (a[k + 1] > 7) a[k + 1] = 0;
        if (a[k] > 7) a[k] -= 14;
        else if (a[k] < -7) a[k] += 14;
        if (a[k + 2] > 3) a[k + 2] -= 10;
      }
      mp.needsUpdate = true;
    },
  };
}
