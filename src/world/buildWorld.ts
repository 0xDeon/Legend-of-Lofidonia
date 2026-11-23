import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { createGrass } from './grass';
import { instanceProp, type Placement } from './props';
import { grassDensity, splatWeights } from './splat';
import { createTerrainMaterial } from './terrainMaterial';
import { applyWind, wind } from './wind';
import { Colliders } from './colliders';
import { fbm, rng } from './noise';
import { HUB_HEIGHT, HUB_RADIUS, WATER_LEVEL, WORLD_HALF, heightAt, slopeAt } from './terrain';

function buildTerrain(): THREE.Mesh {
  const size = WORLD_HALF * 2;
  const seg = 320;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const a = new Float32Array(pos.count * 4);
  const b = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    const w = splatWeights(h, slopeAt(x, z), fbm(x * 0.02 + 3, z * 0.02 - 7, 3));
    a.set([w[0], w[1], w[2], w[3]], i * 4);
    b[i * 2] = w[4];
  }
  geo.setAttribute('splatA', new THREE.BufferAttribute(a, 4));
  geo.setAttribute('splatB', new THREE.BufferAttribute(b, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, createTerrainMaterial());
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
  const needles = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 });
  const leaves = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 });
  applyWind(needles, 3.5, 0.35, -1.5);
  applyWind(leaves, 3, 0.4, -1.2);

  const pines = scatter(11, 1500, (x, z, h, s) => h > 3 && h < 33 && s < 0.55 && fbm(x * 0.01 + 5, z * 0.01) > -0.15);
  const broad = scatter(23, 600, (x, z, h, s) => h > 1.8 && h < 16 && s < 0.35 && fbm(x * 0.012, z * 0.012 + 9) > 0.05);

  const pineTint = (p: Placed, c: THREE.Color) => c.setHSL(0.33 + (p.s - 1) * 0.04, 0.45, 0.13 + (p.s - 0.75) * 0.06);
  g.add(instanced(new THREE.CylinderGeometry(0.22, 0.34, 3, 6), bark, pines, (p, m) => m.copy(trs(p.x, p.h + 1.5 * p.s, p.z, p.rot, p.s))));
  for (const [r, hgt, y] of [[2.6, 3.2, 3.2], [2.1, 3.0, 4.9], [1.55, 2.7, 6.5], [0.95, 2.3, 7.9]] as const) {
    g.add(instanced(new THREE.ConeGeometry(r, hgt, 14, 3), needles, pines, (p, m) => m.copy(trs(p.x, p.h + y * p.s, p.z, p.rot + y, p.s)), pineTint));
  }
  g.add(instanced(new THREE.CylinderGeometry(0.25, 0.4, 3.2, 6), bark, broad, (p, m) => m.copy(trs(p.x, p.h + 1.6 * p.s, p.z, p.rot, p.s))));
  g.add(
    instanced(
      new THREE.IcosahedronGeometry(2.4, 3),
      leaves,
      broad,
      (p, m) => m.copy(trs(p.x, p.h + 4.4 * p.s, p.z, p.rot, p.s * 1.1, p.s * 0.9, p.s * 1.1)),
      (p, c) => c.setHSL(0.25 + (p.s - 1) * 0.06, 0.5, 0.2),
    ),
  );
  for (const p of pines) colliders.add(p.x, p.z, 0.45 * p.s);
  for (const p of broad) colliders.add(p.x, p.z, 0.5 * p.s);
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

async function addProps(scene: THREE.Scene, colliders: Colliders) {
  const at = (seed: number, n: number, ok: (x: number, z: number, h: number, s: number) => boolean, size: [number, number]): Placement[] =>
    scatter(seed, n, ok).map((p) => ({ x: p.x, y: p.h - 0.05, z: p.z, rot: p.rot, scale: size[0] + (p.s - 0.75) / 0.6 * (size[1] - size[0]) }));
  const specs: [string, Placement[], { wind?: number; targetSize?: number }, number][] = [
    ['rock_moss_set_01', at(37, 260, (_x, _z, h) => h > WATER_LEVEL + 0.3, [0.8, 2.2]), { targetSize: 2.2 }, 0.8],
    ['rock_moss_set_02', at(41, 260, (_x, _z, h, s) => h > WATER_LEVEL + 0.3 && s < 0.9, [0.8, 2.2]), { targetSize: 2.2 }, 0.8],
    ['boulder_01', at(43, 70, (_x, _z, h) => h > 2, [3, 7]), { targetSize: 4 }, 1.6],
    ['tree_stump_01', at(47, 120, (_x, _z, h, s) => h > 2 && h < 25 && s < 0.4, [0.8, 1.3]), { targetSize: 1 }, 0.4],
    ['dead_tree_trunk_02', at(53, 60, (_x, _z, h, s) => h > 2 && h < 25 && s < 0.35, [3, 5]), { targetSize: 4 }, 0],
    ['fern_02', at(59, 1400, (x, z, h, s) => h > 2 && h < 26 && s < 0.5 && fbm(x * 0.01 + 5, z * 0.01) > -0.25, [0.7, 1.4]), { targetSize: 1, wind: 0.25 }, 0],
  ];
  for (const [name, places, opts, radius] of specs) {
    try {
      scene.add(await instanceProp(`/world/props/${name}.glb`, places, opts));
      if (radius) for (const p of places) colliders.add(p.x, p.z, radius * p.scale);
    } catch (e) {
      console.warn('prop failed', name, e);
    }
  }
}

export function buildWorld(scene: THREE.Scene) {
  const colliders = new Colliders();

  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(55), THREE.MathUtils.degToRad(140));
  new RGBELoader().load('/world/sky.hdr', (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = hdr;
    scene.environment = hdr;
    scene.backgroundIntensity = 1.0;
    scene.environmentIntensity = 0.9;
  });
  scene.fog = new THREE.FogExp2('#a9bfd6', 0.0042);

  scene.add(new THREE.HemisphereLight('#bcd6ff', '#4a5a32', 0.25));
  const sun = new THREE.DirectionalLight('#fff0d6', 2.6);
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
  const grass = createGrass(heightAt, (x, z) => {
    const h = heightAt(x, z);
    if (Math.hypot(x, z) < HUB_RADIUS * 0.55) return 0;
    return grassDensity(splatWeights(h, slopeAt(x, z), fbm(x * 0.02 + 3, z * 0.02 - 7, 3)), h);
  });
  scene.add(grass.mesh);
  void addProps(scene, colliders);
  const hub = buildHub(colliders);
  scene.add(hub.group);

  return {
    colliders,
    update(t: number, focus: THREE.Vector3) {
      hub.update(t);
      wind.time.value = t;
      grass.update(focus);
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
