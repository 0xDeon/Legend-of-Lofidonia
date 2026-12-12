import * as THREE from 'three/webgpu';
import { gltfLoader } from '../engine/gltf';
import { float, length, max, mix, mx_noise_float, normalWorldGeometry, positionLocal, positionWorld, sin, smoothstep, texture, time, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { CSMShadowNode } from 'three/examples/jsm/csm/CSMShadowNode.js';
import { fbm, rng } from '../world/noise';
import { Colliders } from '../world/colliders';
import { createWildlife } from '../world/wildlife';
import type { Env } from '../world/env';
import { alphaToCoverage, quality } from '../engine/quality';
import { postMood } from '../engine/post';
import { createMeadow } from './meadow';
import { createForest } from './forest';
import { createFlowerField, FIELDS } from './flowers';
import { createCherryGrove, GROVE } from './cherry';
import type { Prop } from '../world/hub';
import type { Mood } from './daycycle';
import { createDayCycle, MOODS } from './skycycle';
import { createRain } from './rain';
import { createRipples, createSplashes } from './ripples';
import { createTrails } from './trails';
import { createWater } from './water';
import { carve, waterGeometry, WATER_Y } from './river';
import { realismGround } from './ground';
import { createRocks, type RockSpot } from './rocks';
import { createShafts, submerged, translucent } from './atmosphere';
import { createUnderwater } from './underwater';
import { createPollen } from './drift';
import { ALPINE, DEADWOOD, DESERT, MARSH } from './biomes';
import type { TreeModel } from './forest';
import { createGroundCover } from './cover';
import { MARSH_WATER, biomeAt, biomeHeight, biomeTextures, type BiomeName } from './regions';

/**
 * The realism page's golden-hour valley as the game's world: the same ground, meadow, spider lily,
 * lily and rose fields, cherry grove, EZ-Tree woods, scanned rocks, sky, sun and haze, with the
 * village hub (crystal, campfire, farmhouses with windmills) set in its central clearing. Past the
 * woods, the outer ring holds the biomes (see regions.ts): snowy mountains, desert, marsh, dead woods.
 */

const ASSETS = '/realism';
/** Land height above the game's water level; the plaza round the crystal sits at the hub height. */
const base = (x: number, z: number) => {
  const rolling = fbm(x * 0.012 + 4, z * 0.012 - 2, 4) * 5;
  const hills = Math.max(0, Math.hypot(x, z) - 90) * 0.12 * (0.6 + fbm(x * 0.01, z * 0.01, 3));
  return rolling + hills;
};

export function valleyHeight(hubHeight: number) {
  const lift = hubHeight - base(0, -10);
  return (x: number, z: number) => carve(x, z, Math.max(0.6, biomeHeight(x, z, base(x, z) + lift)));
}

/** The valley's extent (m from the centre) the player is kept inside. */
export const VALLEY_BOUND = 300;
/** Where the player starts: at the edge of the spider lily field. */
export const VALLEY_SPAWN = (() => {
  const f = FIELDS.find((x) => x.kind === 'spiderLily') ?? FIELDS[0];
  return { x: f.x - f.r * 0.55, z: f.z - f.r * 0.35 };
})();

export type { Mood } from './daycycle';

/** ?sky=day|golden|night picks the time of day; otherwise each visit opens at a random one. */
export function pickMood(): Mood {
  const want = new URLSearchParams(location.search).get('sky');
  if (want === 'day' || want === 'golden' || want === 'night') return want;
  const all: Mood[] = ['day', 'golden', 'night'];
  return all[Math.floor(Math.random() * all.length)];
}

type Hub = { group: THREE.Group; houses: THREE.Group[]; props: Prop[]; update(t: number, dt: number, wind: THREE.Vector2, camera: THREE.PerspectiveCamera | undefined, night: number): void };

export function buildValleyWorld(scene: THREE.Scene, heightAt: (x: number, z: number) => number, buildHub: (c: Colliders) => Hub, mood: Mood = 'day') {
  /**
   * The water's mirror sees only layer 0: the grass, flowers and cover (too fine to matter in it) and
   * whatever stands far from the marsh go on layer 1, which only the player's camera draws.
   */
  const mirrorless: THREE.Object3D[] = [];
  function unmirrored<T extends THREE.Object3D>(o: T) {
    mirrorless.push(o);
    o.traverse((c) => c.layers.set(1));
    return o;
  }
  const colliders = new Colliders();
  const windDir = uniform(new THREE.Vector2(0.8, 0.6).normalize());
  const sunDirU = uniform(new THREE.Vector3(0.3, 0.2, 0.9).normalize());
  const sunColU = uniform(new THREE.Color(1, 0.8, 0.55));
  const push = uniform(new THREE.Vector3());
  const env: Env = { night: mood === 'night' ? 1 : 0, gold: mood === 'golden' ? 1 : 0, rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0, flash: 0, overcast: 0, sand: 0 };
  postMood.gold.value = env.gold;
  scene.fog = null;

  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.8, 0.55), MOODS[mood].sun);
  sun.castShadow = true;
  // how much the graphics setting lets us draw (low suits built-in laptop graphics)
  const Q = quality();
  const props = Math.min(1, Q.propDensity);
  sun.shadow.mapSize.setScalar(Q.shadowRes);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.near = 1;
  sc.far = 600;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.02;
  // shade is lighter, never black: leaves and grass in shadow stay green
  sun.shadow.intensity = 0.55;
  const csm = new CSMShadowNode(sun, { cascades: Q.shadowRes <= 1024 ? 1 : Q.ao ? 3 : 2, maxFar: 140 * Math.min(1, Q.shadowDistance), mode: 'practical', lightMargin: 120 });
  csm.fade = true;
  sun.shadow.shadowNode = csm;
  scene.add(sun, sun.target);

  // woods: a clearing round the village, trees thickening outward, glades for the fields and the grove
  const spots: { x: number; z: number; h?: number }[] = [];
  const fr = rng(808);
  const CLEAR = 30;
  for (let tries = 0; spots.length < Math.round(280 * props) && tries < 90000; tries++) {
    const a = fr() * Math.PI * 2;
    const d = 10 + Math.sqrt(fr()) * 170;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const want = d < CLEAR ? 0 : THREE.MathUtils.smoothstep(d, CLEAR, CLEAR + 40) * (0.3 + 0.7 * THREE.MathUtils.smoothstep(fbm(x * 0.02 + 9, z * 0.02, 3), -0.25, 0.3));
    if (fr() > want) continue;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 4.8 * 4.8)) continue;
    if (FIELDS.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < (f.r + 5) ** 2)) continue;
    if ((GROVE.x - x) ** 2 + (GROVE.z - z) ** 2 < (GROVE.r + 4) ** 2) continue;
    if (heightAt(x, z) < WATER_Y + 0.6) continue;
    const bw = biomeAt(x, z);
    if (bw.alpine + bw.desert + bw.marsh + bw.deadwood > 0.3) continue;
    spots.push(fr() < 0.33 ? { x, z, h: 6 + fr() * 6 } : { x, z });
  }
  const biomeSpots = placeBiomes(heightAt, props);
  // leaf litter where the trees stand thick: trees binned on a 10 m grid, neighbours counted in
  const cells = new Map<string, number>();
  for (const t of [...spots, ...biomeSpots.deadwood]) {
    const k = `${Math.round(t.x / 10)},${Math.round(t.z / 10)}`;
    cells.set(k, (cells.get(k) ?? 0) + 1);
  }
  const woods = (x: number, z: number) => {
    let n = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) n += (cells.get(`${Math.round(x / 10) + i},${Math.round(z / 10) + j}`) ?? 0) * (i || j ? 0.35 : 1);
    return n / 2.5;
  };
  const regions = biomeTextures(350, woods);

  // ground
  const geo = new THREE.PlaneGeometry(700, 700, 350, 350).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const wp = positionWorld.xz;
  // prints trodden into the deep snow, filling in again over a minute or so
  const trails = createTrails(256, 32);
  if (import.meta.env.DEV) Object.assign(window, { __trails: trails });
  const dent = (() => {
    const uvT = wp.sub(trails.centre).div(trails.extent * 2).add(0.5);
    const e = 1 / trails.size;
    const cellM = (trails.extent * 2) / trails.size;
    const at = (o: [number, number]) => texture(trails.texture, uvT.add(vec2(...o))).r;
    // the normal leans toward the print's middle on its walls: slope = -gradient of the pressed surface
    const grad = vec2(at([e, 0]).sub(at([-e, 0])), at([0, e]).sub(at([0, -e]))).div(2 * cellM);
    return { depth: at([0, 0]), slope: grad.mul(0.35) };
  })();
  // scars torn into the ground by spells: R charred, G fresh earth turned up
  const SCAR_N = 512;
  const SCAR_EXT = 350;
  const scars = new Uint8Array(SCAR_N * SCAR_N * 4);
  const scarTex = new THREE.DataTexture(scars, SCAR_N, SCAR_N, THREE.RGBAFormat, THREE.UnsignedByteType);
  scarTex.magFilter = scarTex.minFilter = THREE.LinearFilter;
  scarTex.needsUpdate = true;
  const scarAt = texture(scarTex, wp.div(SCAR_EXT * 2).add(0.5));
  const ground = new THREE.Mesh(
    geo,
    realismGround({
      base: ASSETS,
      dent,
      weights: (() => {
        const B = regions.sample(wp);
        const steep = smoothstep(0.9, 0.65, normalWorldGeometry.y);
        const y = positionWorld.y;
        return {
          litter: max(regions.woods(wp).mul(0.85), B.w.mul(0.75)).mul(float(1).sub(B.z)).mul(smoothstep(WATER_Y + 0.4, WATER_Y + 1.2, y)),
          mud: max(B.z, smoothstep(WATER_Y + 0.5, WATER_Y - 0.4, y)),
          shore: B.z.mul(smoothstep(MARSH_WATER - 0.3, MARSH_WATER + 0.05, y)).mul(smoothstep(MARSH_WATER + 0.9, MARSH_WATER + 0.3, y)),
          sand: B.y,
          snow: B.x.mul(float(1).sub(steep.mul(0.8))).mul(smoothstep(9, 16, y)),
          rock: max(B.x, B.y.mul(0.5)).mul(steep),
        };
      })(),
      tint: (g0, k) => {
        let g = g0;
        for (const f of FIELDS) g = mix(g, vec3(...f.ground), smoothstep(f.r + 2, f.r - 8, length(wp.sub(vec2(f.x, f.z)))).mul(k.mul(0.55)));
        const petals = smoothstep(GROVE.r, GROVE.r - 10, length(wp.sub(vec2(GROVE.x, GROVE.z)))).mul(smoothstep(-0.2, 0.5, mx_noise_float(vec3(wp.mul(0.4), 6.0))));
        const g1 = mix(g, vec3(0.5, 0.32, 0.34), petals.mul(0.35));
        return mix(mix(g1, vec3(0.3, 0.21, 0.13), scarAt.g), vec3(0.03, 0.026, 0.024), scarAt.r);
      },
    }),
  );
  ground.receiveShadow = true;
  ground.name = 'ground';
  scene.add(ground);

  const EXT = 350;
  const HN = 512;
  const hd = new Uint16Array(HN * HN);
  for (let j = 0; j < HN; j++)
    for (let i = 0; i < HN; i++) hd[j * HN + i] = THREE.DataUtils.toHalfFloat(heightAt(-EXT + ((i + 0.5) / HN) * EXT * 2, -EXT + ((j + 0.5) / HN) * EXT * 2));
  const heightTex = new THREE.DataTexture(hd, HN, HN, THREE.RedFormat, THREE.HalfFloatType);
  heightTex.magFilter = heightTex.minFilter = THREE.LinearFilter;
  heightTex.needsUpdate = true;

  // grass pressed flat round each animal on the ground (the wildlife fills these slots)
  const clearings = Array.from({ length: 32 }, () => new THREE.Vector3(0, 0, -1));
  const meadow = createMeadow({ heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push, clearings, scale: Math.max(0.4, Math.min(1, Q.grassDensity)), lawns: [...FIELDS.map((f) => ({ x: f.x, z: f.z, r: f.r, k: 0.62 })), { x: GROVE.x, z: GROVE.z, r: GROVE.r, k: 0.4 }, { x: 0, z: 0, r: 26, k: 0.5 }],
    // no grass on snow or sand; sparse in the dead woods and the marsh, so the water reads open
    density: (xz) => {
      const B = regions.sample(xz);
      return float(1).sub(smoothstep(0.15, 0.5, max(B.x, B.y))).sub(B.w.mul(0.7)).sub(B.z.mul(0.55)).max(0).mul(smoothstep(WATER_Y - 0.1, WATER_Y + 0.5, texture(heightTex, xz.div(EXT * 2).add(0.5)).r));
    },
  });
  meadow.name = 'grass';
  unmirrored(meadow);
  scene.add(meadow);

  for (const t of spots) colliders.add(t.x, t.z, 0.5);
  const forest = createForest({ heightAt, spots, windDir, sunDir: sunDirU, sunColor: sunColU });
  forest.group.name = 'forest';
  scene.add(forest.group);
  unmirrored(forest.group);
  // the biomes' own trees: saguaros and palms, snowy pines, moss-hung cypresses and reeds, dead wood
  const biomeForests = (Object.keys(BIOME_TREES) as BiomeName[]).map((name) => {
    const f = createForest({ heightAt, spots: biomeSpots[name], models: BIOME_TREES[name], windDir, sunDir: sunDirU, sunColor: sunColU, snow: name === 'alpine' ? float(1) : undefined });
    f.group.name = `forest-${name}`;
    scene.add(f.group);
    if (name !== 'marsh') unmirrored(f.group);
    for (const t of biomeSpots[name]) if (!SOFT[name].includes(t.model ?? -1)) colliders.add(t.x, t.z, 0.5);
    return f;
  });
  // open water in the marsh, dark and glassy, the sky in it; rings spread where anyone wades, and
  // the wind stirs a fine chop over it
  const ripples = createRipples(256, 32);
  const splashes = createSplashes();
  if (import.meta.env.DEV) Object.assign(window, { __ripples: ripples, __clearings: clearings });
  scene.add(splashes.mesh);
  // dev: ?mirror=0 turns the mirror off, to weigh its cost
  const mirrorOn = Q.post && !(import.meta.env.DEV && new URLSearchParams(location.search).get('mirror') === '0');
  const marsh = createWater({
    x: -230, z: 0, width: 260, depth: 640, y: MARSH_WATER, ripples,
    opacity: (xz) => smoothstep(0.25, 0.55, regions.sample(xz).z).mul(0.92),
    mirror: mirrorOn ? () => [sun, ...(csm as unknown as { lights: THREE.DirectionalLight[] }).lights] : undefined,
  });
  scene.add(marsh.mesh);
  const riverShape = waterGeometry(heightAt);
  const river = createWater({ ...riverShape, y: WATER_Y, ripples, opacity: () => float(0.9) });
  river.mesh.geometry.dispose();
  (river.mesh as THREE.Mesh).geometry = riverShape.geometry;
  river.mesh.position.set(0, WATER_Y, 0);
  river.mesh.name = 'river';
  // seen from below too, so the surface closes over a diver
  (river.mesh.material as THREE.Material).side = THREE.DoubleSide;
  // and in the depth buffer, so the shading from depth (ambient occlusion) sees the flat surface,
  // not the wreck and weed below it
  (river.mesh.material as THREE.Material).depthWrite = true;
  scene.add(river.mesh);
  // fish, weed, moss and a wreck in the lake and the river's pools
  const underwater = createUnderwater({ heightAt, windDir, base: '/models/underwater' });
  scene.add(underwater.group);
  const fields = FIELDS.map((field) => createFlowerField({ field, heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push, density: Math.max(0.4, Math.min(1, Q.flowerDensity)) }));
  for (const f of fields) {
    f.group.name = 'fields';
    unmirrored(f.group);
    scene.add(f.group);
  }
  const grove = createCherryGrove({ heightAt, windDir, sunDir: sunDirU, sunColor: sunColU });
  grove.group.name = 'grove';
  scene.add(grove.group);
  unmirrored(grove.group);

  const updaters: { update(cam: THREE.Vector3): void }[] = [forest, ...biomeForests, grove, ...fields];

  const pollen = createPollen({ count: Q.post ? 700 : 200, box: 24, sunDir: sunDirU, sunColor: sunColU, windDir });
  scene.add(pollen.sprite);
  const rain = createRain(Q.post ? 8000 : 3000);
  scene.add(rain.mesh);
  const rr = rng(9);
  const rockSpots: RockSpot[] = [];
  for (let i = 0; i < Math.round(40 * props); i++) {
    const a = rr() * Math.PI * 2;
    const d = 34 + rr() * 110;
    rockSpots.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, s: 0.4 + rr() * rr() * 2.6, model: i % 7 });
  }
  for (const t of spots.slice(0, 30)) rockSpots.push({ x: t.x + (rr() - 0.5) * 3, z: t.z + (rr() - 0.5) * 3, s: 0.3 + rr() * 0.6, model: 1 + Math.floor(rr() * 6) });
  // boulders in the desert, and snow-capped rocks on the mountains
  const snowRocks: RockSpot[] = [];
  for (let i = 0; i < Math.round(90 * props); i++) {
    const a = rr() * Math.PI * 2;
    const d = 160 + rr() * 130;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const b = biomeAt(x, z);
    if (b.alpine > 0.5) snowRocks.push({ x, z, s: 0.8 + rr() * rr() * 4, model: i % 7 });
    else if (b.desert > 0.5) rockSpots.push({ x, z, s: 0.6 + rr() * rr() * 3.5, model: 0 });
  }
  for (let i = rockSpots.length - 1; i >= 0; i--) if (heightAt(rockSpots[i].x, rockSpots[i].z) < WATER_Y + 0.3) rockSpots.splice(i, 1);
  for (const s of [...rockSpots, ...snowRocks]) if ((s.s ?? 1) > 1) colliders.add(s.x, s.z, (s.s ?? 1) * 0.45);
  const rockSets: { settle(b: { x0: number; z0: number; x1: number; z1: number }): void }[] = [];
  void createRocks({ spots: snowRocks, heightAt, base: ASSETS, snow: float(1) }).then((rocks) => {
    rockSets.push(rocks);
    rocks.group.name = 'rocks-snow';
    scene.add(unmirrored(rocks.group));
    updaters.push(rocks);
  });
  void createRocks({ spots: rockSpots, heightAt, base: ASSETS }).then((rocks) => {
    rockSets.push(rocks);
    rocks.group.name = 'rocks';
    scene.add(unmirrored(rocks.group));
    updaters.push(rocks);
  });
  if (Q.post) void ferns(scene, heightAt, windDir, spots);
  // scanned grass tufts, celandine, dandelions and ferns round the player, kept to the green land
  if (quality().grassDensity >= 0.75)
    void createGroundCover({
      heightTex,
      extent: EXT,
      windDir,
      base: ASSETS,
      density: (xz) => {
        const B = regions.sample(xz);
        return float(1).sub(max(max(B.x, B.y), B.z)).mul(smoothstep(WATER_Y - 0.1, WATER_Y + 0.5, texture(heightTex, xz.div(EXT * 2).add(0.5)).r));
      },
    }).then((g) => scene.add(unmirrored(Object.assign(g, { name: 'cover' }))));

  // the photographed sky lights everything; haze takes its colour. The day moves on round night,
  // dawn, day, a shower, day and dusk (dev: ?cycle=0 holds the starting mood)
  const cycle = createDayCycle({
    scene, sun, sunDir: sunDirU, sunColor: sunColU, env, heightTex, extent: EXT, start: mood, base: ASSETS,
    frozen: import.meta.env.DEV && new URLSearchParams(location.search).get('cycle') === '0',
    // the visible sky at full size where the graphics card has room, half size each way otherwise
    bgScale: Q.post && Q.ao ? 1 : 2,
  });
  const skyReady = cycle.ready;
  if (import.meta.env.DEV) Object.assign(window, { __cycle: cycle });
  // beams through the gaps in the cherry crowns, for the falling petals to drift through; they follow
  // the sun and fade by night and under cloud. Large additive beams overdraw heavily on weak GPUs:
  // medium and up only
  const shaftPower = uniform(0);
  let shafts: ReturnType<typeof createShafts> | null = null;
  let aimIn = 0;
  if (Q.post) {
    const r = rng(907);
    const spots = Array.from({ length: 14 }, () => {
      const a = r() * Math.PI * 2;
      const d = Math.sqrt(r()) * GROVE.r * 0.8;
      const x = GROVE.x + Math.cos(a) * d;
      const z = GROVE.z + Math.sin(a) * d;
      return { x, z, y: heightAt(x, z) };
    });
    shafts = createShafts({ spots, sunDir: sunDirU.value, tint: new THREE.Color(1, 0.88, 0.68), strength: shaftPower });
    shafts.name = 'shafts';
    unmirrored(shafts);
    scene.add(shafts);
  }

  const wildlife = createWildlife({ heightAt, meadow: (x, z) => 1 - biomeAt(x, z).desert, snow: (x, z) => biomeAt(x, z).alpine, waterLevel: WATER_Y }, clearings);
  scene.add(wildlife.group);
  // animals only come out once they know where the trees are (squirrels forage round them, the rest hide by them)
  const solid = (Object.keys(BIOME_TREES) as BiomeName[]).flatMap((name) => biomeSpots[name].filter((t) => !SOFT[name].includes(t.model ?? -1)));
  wildlife.addTrees([...spots, ...solid].map((t) => ({ x: t.x, z: t.z, r: 0.45 })));
  const hub = buildHub(colliders);
  scene.add(hub.group);
  unmirrored(hub.group);

  const windNow = new THREE.Vector2();
  let relayer = 0;
  let lastDt = 1 / 60;
  // ground torn up since the last frame: the mesh, its normals and the grass height map follow it
  const torn = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  let scarred = false;
  const SEG = 350;
  const STEP = 700 / SEG;
  function flushTorn() {
    if (torn.x0 > torn.x1) return;
    const pos = geo.attributes.position;
    const nrm = geo.attributes.normal;
    const i0 = Math.max(0, Math.floor((torn.x0 + 350) / STEP) - 1);
    const i1 = Math.min(SEG, Math.ceil((torn.x1 + 350) / STEP) + 1);
    const j0 = Math.max(0, Math.floor((torn.z0 + 350) / STEP) - 1);
    const j1 = Math.min(SEG, Math.ceil((torn.z1 + 350) / STEP) + 1);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const x = i * STEP - 350;
        const z = j * STEP - 350;
        const k = j * (SEG + 1) + i;
        pos.setY(k, heightAt(x, z));
        const nx = heightAt(x - 1, z) - heightAt(x + 1, z);
        const nz = heightAt(x, z - 1) - heightAt(x, z + 1);
        const l = Math.hypot(nx, 2, nz);
        nrm.setXYZ(k, nx / l, 2 / l, nz / l);
      }
    pos.needsUpdate = true;
    nrm.needsUpdate = true;
    const t0 = Math.max(0, Math.floor(((torn.x0 + EXT) / (EXT * 2)) * HN) - 1);
    const t1 = Math.min(HN - 1, Math.ceil(((torn.x1 + EXT) / (EXT * 2)) * HN) + 1);
    const u0 = Math.max(0, Math.floor(((torn.z0 + EXT) / (EXT * 2)) * HN) - 1);
    const u1 = Math.min(HN - 1, Math.ceil(((torn.z1 + EXT) / (EXT * 2)) * HN) + 1);
    for (let j = u0; j <= u1; j++)
      for (let i = t0; i <= t1; i++) hd[j * HN + i] = THREE.DataUtils.toHalfFloat(heightAt(-EXT + ((i + 0.5) / HN) * EXT * 2, -EXT + ((j + 0.5) / HN) * EXT * 2));
    heightTex.needsUpdate = true;
    // what lies on the ground goes with it: fallen petals and rocks
    grove.settle(torn);
    for (const r of rockSets) r.settle(torn);
    torn.x0 = torn.z0 = Infinity;
    torn.x1 = torn.z1 = -Infinity;
  }
  return {
    /** Every forest in the valley, for spells that fell, burn or blow trees away. */
    forests: [forest, grove.forest, ...biomeForests],
    /** Small things standing in the world that a spell can break (the campfire). */
    props: hub.props,
    /** The village farmhouses (filled in once their model has loaded). */
    houses: hub.houses,
    /** The ground changed inside this box (see world/deform): redraw it next frame. */
    deformed(b: { x0: number; z0: number; x1: number; z1: number }) {
      torn.x0 = Math.min(torn.x0, b.x0);
      torn.z0 = Math.min(torn.z0, b.z0);
      torn.x1 = Math.max(torn.x1, b.x1);
      torn.z1 = Math.max(torn.z1, b.z1);
    },
    /** Fade the char and raw earth inside a box by share `k` (the ground there is mending). */
    unscar(b: { x0: number; z0: number; x1: number; z1: number }, k: number) {
      const cell = (SCAR_EXT * 2) / SCAR_N;
      const i0 = Math.max(0, Math.floor((b.x0 + SCAR_EXT) / cell) - 2);
      const i1 = Math.min(SCAR_N - 1, Math.ceil((b.x1 + SCAR_EXT) / cell) + 2);
      const j0 = Math.max(0, Math.floor((b.z0 + SCAR_EXT) / cell) - 2);
      const j1 = Math.min(SCAR_N - 1, Math.ceil((b.z1 + SCAR_EXT) / cell) + 2);
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const o = (j * SCAR_N + i) * 4;
          scars[o] = Math.floor(scars[o] * (1 - k));
          scars[o + 1] = Math.floor(scars[o + 1] * (1 - k));
        }
      scarred = true;
    },
    /** Mark the ground round x, z: 'char' blackens it, 'earth' turns up raw soil; `k` 0..1 strength. */
    scar(x: number, z: number, r: number, kind: 'char' | 'earth', k = 1) {
      const ch = kind === 'char' ? 0 : 1;
      const cell = (SCAR_EXT * 2) / SCAR_N;
      const ci = (x + SCAR_EXT) / cell;
      const cj = (z + SCAR_EXT) / cell;
      const rr = r / cell;
      for (let j = Math.max(0, Math.floor(cj - rr)); j <= Math.min(SCAR_N - 1, Math.ceil(cj + rr)); j++)
        for (let i = Math.max(0, Math.floor(ci - rr)); i <= Math.min(SCAR_N - 1, Math.ceil(ci + rr)); i++) {
          const d = Math.hypot(i - ci, j - cj) / rr;
          if (d >= 1) continue;
          // ragged edge: strongest in the middle, broken up toward the rim
          const v = k * (1 - d * d) * (0.75 + 0.25 * Math.sin(i * 12.9898 + j * 78.233));
          const o = (j * SCAR_N + i) * 4 + ch;
          scars[o] = Math.min(255, Math.max(scars[o], Math.round(v * 255)));
        }
      scarred = true;
    },
    colliders,
    /** Resolves once the sky (and so the sun's direction) has loaded. */
    skyReady,
    mood,
    sunDir: sunDirU.value,
    underwater: false,
    wildlifeGroup: wildlife.group,
    hunt: wildlife.hunt,
    setSneaking: wildlife.setSneaking,
    env,
    forceWeather: (_: 'rain' | 'snow' | 'storm') => {},
    /** A foot (or hoof, `r` larger) coming down in deep snow at (x, z). */
    tread(x: number, z: number, r: number) {
      trails.stamp(x, z, r);
    },
    /** Someone moving at `speed` (m/s) through water at (x, z), its surface at `y`: rings, a wake, splashes. */
    wade(x: number, z: number, speed: number, y = MARSH_WATER) {
      if (speed < 0.2) return;
      ripples.addDrop(x, z, Math.min(speed, 8) * 0.003 * lastDt * 60);
      if (speed > 4 && Math.random() < lastDt * speed * 2) splashes.burst(x, y, z, speed, 3 + Math.floor(Math.random() * 4));
    },
    update(t: number, focus: THREE.Vector3, dt = 1 / 60, camera?: THREE.Camera) {
      lastDt = dt;
      flushTorn();
      if (scarred) {
        scarred = false;
        scarTex.needsUpdate = true;
      }
      // parts load and grow in after they are added: keep them out of the mirror as they come
      if ((relayer -= dt) <= 0) {
        relayer = 1;
        for (const o of mirrorless) o.traverse((c) => c.layers.set(1));
      }
      if (camera) {
        camera.layers.enable(1);
        marsh.update(camera);
        river.update(camera);
        const c = camera.position;
        this.underwater = c.y < WATER_Y - 0.1 && heightAt(c.x, c.z) < c.y;
        submerged.on.value = this.underwater ? 1 : 0;
        underwater.update(t, dt, camera, focus);
      }
      ripples.update(dt, focus);
      trails.update(dt, focus);
      splashes.update(dt);
      postMood.gold.value = env.gold;
      underwater.light.value = submerged.light.value = 1 - env.night;
      push.value.copy(focus);
      if (camera) for (const u of updaters) u.update(camera.position);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDirU.value, 150);
      windNow.copy(windDir.value).multiplyScalar(0.6 + env.wind * 2.2);
      hub.update(t, dt, windNow, camera as THREE.PerspectiveCamera | undefined, env.night);
      wildlife.update(t, dt, focus, env, windNow, camera as THREE.PerspectiveCamera | undefined);
      cycle.update(dt, camera);
      pollen.fade.value = (1 - Math.min(1, env.rain * 2)) * (1 - env.snow) * (1 - env.night);
      pollen.resize(innerHeight);
      rain.update(env.rain, windNow, 0.3 + 0.7 * (1 - env.night));
      if (shafts) {
        shaftPower.value = (0.06 + 0.03 * env.gold) * (1 - env.night) * (1 - env.overcast);
        shafts.visible = shaftPower.value > 0.002;
        if ((aimIn -= dt) <= 0) (aimIn = 2), shafts.aim(sunDirU.value);
      }
    },
  };
}

