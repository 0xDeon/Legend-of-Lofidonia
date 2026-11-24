import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { createGrass } from './grass';
import { loadPack, loadProp, scatterField, type Field, type Part, type Placement } from './props';
import { grassDensity, splatWeights } from './splat';
import { createTerrainMaterial } from './terrainMaterial';
import { applyWind, wind } from './wind';
import { biomeAt, SNOW_GLSL } from './biome';
import { createWeather } from './weather';
import { Colliders } from './colliders';
import { fbm, rng } from './noise';
import { HUB_HEIGHT, HUB_RADIUS, WATER_LEVEL, WORLD_HALF, heightAt, slopeAt } from './terrain';

function buildTerrain(wet: { value: number }): THREE.Mesh {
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
    const bio = biomeAt(x, z, h);
    const w = splatWeights(h, slopeAt(x, z), fbm(x * 0.02 + 3, z * 0.02 - 7, 3), bio.snow);
    a.set([w[0], w[1], w[2], w[3]], i * 4);
    b[i * 2] = w[4];
    b[i * 2 + 1] = bio.rain;
  }
  geo.setAttribute('splatA', new THREE.BufferAttribute(a, 4));
  geo.setAttribute('splatB', new THREE.BufferAttribute(b, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, createTerrainMaterial(wet));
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

function scatter(seed: number, count: number, ok: (x: number, z: number, h: number, slope: number) => boolean, clear = HUB_RADIUS + 6): Placed[] {
  const r = rng(seed);
  const out: Placed[] = [];
  let tries = 0;
  while (out.length < count && tries++ < count * 30) {
    const x = (r() * 2 - 1) * (WORLD_HALF - 8);
    const z = (r() * 2 - 1) * (WORLD_HALF - 8);
    if (Math.hypot(x, z) < clear) continue;
    const h = heightAt(x, z);
    if (!ok(x, z, h, slopeAt(x, z))) continue;
    out.push({ x, z, h, s: 0.75 + r() * 0.6, rot: r() * Math.PI * 2 });
  }
  return out;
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

  // Farmhouses with windmills around the plaza, doors facing the crystal.
  void loadPack('/world/env/house.glb').then((pack) => {
    const parts = pack.get('house_0');
    if (!parts) return;
    for (const a of [0.9, 2.95, 5.0]) {
      const hx = Math.cos(a) * 20;
      const hz = Math.sin(a) * 20;
      const house = new THREE.Group();
      house.position.set(hx, heightAt(hx, hz) - 0.15, hz);
      house.lookAt(0, house.position.y, 0);
      house.scale.setScalar(10);
      for (const part of parts) {
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = m.receiveShadow = true;
        house.add(m);
      }
      g.add(house);
      const side = new THREE.Vector3(Math.cos(a + Math.PI / 2), 0, Math.sin(a + Math.PI / 2));
      for (const k of [-4.2, -1.4, 1.4, 4.2]) colliders.add(hx + side.x * k, hz + side.z * k, 2.6);
    }
  });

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

type Spec = {
  pack: string;
  names: string[];
  count: number;
  ok: (x: number, z: number, h: number, slope: number) => boolean;
  height: [number, number];
  far: number;
  lod?: { pack: string; names: string[]; at: number };
  shadow?: number;
  cast?: boolean;
  wind?: number;
  sink?: number;
  collide?: number;
  /** Grows in the snow biome too (conifers, dead trees, rocks). */
  cold?: boolean;
};

const forest = (x: number, z: number) => fbm(x * 0.01 + 5, z * 0.01);
const grove = (x: number, z: number) => fbm(x * 0.012, z * 0.012 + 9);
const dry = (h: number) => h > WATER_LEVEL + 1.2;

const SPECS: Spec[] = [
  // trees
  { pack: 'pine', names: ['pine_0'], count: 900, ok: (x, z, h, s) => h > 3 && h < 34 && s < 0.55 && forest(x, z) > -0.1, height: [10, 17], far: 300, lod: { pack: 'lowpoly', names: ['lowpoly_18'], at: 75 }, shadow: 45, wind: 0.35, sink: 0.3, collide: 0.035 , cold: true },
  { pack: 'conifer', names: ['conifer_10', 'conifer_8', 'conifer_7'], count: 450, ok: (x, z, h, s) => h > 3 && h < 30 && s < 0.5 && forest(x, z) > 0, height: [9, 18], far: 300, lod: { pack: 'lowpoly', names: ['lowpoly_16', 'lowpoly_17', 'lowpoly_14'], at: 75 }, shadow: 45, wind: 0.3, sink: 0.2, collide: 0.025 , cold: true },
  { pack: 'lowpoly', names: ['lowpoly_22', 'lowpoly_23', 'lowpoly_24'], count: 350, ok: (_x, _z, h, s) => h > 8 && h < 36 && s < 0.6, height: [12, 22], far: 320, shadow: 45, wind: 0.3, sink: 0.2, collide: 0.02 , cold: true },
  { pack: 'lowpoly', names: ['lowpoly_25', 'lowpoly_22', 'lowpoly_23'], count: 520, ok: (x, z, h, s) => dry(h) && h < 18 && s < 0.4 && grove(x, z) > -0.05, height: [9, 15], far: 280, shadow: 45, wind: 0.4, sink: 0.2, collide: 0.03 },
  { pack: 'conifer', names: ['conifer_6', 'conifer_5'], count: 70, ok: (_x, _z, h, s) => h > 3 && h < 28 && s < 0.45, height: [8, 14], far: 220, shadow: 50, sink: 0.3, collide: 0.03 , cold: true },
  { pack: 'cracked', names: ['cracked_0'], count: 60, ok: (_x, _z, h, s) => dry(h) && h < 25 && s < 0.4, height: [2.2, 3.4], far: 160, shadow: 45, sink: 0.25, collide: 0.3 },
  { pack: 'conifer', names: ['conifer_4'], count: 70, ok: (_x, _z, h, s) => dry(h) && h < 25 && s < 0.3, height: [0.6, 0.9], far: 120, shadow: 40, sink: 0.1 , cold: true },
  // shrubs
  { pack: 'lowpoly', names: ['lowpoly_7'], count: 420, ok: (x, z, h, s) => dry(h) && h < 22 && s < 0.5 && grove(x, z) > -0.2, height: [1.4, 2.6], far: 150, shadow: 35, wind: 0.25 },
  { pack: 'lowpoly', names: ['lowpoly_6', 'lowpoly_5'], count: 380, ok: (x, z, h, s) => h > 3 && h < 30 && s < 0.5 && forest(x, z) > -0.25, height: [1.6, 4], far: 160, shadow: 35, wind: 0.3 , cold: true },
  { pack: 'lowpoly', names: ['lowpoly_8'], count: 300, ok: (_x, _z, h, s) => dry(h) && h < 20 && s < 0.5, height: [1.2, 2], far: 120, shadow: 30, wind: 0.35 },
  // ground cover (casts no shadows)
  { pack: 'veg', names: ['veg_3', 'veg_1'], count: 1600, ok: (x, z, h, s) => h > 2 && h < 26 && s < 0.5 && forest(x, z) > -0.3, height: [0.45, 0.9], far: 80, cast: false, wind: 0.2 },
  { pack: 'veg', names: ['veg_0', 'veg_6'], count: 1200, ok: (_x, _z, h, s) => dry(h) && h < 20 && s < 0.45, height: [0.6, 1.1], far: 80, cast: false, wind: 0.3 },
  { pack: 'lowpoly', names: ['lowpoly_9'], count: 700, ok: (_x, _z, h, s) => dry(h) && h < 18 && s < 0.4, height: [0.8, 1.3], far: 90, cast: false, wind: 0.3 },
  { pack: 'veg', names: ['veg_4', 'veg_5', 'veg_7', 'veg_8'], count: 900, ok: (_x, _z, h) => h > WATER_LEVEL - 0.2 && h < WATER_LEVEL + 2.2, height: [0.9, 1.6], far: 80, cast: false, wind: 0.4, sink: 0.05 },
  { pack: 'veg', names: ['veg_2'], count: 260, ok: (x, z, h, s) => h > 3 && h < 24 && s < 0.35 && forest(x, z) > 0, height: [0.2, 0.35], far: 50, cast: false },
  // rocks
  { pack: 'conifer', names: ['conifer_0', 'conifer_1', 'conifer_13'], count: 150, ok: (_x, _z, h) => h > 1, height: [1.5, 4], far: 220, shadow: 50, sink: 0.25, collide: 0.55 , cold: true },
  { pack: 'lowpoly', names: ['lowpoly_0', 'lowpoly_1', 'lowpoly_2', 'lowpoly_3', 'lowpoly_4', 'lowpoly_10', 'lowpoly_11', 'lowpoly_12', 'lowpoly_13'], count: 500, ok: (_x, _z, h) => h > WATER_LEVEL + 0.3, height: [0.4, 1.4], far: 120, shadow: 35, sink: 0.08 , cold: true },
  { pack: 'props/rock_moss_set_01', names: [''], count: 120, ok: (_x, _z, h) => h > WATER_LEVEL + 0.3, height: [0.6, 1.6], far: 80, shadow: 40, sink: 0.05, collide: 0.4 , cold: true },
  { pack: 'props/tree_stump_01', names: [''], count: 90, ok: (_x, _z, h, s) => h > 2 && h < 25 && s < 0.4, height: [0.5, 0.9], far: 100, shadow: 35, collide: 0.5 },
];

/** Snow settles on upward faces of props in the snow biome. */
function frost(mat: THREE.Material) {
  if (mat.userData.frost) return;
  mat.userData.frost = true;
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFrostPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvFrostPos = worldPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFrostPos;\n${SNOW_GLSL}`)
      .replace(
        '#include <lights_physical_fragment>',
        `{
  float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  float f = biomeSnow(vFrostPos) * smoothstep(0.05, 0.55, up);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), f * 0.85);
}
#include <lights_physical_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `${key()}|frost`;
}

