import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { Colliders } from './colliders';
import { fbm, rng } from './noise';
import { HUB_HEIGHT, HUB_RADIUS, WATER_LEVEL, WORLD_HALF, heightAt, slopeAt } from './terrain';

const C = {
  sand: new THREE.Color('#d8c99a'),
  grass: new THREE.Color('#4a7a2e'),
  grassDry: new THREE.Color('#8f9a4a'),
  forest: new THREE.Color('#3f6b32'),
  rock: new THREE.Color('#7a7470'),
  snow: new THREE.Color('#f2f5fa'),
  path: new THREE.Color('#8a7656'),
};

function groundColor(x: number, z: number, h: number, slope: number, out: THREE.Color) {
  const v = fbm(x * 0.05, z * 0.05, 3);
  if (h < WATER_LEVEL + 1.2) out.copy(C.sand);
  else {
    out.copy(C.grass).lerp(C.grassDry, Math.max(0, v) * 0.9).lerp(C.forest, Math.max(0, -v) * 0.8);
    const r = Math.hypot(x, z);
    if (r < HUB_RADIUS * 0.85) out.lerp(C.path, Math.max(0, 0.55 - r / (HUB_RADIUS * 2)) * 1.2);
  }
  if (slope > 0.55) out.lerp(C.rock, Math.min(1, (slope - 0.55) * 2.5));
  if (h > 30) out.lerp(C.snow, Math.min(1, (h - 30) / 7 + v * 0.3));
  out.offsetHSL(0, 0, v * 0.04);
  return out;
}

function detailTexture(): THREE.CanvasTexture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d')!;
  const img = c.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const v = 200 + Math.random() * 55;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(160, 160);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildTerrain(): THREE.Mesh {
  const size = WORLD_HALF * 2;
  const seg = 256;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    groundColor(x, z, h, slopeAt(x, z), col).toArray(colors, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, map: detailTexture(), roughness: 0.95, metalness: 0 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

function buildWater(): THREE.Mesh {
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(WORLD_HALF * 2.4, WORLD_HALF * 2.4),
    new THREE.MeshPhysicalMaterial({
      color: '#2f6f9e',
      roughness: 0.08,
      metalness: 0,
      transparent: true,
      opacity: 0.82,
      clearcoat: 1,
    }),
  );
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_LEVEL;
  return water;
}

type Placed = { x: number; z: number; h: number; s: number; rot: number };

function scatter(seed: number, count: number, ok: (x: number, z: number, h: number, slope: number) => boolean): Placed[] {
  const r = rng(seed);
  const out: Placed[] = [];
  let tries = 0;
  while (out.length < count && tries++ < count * 30) {
    const x = (r() * 2 - 1) * (WORLD_HALF - 8);
    const z = (r() * 2 - 1) * (WORLD_HALF - 8);
    if (Math.hypot(x, z) < HUB_RADIUS + 6) continue;
    const h = heightAt(x, z);
    if (!ok(x, z, h, slopeAt(x, z))) continue;
    out.push({ x, z, h, s: 0.75 + r() * 0.6, rot: r() * Math.PI * 2 });
  }
  return out;
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, items: Placed[], place: (p: Placed, m: THREE.Matrix4) => void, tint?: (p: Placed, c: THREE.Color) => void) {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  items.forEach((p, i) => {
    place(p, m);
    mesh.setMatrixAt(i, m);
    if (tint) {
      tint(p, c);
      mesh.setColorAt(i, c);
    }
  });
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function trs(x: number, y: number, z: number, rot: number, sx: number, sy = sx, sz = sx) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot),
    new THREE.Vector3(sx, sy, sz),
  );
}