/** Leafless broadleaf, grey with age, for the dead woods. */
const deadOak: TreeModel = {
  preset: 'Oak Large',
  seed: 8505,
  height: [12, 18],
  tweak: (o) => {
    (o.leaves as unknown as { count: number }).count = 0;
    (o.bark as unknown as { tint: number }).tint = 0x8a8278;
  },
};
const BIOME_TREES: Record<BiomeName, TreeModel[]> = { desert: DESERT, alpine: ALPINE, marsh: MARSH, deadwood: [...DEADWOOD, ALPINE[4], deadOak] };
/** Models the player walks through or over (tumbleweed, reeds, logs): no collider. */
const SOFT: Record<BiomeName, number[]> = { desert: [5], alpine: [], marsh: [2, 3], deadwood: [2, 3] };
/** Trees per biome, and the gap kept between them (m). */
const PLANT: Record<BiomeName, { n: number; gap: number }> = { desert: { n: 70, gap: 9 }, alpine: { n: 120, gap: 6 }, marsh: { n: 90, gap: 5 }, deadwood: { n: 80, gap: 6 } };

/** Scatters each biome's trees through its sector of the ring, inside the play area. */
function placeBiomes(heightAt: (x: number, z: number) => number, props = 1) {
  const r = rng(4242);
  const out = {} as Record<BiomeName, { x: number; z: number; model?: number }[]>;
  for (const name of Object.keys(PLANT) as BiomeName[]) {
    const list: { x: number; z: number; model?: number }[] = [];
    const { gap } = PLANT[name];
    const n = Math.round(PLANT[name].n * props);
    const models = BIOME_TREES[name].length;
    for (let tries = 0; list.length < n && tries < n * 200; tries++) {
      const a = r() * Math.PI * 2;
      const d = 155 + r() * (VALLEY_BOUND - 160);
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (biomeAt(x, z)[name] < 0.55) continue;
      if (name !== 'marsh' && heightAt(x, z) < WATER_Y + 0.6) continue;
      if (list.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < gap * gap)) continue;
      // marsh: cypresses on the islands, reeds at and in the water
      const model = name === 'marsh' ? (heightAt(x, z) > MARSH_WATER + 0.15 ? Math.floor(r() * 2) : 2 + Math.floor(r() * 2)) : Math.floor(r() * models);
      list.push({ x, z, model });
    }
    out[name] = list;
  }
  return out;
}