async function addVegetation(scene: THREE.Scene, colliders: Colliders, fields: Field[]) {
  const packs = new Map<string, Promise<Map<string, Part[]>>>();
  const pack = (name: string) => {
    let p = packs.get(name);
    if (!p) {
      p = name.startsWith('props/')
        ? loadProp(`/world/${name}.glb`).then((parts) => new Map([['', parts]]))
        : loadPack(`/world/env/${name}.glb`);
      packs.set(name, p);
    }
    return p;
  };
  let seed = 101;
  for (const spec of SPECS) {
    seed += 17;
    try {
      const [near, far] = await Promise.all([pack(spec.pack), spec.lod ? pack(spec.lod.pack) : null]);
      const ok = spec.cold ? spec.ok : (x: number, z: number, h: number, s: number) => biomeAt(x, z, h).snow < 0.35 && spec.ok(x, z, h, s);
      const all = scatter(seed, spec.count, ok, spec.height[1] > 5 ? HUB_RADIUS + 22 : HUB_RADIUS + 6);
      const r = rng(seed * 3);
      spec.names.forEach((name, ni) => {
        const parts = near.get(name);
        if (!parts) return console.warn('missing env part', spec.pack, name);
        if (spec.wind) for (const p of parts) if (p.mat.side === THREE.DoubleSide) applyWind(p.mat, 1, spec.wind);
        if (spec.cold) for (const p of parts) frost(p.mat);
        const mine = all.filter((_, i) => i % spec.names.length === ni);
        const places: Placement[] = mine.map((p) => {
          const hgt = spec.height[0] + r() * (spec.height[1] - spec.height[0]);
          return { x: p.x, y: p.h - (spec.sink ?? 0) * hgt * 0.2, z: p.z, rot: p.rot, scale: hgt };
        });
        const farName = spec.lod ? spec.lod.names[ni % spec.lod.names.length] : null;
        const farParts = farName && far ? far.get(farName) : undefined;
        if (spec.cold && farParts) for (const p of farParts) frost(p.mat);
        const f = scatterField(parts, places, { far: spec.far, lod: spec.lod?.at, farParts, shadow: spec.shadow, castShadow: spec.cast });
        fields.push(f);
        if (spec.collide) for (const p of places) colliders.add(p.x, p.z, spec.collide * p.scale);
      });
    } catch (e) {
      console.warn('vegetation failed', spec.pack, e);
    }
  }
  for (const f of fields) scene.add(f.group);
}