function buildForest(colliders: Colliders): THREE.Group {
  const g = new THREE.Group();
  const bark = new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 });
  const needles = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, flatShading: true });
  const leaves = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, flatShading: true });

  const pines = scatter(11, 1500, (x, z, h, s) => h > 3 && h < 33 && s < 0.55 && fbm(x * 0.01 + 5, z * 0.01) > -0.15);
  const broad = scatter(23, 600, (x, z, h, s) => h > 1.8 && h < 16 && s < 0.35 && fbm(x * 0.012, z * 0.012 + 9) > 0.05);
  const rocks = scatter(37, 450, (_x, _z, h) => h > WATER_LEVEL - 1);

  const pineTint = (p: Placed, c: THREE.Color) => c.setHSL(0.33 + (p.s - 1) * 0.04, 0.45, 0.13 + (p.s - 0.75) * 0.06);
  g.add(instanced(new THREE.CylinderGeometry(0.22, 0.34, 3, 6), bark, pines, (p, m) => m.copy(trs(p.x, p.h + 1.5 * p.s, p.z, p.rot, p.s))));
  g.add(instanced(new THREE.ConeGeometry(2.2, 4.2, 7), needles, pines, (p, m) => m.copy(trs(p.x, p.h + 3.8 * p.s, p.z, p.rot, p.s)), pineTint));
  g.add(instanced(new THREE.ConeGeometry(1.6, 3.4, 7), needles, pines, (p, m) => m.copy(trs(p.x, p.h + 6 * p.s, p.z, p.rot + 0.4, p.s)), pineTint));
  g.add(instanced(new THREE.CylinderGeometry(0.25, 0.4, 3.2, 6), bark, broad, (p, m) => m.copy(trs(p.x, p.h + 1.6 * p.s, p.z, p.rot, p.s))));
  g.add(
    instanced(
      new THREE.IcosahedronGeometry(2.4, 1),
      leaves,
      broad,
      (p, m) => m.copy(trs(p.x, p.h + 4.4 * p.s, p.z, p.rot, p.s * 1.1, p.s * 0.9, p.s * 1.1)),
      (p, c) => c.setHSL(0.25 + (p.s - 1) * 0.06, 0.5, 0.2),
    ),
  );
  g.add(
    instanced(
      new THREE.DodecahedronGeometry(1, 0),
      new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }),
      rocks,
      (p, m) => m.copy(trs(p.x, p.h + 0.2, p.z, p.rot, p.s * 1.4, p.s * 0.9, p.s * 1.2)),
      (p, c) => c.setHSL(0.08, 0.05, 0.38 + (p.s - 1) * 0.15),
    ),
  );
  for (const p of pines) colliders.add(p.x, p.z, 0.45 * p.s);
  for (const p of broad) colliders.add(p.x, p.z, 0.5 * p.s);
  for (const p of rocks) colliders.add(p.x, p.z, 1.1 * p.s);
  return g;
}

