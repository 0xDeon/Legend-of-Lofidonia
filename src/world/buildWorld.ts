import * as THREE from 'three';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { createGrass } from './grass';
import { createBlossom } from './blossom';
import { BLOSSOM } from './blossomField';
const fract = (v: number) => v - Math.floor(v);
import { loadPack, loadProp, scatterField, type Field, type Part, type Placement } from './props';
import { createTerrainMaterial } from './terrainMaterial';
import { applyWind, wind } from './wind';
import { regionNameAt } from './worldgen';
import { WORLD_GLSL, worldUniforms } from './worldTextures';
import { createWeather } from './weather';
import { Colliders } from './colliders';
import { createWildlife } from './wildlife';
import { splitSails } from './windmill';
import { createCampfire } from './campfire';
import { createNightSky } from './sky';
import { createTerrainLight } from './terrainLight';
import { fbm, noise2, rng } from './noise';
import type { Climate } from './worldgen';
import { HUB_HEIGHT, HUB_RADIUS, WATER_LEVEL, WORLD_HALF, climateAt, heightAt, slopeAt, trailDistanceAt } from './terrain';
import { placeSignposts } from './signposts';

const CHUNK = 96;
const CHUNK_SEG = 60;

/**
 * The ground: a grid of 96 m chunks (1.6 m between vertices) so the camera and shadow passes cull
 * what's off screen. Ground layers and climate are read per pixel from the baked world textures.
 */