export function buildWorld(scene: THREE.Scene) {
  const colliders = new Colliders();

  new RGBELoader().load('/world/sky.hdr', (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    scene.background = hdr;
    scene.environment = hdr;
    scene.backgroundIntensity = 1.0;
    scene.environmentIntensity = 0.9;
  });
  const fog = new THREE.FogExp2('#a9bfd6', 0.0042);
  scene.fog = fog;

  const hemi = new THREE.HemisphereLight('#bcd6ff', '#4a5a32', 0.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff0d6', 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -36;
  sc.right = sc.top = 36;
  sc.near = 1;
  sc.far = 180;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const weather = createWeather(scene, sun, hemi, fog);
  scene.add(buildTerrain(weather.wet), buildWater());
  const fields: Field[] = [];
  const lush = new THREE.Color('#3f7a24');
  const dry = new THREE.Color('#7f8a35');
  const grass = createGrass(WORLD_HALF, heightAt, (x, z) => {
    const h = heightAt(x, z);
    const b = biomeAt(x, z, h);
    const n = fbm(x * 0.02 + 3, z * 0.02 - 7, 3);
    const density = Math.hypot(x, z) < HUB_RADIUS * 0.55 ? 0 : grassDensity(splatWeights(h, slopeAt(x, z), n, b.snow), h) * (1 - b.snow);
    const color = lush.clone().lerp(dry, Math.max(0, Math.min(1, b.sun * 0.6 + n * 0.4 - b.rain * 0.5)));
    return { density: Math.min(1, density * 1.4), color };
  });
  scene.add(grass.mesh);
  void addVegetation(scene, colliders, fields);
  const hub = buildHub(colliders);
  scene.add(hub.group);

  let tick = 0;
  return {
    colliders,
    env: weather.env,
    forceWeather: weather.force,
    update(t: number, focus: THREE.Vector3, dt = 1 / 60, camera?: THREE.Camera) {
      if (camera) weather.update(t, dt, focus, camera);
      hub.update(t);
      wind.time.value = t;
      grass.update(focus);
      if (tick++ % 8 === 0) for (const f of fields) f.update(focus);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(weather.sunDir, 90);
    },
  };
}

export function regionName(x: number, z: number): string {
  const h = heightAt(x, z);
  if (Math.hypot(x, z) < HUB_RADIUS + 12) return 'Frostfall Village';
  if (h > 28 || biomeAt(x, z, h).snow > 0.5) return 'Frozen Peaks';
  if (h < WATER_LEVEL + 1.5) return 'Mirror Lakes';
  return z < 0 ? 'Whispering Grove' : 'Ember Flats';
}