function buildHub(colliders: Colliders) {
  const g = new THREE.Group();
  const y = HUB_HEIGHT;

  const stone = new THREE.MeshStandardMaterial({ color: '#8d8a92', roughness: 0.9 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 0.8, 10), stone);
  base.position.set(0, y + 0.4, -10);
  const step = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 0.6, 10), stone);
  step.position.set(0, y + 1.1, -10);
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.9, 0),
    new THREE.MeshStandardMaterial({ color: '#bfe6ff', emissive: '#5ab8ff', emissiveIntensity: 2.2, roughness: 0.15, metalness: 0.1 }),
  );
  crystal.scale.set(0.8, 1.6, 0.8);
  crystal.position.set(0, y + 3.2, -10);
  const glow = new THREE.PointLight('#7cc4ff', 30, 18, 2);
  glow.position.set(0, y + 3.2, -10);
  for (const m of [base, step]) {
    m.castShadow = m.receiveShadow = true;
  }
  g.add(base, step, crystal, glow);
  colliders.add(0, -10, 2.6);

  const logMat = new THREE.MeshStandardMaterial({ color: '#4a3324', roughness: 1 });
  const fire = new THREE.Group();
  fire.position.set(7, y, 5);
  for (let i = 0; i < 4; i++) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 1.4, 6), logMat);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = (i / 4) * Math.PI;
    log.position.y = 0.15;
    log.castShadow = true;
    fire.add(log);
  }
  const flame = new THREE.Mesh(
    new THREE.ConeGeometry(0.35, 1.1, 8),
    new THREE.MeshStandardMaterial({ color: '#ffb347', emissive: '#ff7a1a', emissiveIntensity: 3, transparent: true, opacity: 0.9 }),
  );
  flame.position.y = 0.7;
  fire.add(flame);
  const fireLight = new THREE.PointLight('#ff9a4a', 25, 14, 2);
  fireLight.position.y = 1.2;
  fire.add(fireLight);
  g.add(fire);
  colliders.add(7, 5, 0.9);

  const wall = new THREE.MeshStandardMaterial({ color: '#b8a58a', roughness: 0.95 });
  const roof = new THREE.MeshStandardMaterial({ color: '#7a5a3a', roughness: 1, flatShading: true });
  const door = new THREE.MeshStandardMaterial({ color: '#3a2a1e', roughness: 1 });
  const huts = [0.6, 1.5, 2.6, 3.7, 4.8, 5.7];
  for (const a of huts) {
    const hx = Math.cos(a) * 19;
    const hz = Math.sin(a) * 19;
    const hut = new THREE.Group();
    hut.position.set(hx, heightAt(hx, hz), hz);
    hut.lookAt(0, hut.position.y, 0);
    const w = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 2.4, 10), wall);
    w.position.y = 1.2;
    const r = new THREE.Mesh(new THREE.ConeGeometry(3, 2.4, 10), roof);
    r.position.y = 3.6;
    const d = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.6, 0.2), door);
    d.position.set(0, 0.8, 2.3);
    for (const m of [w, r, d]) {
      m.castShadow = m.receiveShadow = true;
      hut.add(m);
    }
    g.add(hut);
    colliders.add(hx, hz, 2.5);
  }

  return {
    group: g,
    update(t: number) {
      crystal.rotation.y = t * 0.8;
      crystal.position.y = y + 3.2 + Math.sin(t * 1.6) * 0.15;
      flame.scale.set(1 + Math.sin(t * 13) * 0.08, 1 + Math.sin(t * 9) * 0.15, 1 + Math.cos(t * 11) * 0.08);
      fireLight.intensity = 22 + Math.sin(t * 17) * 4 + Math.sin(t * 7) * 3;
    },
  };
}

export function buildWorld(scene: THREE.Scene) {
  const colliders = new Colliders();

  const sky = new Sky();
  sky.scale.setScalar(4000);
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(58), THREE.MathUtils.degToRad(140));
  const u = sky.material.uniforms;
  u.turbidity.value = 3;
  u.rayleigh.value = 1.4;
  u.mieCoefficient.value = 0.004;
  u.mieDirectionalG.value = 0.85;
  u.sunPosition.value.copy(sunDir);
  scene.add(sky);
  scene.fog = new THREE.Fog('#b9d0ea', 160, 520);

  scene.add(new THREE.HemisphereLight('#bcd6ff', '#4a5a32', 0.55));
  const sun = new THREE.DirectionalLight('#fff0d6', 2.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -45;
  sc.right = sc.top = 45;
  sc.near = 1;
  sc.far = 200;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  scene.add(buildTerrain(), buildWater(), buildForest(colliders));
  const hub = buildHub(colliders);
  scene.add(hub.group);

  return {
    colliders,
    update(t: number, focus: THREE.Vector3) {
      hub.update(t);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDir, 90);
    },
  };
}

export function regionName(x: number, z: number): string {
  const h = heightAt(x, z);
  if (Math.hypot(x, z) < HUB_RADIUS + 12) return 'Frostfall Village';
  if (h > 28) return 'Frozen Peaks';
  if (h < WATER_LEVEL + 1.5) return 'Mirror Lakes';
  return z < 0 ? 'Whispering Grove' : 'Ember Flats';
}