function buildTerrain(wet: { value: number }, light: THREE.Texture): THREE.Group {
  const mat = createTerrainMaterial(wet, light);
  const group = new THREE.Group();
  const n = (WORLD_HALF * 2) / CHUNK;
  const step = CHUNK / CHUNK_SEG;
  const v = CHUNK_SEG + 1;
  const index: number[] = [];
  for (let j = 0; j < CHUNK_SEG; j++)
    for (let i = 0; i < CHUNK_SEG; i++) {
      const a = j * v + i;
      index.push(a, a + v, a + 1, a + 1, a + v, a + v + 1);
    }
  for (let cj = 0; cj < n; cj++)
    for (let ci = 0; ci < n; ci++) {
      const x0 = -WORLD_HALF + ci * CHUNK;
      const z0 = -WORLD_HALF + cj * CHUNK;
      const pos = new Float32Array(v * v * 3);
      const nor = new Float32Array(v * v * 3);
      for (let j = 0; j < v; j++)
        for (let i = 0; i < v; i++) {
          const x = x0 + i * step;
          const z = z0 + j * step;
          const k = (j * v + i) * 3;
          pos[k] = x;
          pos[k + 1] = heightAt(x, z);
          pos[k + 2] = z;
          const gx = (heightAt(x + step, z) - heightAt(x - step, z)) / (2 * step);
          const gz = (heightAt(x, z + step) - heightAt(x, z - step)) / (2 * step);
          const l = Math.hypot(gx, 1, gz);
          nor[k] = -gx / l;
          nor[k + 1] = 1 / l;
          nor[k + 2] = -gz / l;
        }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setIndex(index);
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  return group;
}

/**
 * Lakes: glossy water whose surface normal is rippled by a few travelling wave trains, so the sun and
 * moon break into a glittering path across it instead of one flat highlight.
 */
const moonOnWater = { dir: { value: new THREE.Vector3(0, 1, 0) }, strength: { value: 0 } };

function buildWater(): THREE.Mesh {
  const mat = new THREE.MeshPhysicalMaterial({
    color: '#0f3550',
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    opacity: 0.9,
    ior: 1.33,
    specularIntensity: 1,
    // seen from underneath too: dive and look up and the surface is still there
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWaterTime = wind.time;
    shader.uniforms.uMoonDir = moonOnWater.dir;
    shader.uniforms.uMoon = moonOnWater.strength;
    Object.assign(shader.uniforms, worldUniforms());
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform float uWaterTime, uMoon;\nuniform vec3 uMoonDir;\nvarying vec3 vWaterPos;\nvec3 waterN;\n${WORLD_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // swamp water is murky peat-brown green; the desert oasis is clear turquoise
  float marshW = climateB(vWaterPos.xz).x;
  float desertW = climateA(vWaterPos.xz).w;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.11, 0.13, 0.06), marshW * 0.85);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.38, 0.42), desertW * 0.8);
  diffuseColor.a = mix(diffuseColor.a, 0.97, marshW);
}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec2 p = vWaterPos.xz;
  float t = uWaterTime;
  vec2 g = vec2(0.0);
  // wave trains: direction, frequency, speed, amplitude*frequency
  vec2 d1 = normalize(vec2(0.8, 0.6));
  vec2 d2 = normalize(vec2(-0.5, 0.9));
  vec2 d3 = normalize(vec2(0.95, -0.3));
  vec2 d4 = normalize(vec2(-0.7, -0.7));
  g += d1 * cos(dot(d1, p) * 0.9 + t * 1.3) * 0.05;
  g += d2 * cos(dot(d2, p) * 1.7 + t * 1.9) * 0.04;
  g += d3 * cos(dot(d3, p) * 3.1 + t * 2.6) * 0.035;
  g += d4 * cos(dot(d4, p) * 5.3 + t * 3.4) * 0.025;
  g += vec2(sin(p.y * 9.0 + t * 4.0), cos(p.x * 8.0 - t * 3.6)) * 0.012;
  waterN = normalize(vec3(-g.x, 1.0, -g.y));
  normal = normalize((viewMatrix * vec4(waterN, 0.0)).xyz);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // moon path: the moon's reflection broken up by the ripples into a column of glints
  vec3 V = normalize(cameraPosition - vWaterPos);
  float m = max(dot(reflect(-V, waterN), uMoonDir), 0.0);
  float glint = pow(m, 220.0) * 14.0 + pow(m, 16.0) * 0.12;
  totalEmissiveRadiance += vec3(0.78, 0.85, 1.0) * glint * uMoon;
}`,
      );
  };
  mat.customProgramCacheKey = () => 'lake-water-v2';
  const water = new THREE.Mesh(new THREE.PlaneGeometry(WORLD_HALF * 2.4, WORLD_HALF * 2.4), mat);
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
    // the Blossom Fields stay open: only the odd lone tree or rock
    if (Math.hypot(x - BLOSSOM.x, z - BLOSSOM.z) < BLOSSOM.r * 0.95 && fract(Math.sin(x * 12.9898 + z * 78.233) * 43758.5453) > 0.03) continue;
    const h = heightAt(x, z);
    if (!ok(x, z, h, slopeAt(x, z))) continue;
    out.push({ x, z, h, s: 0.75 + r() * 0.6, rot: r() * Math.PI * 2 });
  }
  return out;
}

function buildHub(colliders: Colliders) {
  const g = new THREE.Group();
  const y = HUB_HEIGHT;

  // dressed stone: the rock set from the terrain, tiled about a metre a repeat
  const tex = new THREE.TextureLoader();
  const stoneMap = (file: string, srgb: boolean) => {
    const t = tex.load(`/world/tex/${file}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(5, 0.6);
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const stone = new THREE.MeshStandardMaterial({
    color: '#b8b0a4',
    map: stoneMap('rock_diff.jpg', true),
    normalMap: stoneMap('rock_nor_gl.jpg', false),
    roughnessMap: stoneMap('rock_rough.jpg', false),
    normalScale: new THREE.Vector2(1.4, 1.4),
  });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 0.8, 12), stone);
  base.position.set(0, y + 0.4, -10);
  const step = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 0.6, 12), stone);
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

  const fire = createCampfire();
  fire.root.position.set(7, heightAt(7, 5), 5);
  g.add(fire.group);
  colliders.add(7, 5, 0.9);

  // Farmhouses with windmills around the plaza, doors facing the crystal.
  const windmills: { sails: THREE.Mesh; speed: number }[] = [];
  void loadPack('/world/env/house.glb', { '*': { solid: true } }).then((pack) => {
    const loaded = pack.get('house_0');
    if (!loaded) return;
    // cut the windmill sails out of the merged model so they can turn
    const sailParts: { geo: THREE.BufferGeometry; mat: THREE.Material; hub: THREE.Vector3 }[] = [];
    const parts = loaded.map((part) => {
      const split = splitSails(part.geo);
      if (!split) return part;
      sailParts.push({ geo: split.sails, mat: part.mat, hub: split.hub });
      return { geo: split.house, mat: part.mat };
    });
    for (const a of [0.9, 2.95, 5.0]) {
      const hx = Math.cos(a) * 20;
      const hz = Math.sin(a) * 20;
      const house = new THREE.Group();
      house.position.set(hx, heightAt(hx, hz) - 0.15, hz);
      house.lookAt(0, house.position.y, 0);
      // real proportions against 1.8 m people: doors over head height, the mill tower well above the roofs
      house.scale.setScalar(11.5);
      for (const part of parts) {
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = m.receiveShadow = true;
        house.add(m);
      }
      for (const s of sailParts) {
        const sails = new THREE.Mesh(s.geo, s.mat);
        sails.position.copy(s.hub);
        sails.rotation.z = a * 3;
        sails.castShadow = true;
        house.add(sails);
        windmills.push({ sails, speed: 0.5 + ((a * 7) % 1) * 0.3 });
      }
      g.add(house);
      const side = new THREE.Vector3(Math.cos(a + Math.PI / 2), 0, Math.sin(a + Math.PI / 2));
      for (const k of [-4.8, -1.6, 1.6, 4.8]) colliders.add(hx + side.x * k, hz + side.z * k, 3);
    }
  });

  return {
    group: g,
    update(t: number, dt: number, wind: THREE.Vector2, camera: THREE.PerspectiveCamera | undefined, night: number) {
      crystal.rotation.y = t * 0.8;
      for (const w of windmills) w.sails.rotation.z = -t * w.speed;
      crystal.position.y = y + 3.2 + Math.sin(t * 1.6) * 0.15;
      fire.update(t, dt, wind, camera, night);
    },
  };
}