/** Ferns round the trunks, swaying, lit through from behind. */
async function ferns(scene: THREE.Scene, heightAt: (x: number, z: number) => number, windDir: THREE.Node<'vec2'> & { x: THREE.Node<'float'>; y: THREE.Node<'float'> }, trees: { x: number; z: number }[]) {
  const g = await gltfLoader().loadAsync(`${ASSETS}/fern_02/fern_02.gltf`);
  g.scene.updateMatrixWorld(true);
  const group = new THREE.Group();
  group.name = 'ferns';
  const r = rng(31);
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const list = trees.slice(0, 60);
  g.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    const src = mesh.material as THREE.MeshStandardMaterial;
    const m = new THREE.MeshStandardNodeMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap: src.roughnessMap, metalness: 0, roughness: 1, side: THREE.DoubleSide });
    m.alphaTest = 0.45;
    m.alphaToCoverage = alphaToCoverage();
    const h = positionLocal.y.div(b.max.y - b.min.y).clamp(0, 1.5);
    const amt = sin(time.mul(1.3).add(positionWorld.x.mul(0.2))).mul(0.06).add(0.04).mul(h.mul(h)).mul(0.35);
    m.positionNode = positionLocal.add(vec3(windDir.x.mul(amt), 0, windDir.y.mul(amt)));
    const t = texture(src.map!, uv());
    m.colorNode = vec4(t.rgb, t.a);
    translucent(m, float(0.3), 3, 0.2);
    const im = new THREE.InstancedMesh(geo, m, 100);
    for (let n = 0; n < 100; n++) {
      const tr = list[Math.floor(r() * list.length)];
      const a = r() * Math.PI * 2;
      const d = 1.2 + r() * 4;
      const x = tr.x + Math.cos(a) * d;
      const z = tr.z + Math.sin(a) * d;
      const s = 1 + r() * 0.7;
      m4.compose(new THREE.Vector3(x, heightAt(x, z) - 0.03, z), q4.setFromAxisAngle(up, r() * Math.PI * 2), new THREE.Vector3(s, s, s));
      im.setMatrixAt(n, m4);
    }
    im.castShadow = im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
  });
  scene.add(group);
}