type Ok = (x: number, z: number, h: number, slope: number, c: Climate) => boolean;
type Spec = {
  pack: string;
  /** Object names in the pack; ['*'] takes every object. */
  names: string[];
  count: number;
  ok: Ok;
  height: [number, number];
  far: number;
  lod?: { pack: string; names: string[]; at: number };
  /** Swap to the pack's decimated twin (`<pack>_lo`, same part order) beyond this distance. */
  autoLod?: number;
  shadow?: number;
  cast?: boolean;
  wind?: number;
  sink?: number;
  collide?: number;
  /** Takes frost on its upward faces in snowy country. */
  cold?: boolean;
  /** Small animals hide in it. */
  bush?: boolean;
};

const forest = (x: number, z: number) => fbm(x * 0.01 + 5, z * 0.01);
const grove = (x: number, z: number) => fbm(x * 0.012, z * 0.012 + 9);
const dry = (h: number) => h > WATER_LEVEL + 1.2;
/** Temperate ground: not snowbound, not sand, not swamp. */
const green = (c: Climate) => c.snow < 0.35 && c.desert < 0.3 && c.marsh < 0.45;
const snowy = (c: Climate) => c.snow > 0.5;
const desert = (c: Climate) => c.desert > 0.55;
const marsh = (c: Climate) => c.marsh > 0.45;

const SPECS: Spec[] = [
  // ---- temperate trees: woods everywhere green, densest in the Greenwood; conifers climb into the snow
  { pack: 'pine', names: ['pine_0'], count: 3600, ok: (x, z, h, s, c) => h > 2 && h < 60 && s < 0.55 && (green(c) || snowy(c)) && (forest(x, z) > -0.1 || c.forest > 0.6), height: [10, 17], far: 300, lod: { pack: 'lowpoly', names: ['lowpoly_18'], at: 75 }, shadow: 45, wind: 0.35, sink: 0.3, collide: 0.035, cold: true },
  { pack: 'conifer', names: ['conifer_10', 'conifer_8', 'conifer_7'], count: 2000, ok: (x, z, h, s, c) => h > 2 && h < 58 && s < 0.5 && (green(c) || snowy(c)) && forest(x, z) > 0, height: [9, 18], far: 300, lod: { pack: 'lowpoly', names: ['lowpoly_16', 'lowpoly_17', 'lowpoly_14'], at: 75 }, shadow: 45, wind: 0.3, sink: 0.2, collide: 0.025, cold: true },
  { pack: 'lowpoly', names: ['lowpoly_22', 'lowpoly_23', 'lowpoly_24'], count: 1500, ok: (_x, _z, h, s, c) => h > 6 && h < 60 && s < 0.6 && (green(c) || snowy(c)), height: [12, 22], far: 320, shadow: 45, wind: 0.3, sink: 0.2, collide: 0.02, cold: true },
  { pack: 'lowpoly', names: ['lowpoly_25', 'lowpoly_22', 'lowpoly_23'], count: 2300, ok: (x, z, h, s, c) => dry(h) && h < 30 && s < 0.4 && green(c) && grove(x, z) > -0.05, height: [9, 15], far: 280, shadow: 45, wind: 0.4, sink: 0.2, collide: 0.03 },
  { pack: 'forestpack', autoLod: 45, names: ['forestpack_0', 'forestpack_3', 'forestpack_4', 'forestpack_5', 'forestpack_9', 'forestpack_10', 'forestpack_11', 'forestpack_12', 'forestpack_13', 'forestpack_14', 'forestpack_15', 'forestpack_16', 'forestpack_19', 'forestpack_23', 'forestpack_25'], count: 2000, ok: (x, z, h, s, c) => dry(h) && s < 0.45 && c.forest > 0.45 && c.snow < 0.3 && forest(x, z) > -0.35, height: [11, 19], far: 300, shadow: 45, wind: 0.35, sink: 0.2, collide: 0.03 },
  { pack: 'conifer', names: ['conifer_6', 'conifer_5'], count: 300, ok: (_x, _z, h, s, c) => h > 3 && h < 50 && s < 0.45 && !desert(c), height: [8, 14], far: 220, shadow: 50, sink: 0.3, collide: 0.03, cold: true },
  { pack: 'cracked', names: ['cracked_0'], count: 300, ok: (_x, _z, h, s, c) => dry(h) && s < 0.4 && (c.dry > 0.4 || c.marsh > 0.4), height: [2.2, 3.4], far: 160, shadow: 45, sink: 0.25, collide: 0.3 },
  { pack: 'conifer', names: ['conifer_4'], count: 300, ok: (_x, _z, h, s, c) => dry(h) && s < 0.3 && !desert(c), height: [0.6, 0.9], far: 120, shadow: 40, sink: 0.1, cold: true },
  // ---- Murkmire: bald cypresses standing in the water, dead firs, reeds everywhere
  { pack: 'cypress', autoLod: 70, names: ['*'], count: 700, ok: (_x, _z, h, s, c) => marsh(c) && h > -0.7 && s < 0.4, height: [10, 18], far: 300, shadow: 45, wind: 0.25, sink: 0.25, collide: 0.04 },
  { pack: 'gcypress', autoLod: 70, names: ['*'], count: 260, ok: (_x, _z, h, s, c) => marsh(c) && h > -0.5 && h < 3 && s < 0.3, height: [12, 20], far: 300, shadow: 45, wind: 0.2, sink: 0.2, collide: 0.05 },
  { pack: 'deadfir', autoLod: 70, names: ['*'], count: 260, ok: (_x, _z, h, s, c) => (marsh(c) || (c.snow > 0.4 && h < 40)) && h > -0.3 && s < 0.4, height: [9, 16], far: 260, shadow: 45, sink: 0.2, collide: 0.03 },
  { pack: 'reeds', names: ['*'], count: 5000, ok: (_x, _z, h, _s, c) => h > WATER_LEVEL - 0.5 && h < WATER_LEVEL + (c.marsh > 0.4 ? 1.4 : 0.8) && c.snow < 0.3 && c.desert < 0.5, height: [1.2, 2.2], far: 90, cast: false, wind: 0.5, sink: 0.05 },
  // ---- Sunscorch Dunes: cacti, sandstone boulders, scrub, tumbleweed; palms round the oasis
  { pack: 'cactus', autoLod: 50, names: ['cactus_1', 'cactus_2', 'cactus_3', 'cactus_5', 'cactus_6', 'cactus_7', 'cactus_9', 'cactus_12', 'cactus_14'], count: 2200, ok: (_x, _z, h, s, c) => desert(c) && h > 1.5 && s < 0.45, height: [1.5, 5.5], far: 220, shadow: 40, sink: 0.05, collide: 0.12 },
  { pack: 'desertrocks', names: ['desertrocks_0', 'desertrocks_1', 'desertrocks_2', 'desertrocks_3', 'desertrocks_5', 'desertrocks_6'], count: 900, ok: (_x, _z, h, _s, c) => c.desert > 0.45 && h > 0.5, height: [0.6, 2], far: 220, shadow: 45, sink: 0.15, collide: 0.4 },
  { pack: 'desertshrubs', autoLod: 35, names: ['*'], count: 3200, ok: (_x, _z, h, s, c) => (c.desert > 0.35 || c.dry > 0.6) && h > 1 && s < 0.5, height: [0.5, 1.3], far: 110, cast: false, wind: 0.25 },
  { pack: 'tumbleweed', names: ['*'], count: 260, ok: (_x, _z, h, s, c) => desert(c) && h > 1 && s < 0.3, height: [0.7, 1.1], far: 120, shadow: 30, sink: 0.05 },
  { pack: 'palm', autoLod: 70, names: ['*'], count: 160, ok: (_x, _z, h, _s, c) => c.desert > 0.4 && h > 0.4 && h < 4.5, height: [8, 13], far: 260, shadow: 45, wind: 0.3, sink: 0.1, collide: 0.03 },
  { pack: 'desertrocks', names: ['desertrocks_4', 'desertrocks_7', 'desertrocks_8', 'desertrocks_9', 'desertrocks_10', 'desertrocks_11', 'desertrocks_12', 'desertrocks_13', 'desertrocks_14'], count: 320, ok: (_x, _z, h, s, c) => c.desert > 0.5 && h > 1 && s < 0.5, height: [2.5, 9], far: 320, shadow: 60, sink: 0.2, collide: 0.35 },
  // ---- Frozen Icelands: ice crystal clusters on the snowfields and frozen lakes
  { pack: 'ice2', autoLod: 50, names: ['*'], count: 500, ok: (_x, _z, h, _s, c) => snowy(c) && h > 0.4, height: [1, 4], far: 220, shadow: 45, sink: 0.1, collide: 0.35 },
  { pack: 'ice', names: ['*'], count: 700, ok: (_x, _z, h, _s, c) => snowy(c) && h > 0.4, height: [1.2, 5], far: 220, shadow: 45, sink: 0.1, collide: 0.35 },
  // ---- shrubs
  { pack: 'forestpack', autoLod: 60, names: ['forestpack_6', 'forestpack_7', 'forestpack_24', 'forestpack_26'], count: 1200, ok: (_x, _z, h, s, c) => dry(h) && s < 0.5 && c.forest > 0.4 && c.snow < 0.3, height: [1.5, 3.5], far: 150, shadow: 35, wind: 0.3, bush: true },
  { pack: 'forestpack', autoLod: 60, names: ['forestpack_20', 'forestpack_21', 'forestpack_30', 'forestpack_31', 'forestpack_32', 'forestpack_33'], count: 450, ok: (_x, _z, h, s, c) => h > 1 && s < 0.6 && (c.forest > 0.4 || c.marsh > 0.4), height: [1.2, 3.5], far: 200, shadow: 45, sink: 0.2, collide: 0.45 },
  { pack: 'forestpack', autoLod: 60, names: ['forestpack_17', 'forestpack_29'], count: 350, ok: (_x, _z, h, s, c) => dry(h) && s < 0.25 && (c.forest > 0.4 || c.marsh > 0.4), height: [0.6, 0.9], far: 140, shadow: 35, sink: 0.1 },
  { pack: 'lowpoly', names: ['lowpoly_7'], count: 1900, ok: (x, z, h, s, c) => dry(h) && h < 30 && s < 0.5 && green(c) && grove(x, z) > -0.2, height: [1.4, 2.6], far: 150, shadow: 35, wind: 0.25, bush: true },
  { pack: 'lowpoly', names: ['lowpoly_6', 'lowpoly_5'], count: 1700, ok: (x, z, h, s, c) => h > 2 && h < 50 && s < 0.5 && (green(c) || marsh(c)) && forest(x, z) > -0.25, height: [1.6, 4], far: 160, shadow: 35, wind: 0.3, cold: true, bush: true },
  { pack: 'lowpoly', names: ['lowpoly_8'], count: 1300, ok: (_x, _z, h, s, c) => dry(h) && h < 30 && s < 0.5 && green(c), height: [1.2, 2], far: 120, shadow: 30, wind: 0.35, bush: true },
  // ---- ground cover (casts no shadows)
  { pack: 'veg', names: ['veg_3', 'veg_1'], count: 7200, ok: (x, z, h, s, c) => h > 1 && h < 40 && s < 0.5 && (green(c) || marsh(c)) && forest(x, z) > -0.3, height: [0.45, 0.9], far: 80, cast: false, wind: 0.2 },
  { pack: 'veg', names: ['veg_0', 'veg_6'], count: 5400, ok: (_x, _z, h, s, c) => dry(h) && h < 30 && s < 0.45 && green(c), height: [0.6, 1.1], far: 80, cast: false, wind: 0.3 },
  { pack: 'lowpoly', names: ['lowpoly_9'], count: 3100, ok: (_x, _z, h, s, c) => dry(h) && h < 30 && s < 0.4 && green(c), height: [0.8, 1.3], far: 90, cast: false, wind: 0.3 },
  { pack: 'veg', names: ['veg_4', 'veg_5', 'veg_7', 'veg_8'], count: 4000, ok: (_x, _z, h, _s, c) => h > WATER_LEVEL - 0.2 && h < WATER_LEVEL + 2.2 && c.snow < 0.4 && c.desert < 0.5, height: [0.9, 1.6], far: 80, cast: false, wind: 0.4, sink: 0.05 },
  { pack: 'veg', names: ['veg_2'], count: 1200, ok: (x, z, h, s, c) => h > 2 && s < 0.35 && green(c) && forest(x, z) > 0, height: [0.2, 0.35], far: 50, cast: false },
  // ---- rocks
  { pack: 'conifer', names: ['conifer_0', 'conifer_1', 'conifer_13'], count: 700, ok: (_x, _z, h, _s, c) => h > 1 && c.desert < 0.5, height: [1.5, 4], far: 220, shadow: 50, sink: 0.25, collide: 0.55, cold: true },
  { pack: 'lowpoly', names: ['lowpoly_0', 'lowpoly_1', 'lowpoly_2', 'lowpoly_3', 'lowpoly_4', 'lowpoly_10', 'lowpoly_11', 'lowpoly_12', 'lowpoly_13'], count: 2200, ok: (_x, _z, h, _s, c) => h > WATER_LEVEL + 0.3 && c.desert < 0.5, height: [0.4, 1.4], far: 120, shadow: 35, sink: 0.08, cold: true },
  { pack: 'props/rock_moss_set_01', names: [''], count: 500, ok: (_x, _z, h, _s, c) => h > WATER_LEVEL + 0.3 && (green(c) || marsh(c)), height: [0.6, 1.6], far: 80, shadow: 40, sink: 0.05, collide: 0.4, cold: true },
  { pack: 'props/tree_stump_01', names: [''], count: 400, ok: (_x, _z, h, s, c) => h > 1 && s < 0.4 && (green(c) || marsh(c)), height: [0.5, 0.9], far: 100, shadow: 35, collide: 0.5 },
];

/** The hero's chest in view space, for see-through foliage (set each frame). */
const seeThroughFocus = { value: new THREE.Vector3(0, 0, -6) };

/**
 * Foliage and rocks that get between the camera and the hero, or right up against the lens, dissolve
 * (a screen-door dither, so it works on opaque and cut-out leaves alike and keeps their shadows).
 */
function seeThrough(mat: THREE.Material) {
  if (mat.userData.seeThrough) return;
  mat.userData.seeThrough = true;
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    shader.uniforms.uSeeFocus = seeThroughFocus;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeePos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSeePos = mvPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSeePos;\nuniform vec3 uSeeFocus;')
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
{
  // distance to the line from the camera to the hero, only in front of the hero
  float t = clamp(dot(vSeePos, uSeeFocus) / max(dot(uSeeFocus, uSeeFocus), 1e-4), 0.0, 1.0);
  float side = length(vSeePos - uSeeFocus * t);
  float block = t < 0.92 ? smoothstep(0.55, 1.5, side) : 1.0;
  float lens = smoothstep(1.0, 2.6, length(vSeePos));
  float keep = min(block, lens);
  // 4x4 ordered dither
  vec2 c = mod(floor(gl_FragCoord.xy), 4.0);
  float b = mod(c.x * 4.0 + c.y * 3.0 + c.x * c.y * 2.0, 16.0) / 16.0;
  if (keep < 0.999 && keep <= b) discard;
}`,
      );
  };
  mat.customProgramCacheKey = () => `${key()}|see`;
  mat.needsUpdate = true;
}

/** Snow settles on upward faces of props in snowy country (read from the baked climate). */
function frost(mat: THREE.Material) {
  if (mat.userData.frost) return;
  mat.userData.frost = true;
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey.bind(mat);
  const world = worldUniforms();
  mat.onBeforeCompile = (shader, r) => {
    prev.call(mat, shader, r);
    Object.assign(shader.uniforms, { uClimate0: world.uClimate0, uClimate1: world.uClimate1 });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFrostPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvFrostPos = worldPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vFrostPos;\n${WORLD_GLSL}`)
      .replace(
        '#include <lights_physical_fragment>',
        `{
  float up = dot(normal, normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz));
  float f = smoothstep(0.3, 0.7, climateA(vFrostPos.xz).x) * smoothstep(0.05, 0.55, up);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.98), f * 0.85);
}
#include <lights_physical_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `${key()}|frost2`;
}

async function addVegetation(scene: THREE.Scene, colliders: Colliders, fields: Field[], wild: ReturnType<typeof createWildlife>) {
  const packs = new Map<string, Promise<Map<string, Part[]>>>();
  const pack = (name: string) => {
    let p = packs.get(name);
    if (!p) {
      p = name.startsWith('props/')
        ? loadProp(`/world/${name}.glb`, {}, true).then((parts) => new Map([['', parts]]))
        : loadPack(`/world/env/${name}.glb`, {}, true);
      packs.set(name, p);
    }
    return p;
  };
  // fetch and decode every pack at once instead of one after another
  for (const spec of SPECS) {
    void pack(spec.pack).catch(() => {});
    if (spec.lod) void pack(spec.lod.pack).catch(() => {});
    if (spec.autoLod) void pack(`${spec.pack}_lo`).catch(() => {});
  }
  let seed = 101;
  for (const spec of SPECS) {
    seed += 17;
    // placing a field takes a few ms; give the frame back between fields so play stays smooth
    await new Promise((r) => setTimeout(r, 0));
    try {
      const [near, far] = await Promise.all([pack(spec.pack), spec.lod ? pack(spec.lod.pack) : spec.autoLod ? pack(`${spec.pack}_lo`) : null]);
      // dry country is open savanna: big trees thin out, leaving golden fields with lone trees
      const thin = spec.height[1] > 5 && spec.pack !== 'palm' ? 0.9 : spec.height[1] > 1.5 ? 0.5 : 0;
      // keep trails walkable: trees well back, bushes and rocks off the edge, ground cover off the bed
      const clear = spec.height[1] > 5 ? 3 : spec.cast === false ? 1.3 : 1.9;
      const ok = (x: number, z: number, h: number, s: number) => {
        if (trailDistanceAt(x, z) < clear) return false;
        const c = climateAt(x, z);
        return spec.ok(x, z, h, s, c) && (thin === 0 || c.desert > 0.3 || (noise2(x * 3.7, z * 3.7) * 0.5 + 0.5) > c.dry * thin);
      };
      const all = scatter(seed, spec.count, ok, spec.height[1] > 5 ? HUB_RADIUS + 22 : HUB_RADIUS + 6);
      const r = rng(seed * 3);
      const names = spec.names[0] === '*' ? [...near.keys()] : spec.names;
      names.forEach((name, ni) => {
        const parts = near.get(name);
        if (!parts) return console.warn('missing env part', spec.pack, name);
        if (spec.wind) for (const p of parts) if (p.mat.side === THREE.DoubleSide) applyWind(p.mat, 1, spec.wind);
        if (spec.cold) for (const p of parts) frost(p.mat);
        for (const p of parts) seeThrough(p.mat);
        const mine = all.filter((_, i) => i % names.length === ni);
        const places: Placement[] = mine.map((p) => {
          const hgt = spec.height[0] + r() * (spec.height[1] - spec.height[0]);
          return { x: p.x, y: p.h - (spec.sink ?? 0) * hgt * 0.2, z: p.z, rot: p.rot, scale: hgt };
        });
        const farName = spec.lod ? spec.lod.names[ni % spec.lod.names.length] : spec.autoLod ? name.replace(`${spec.pack}_`, `${spec.pack}_lo_`) : null;
        let farParts = farName && far ? far.get(farName) : undefined;
        // decimated twins ship without textures: dress them in the full model's materials
        if (spec.autoLod && farParts) farParts = farParts.map((fp, k) => ({ geo: fp.geo, mat: parts[Math.min(k, parts.length - 1)].mat }));
        if (spec.cold && farParts) for (const p of farParts) frost(p.mat);
        if (farParts) for (const p of farParts) seeThrough(p.mat);
        if (spec.wind && farParts) for (const p of farParts) if (p.mat.side === THREE.DoubleSide) applyWind(p.mat, 1, spec.wind);
        const f = scatterField(parts, places, { far: spec.far, lod: spec.lod?.at ?? spec.autoLod, farParts, shadow: spec.shadow, castShadow: spec.cast });
        fields.push(f);
        f.group.matrixAutoUpdate = false;
        scene.add(f.group);
        if (spec.collide) for (const p of places) colliders.add(p.x, p.z, spec.collide * p.scale);
        if (spec.height[1] > 5) wild.addTrees(places.map((p) => ({ x: p.x, z: p.z, r: Math.max(0.15, (spec.collide ?? 0.03) * p.scale * 0.55) })));
        if (spec.bush) wild.addBushes(places.map((p) => ({ x: p.x, z: p.z, r: p.scale * 0.35 })));
      });
    } catch (e) {
      console.warn('vegetation failed', spec.pack, e);
    }
  }
}

export function buildWorld(scene: THREE.Scene) {
  const colliders = new Colliders();

  new HDRLoader().load('/world/sky.hdr', (hdr) => {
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
  const sky = createNightSky();
  scene.add(sky.group, sky.clouds);
  const landLight = createTerrainLight(WORLD_HALF, heightAt);
  let landPrimed = false;
  scene.add(buildTerrain(weather.wet, landLight.texture), buildWater());
  const fields: Field[] = [];
  const grassAt = (x: number, z: number) => {
    const c = climateAt(x, z);
    const n = fbm(x * 0.02 + 3, z * 0.02 - 7, 3);
    return { density: c.grass, dry: Math.min(1, c.dry * 1.15 + Math.max(0, n) * 0.15 * c.sun) };
  };
  const clearings = Array.from({ length: 32 }, () => new THREE.Vector3(0, 0, -1));
  const newGrass = import.meta.env.DEV && new URLSearchParams(location.search).get('grass') === 'new';
  const grass = createGrass(WORLD_HALF, heightAt, grassAt, landLight.texture, clearings, newGrass);
  const wildlife = createWildlife({
    heightAt,
    meadow: (x, z) => grassAt(x, z).density,
    snow: (x, z) => climateAt(x, z).snow,
    waterLevel: WATER_LEVEL,
  }, clearings);
  scene.add(wildlife.group);
  scene.add(grass.mesh);
  const blossom = createBlossom(grass.uniforms);
  scene.add(blossom.mesh);
  void addVegetation(scene, colliders, fields, wildlife);
  void placeSignposts(scene, colliders, heightAt, (x, z) => {
    const c = climateAt(x, z);
    return c.snow > 0.5 || c.desert > 0.5;
  }).catch((e) => console.warn('signposts failed', e));
  const hub = buildHub(colliders);
  scene.add(hub.group);

  const sunLight = new THREE.Color();
  const windNow = new THREE.Vector2();
  let tick = 0;
  let underwater = false;
  return {
    colliders,
    /** Is the camera below the water's surface (set each update)? */
    get underwater() {
      return underwater;
    },
    /** the wildlife scene group (dev probes) */
    wildlifeGroup: wildlife.group,
    hunt: wildlife.hunt,
    setSneaking: wildlife.setSneaking,
    env: weather.env,
    forceWeather: weather.force,
    update(t: number, focus: THREE.Vector3, dt = 1 / 60, camera?: THREE.Camera) {
      if (camera) {
        // the hero's chest, seen from the camera, for the see-through foliage
        seeThroughFocus.value.set(focus.x, focus.y + 1.1, focus.z).applyMatrix4(camera.matrixWorldInverse);
        weather.update(t, dt, focus, camera);
        const e = weather.env;
        const overcast = e.overcast;
        sky.update(t, camera, weather.sunDir, e.night, overcast);
        sky.updateClouds(t, camera, e.overcast, weather.cloudLight, e.flash * (0.45 + e.night * 0.55), weather.wind, fog.color);
        if (landPrimed) landLight.update(weather.sunDir);
        else landLight.prime(weather.sunDir);
        landPrimed = true;
        moonOnWater.dir.value.copy(weather.sunDir);
        moonOnWater.strength.value = THREE.MathUtils.smoothstep(e.night, 0.4, 0.9) * (1 - overcast);
        // under the surface: thick blue-green haze, dimmer by night
        underwater = camera.position.y < WATER_LEVEL - 0.05 && heightAt(camera.position.x, camera.position.z) < WATER_LEVEL;
        if (underwater) {
          fog.color.setRGB(0.04, 0.2, 0.24).multiplyScalar(1 - e.night * 0.75);
          fog.density = 0.11;
        }
      }
      windNow.copy(wind.dir.value).multiplyScalar(0.6 + weather.env.wind * 2.2);
      hub.update(t, dt, windNow, camera as THREE.PerspectiveCamera | undefined, weather.env.night);
      wildlife.update(t, dt, focus, weather.env, windNow, camera as THREE.PerspectiveCamera | undefined);
      wind.time.value = t;
      grass.update(focus, weather.env.wind);
      blossom.update(focus);
      grass.setSun(weather.sunDir, sunLight.copy(sun.color).multiplyScalar(sun.intensity / 2.6));
      if (tick++ % 8 === 0) for (const f of fields) f.update(focus);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(weather.sunDir, 90);
    },
  };
}

export function regionName(x: number, z: number): string {
  return regionNameAt(x, z, heightAt(x, z));
}
