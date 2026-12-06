import * as THREE from 'three/webgpu';
import { cameraViewMatrix, dot, float, positionViewDirection, pow, reflector, length, max, mix, mx_noise_float, mx_noise_vec3, normalWorldGeometry, positionLocal, positionWorld, sin, smoothstep, texture, time, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CSMShadowNode } from 'three/examples/jsm/csm/CSMShadowNode.js';
import { fbm, rng } from '../world/noise';
import { Colliders } from '../world/colliders';
import { createWildlife } from '../world/wildlife';
import type { Env } from '../world/env';
import { quality } from '../engine/quality';
import { postMood } from '../engine/post';
import { createMeadow } from './meadow';
import { createForest, forestFill } from './forest';
import { createFlowerField, FIELDS } from './flowers';
import { createCherryGrove, GROVE } from './cherry';
import { loadSky, shrinkSky, SKIES } from './sky';
import { createNightSky, navyNight } from './nightSky';
import { createRipples, createSplashes } from './ripples';
import { createTrails } from './trails';
import { mirrorPass } from './mirror';
import { realismGround } from './ground';
import { createRocks, type RockSpot } from './rocks';
import { createShafts, hazeFog, translucent } from './atmosphere';
import { createPollen } from './drift';
import { toonFill, toonLevel } from '../characters/toon';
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
  return (x: number, z: number) => Math.max(0.6, biomeHeight(x, z, base(x, z) + lift));
}

/** The valley's extent (m from the centre) the player is kept inside. */
export const VALLEY_BOUND = 300;
/** Where the player starts: at the edge of the spider lily field. */
export const VALLEY_SPAWN = (() => {
  const f = FIELDS.find((x) => x.kind === 'spiderLily') ?? FIELDS[0];
  return { x: f.x - f.r * 0.55, z: f.z - f.r * 0.35 };
})();

/** Time of day the valley is shown at. */
export type Mood = 'day' | 'golden' | 'night';

/**
 * Per-mood light, after the realism page: a photographed sky (its sun or moon sets the light's
 * direction and colour), how much the sky fills the shade, and the haze.
 */
const MOODS: Record<Mood, { sky: string; sun: number; color?: [number, number, number]; warm?: number; env: number; bg: number; fill: number; toon: number; toonLevel: number; haze: { aerial: number; ground: number; mist: number; mistHeight: number } }> = {
  day: { sky: SKIES.day, sun: 3.2, color: [1, 0.96, 0.9], env: 0.7, bg: 1, fill: 0.3, toon: 1, toonLevel: 0.78, haze: { aerial: 0.0008, ground: 0.0015, mist: 0.002, mistHeight: 2 } },
  golden: { sky: SKIES.golden, sun: 5.2, warm: 0.35, env: 0.38, bg: 0.48, fill: 0.22, toon: 0.7, toonLevel: 0.78, haze: { aerial: 0.0016, ground: 0.004, mist: 0.009, mistHeight: 2.6 } },
  // moonlight: a cool, dim key light from the moon in the photograph, the starry sky as fill
  night: { sky: 'rogland_clear_night', sun: 0.9, color: [0.62, 0.72, 1], env: 2.2, bg: 0.35, fill: 0.08, toon: 0.1, toonLevel: 0.55, haze: { aerial: 0.0012, ground: 0.003, mist: 0.006, mistHeight: 2.2 } },
};

/** ?sky=day|golden|night picks the time of day; otherwise each visit opens at a random one. */
export function pickMood(): Mood {
  const want = new URLSearchParams(location.search).get('sky');
  if (want === 'day' || want === 'golden' || want === 'night') return want;
  const all: Mood[] = ['day', 'golden', 'night'];
  return all[Math.floor(Math.random() * all.length)];
}

type Hub = { group: THREE.Group; update(t: number, dt: number, wind: THREE.Vector2, camera: THREE.PerspectiveCamera | undefined, night: number): void };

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
  const M = MOODS[mood];
  const colliders = new Colliders();
  const windDir = uniform(new THREE.Vector2(0.8, 0.6).normalize());
  const sunDirU = uniform(new THREE.Vector3(0.3, 0.2, 0.9).normalize());
  const sunColU = uniform(new THREE.Color(1, 0.8, 0.55));
  const push = uniform(new THREE.Vector3());
  const env: Env = { night: mood === 'night' ? 1 : 0, gold: mood === 'golden' ? 1 : 0, rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0, flash: 0, overcast: 0, sand: 0 };
  postMood.gold.value = env.gold;
  scene.environmentIntensity = M.env;
  scene.backgroundIntensity = M.bg;
  forestFill.value = M.fill;
  toonFill.value = M.toon;
  toonLevel.value = M.toonLevel;
  scene.fog = null;

  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.8, 0.55), M.sun);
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
          litter: max(regions.woods(wp).mul(0.85), B.w.mul(0.75)).mul(float(1).sub(B.z)),
          mud: B.z,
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
        return mix(g, vec3(0.5, 0.32, 0.34), petals.mul(0.35));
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
      return float(1).sub(smoothstep(0.15, 0.5, max(B.x, B.y))).sub(B.w.mul(0.7)).sub(B.z.mul(0.55)).max(0);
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
  const rUV = positionWorld.xz.sub(ripples.centre).div(ripples.extent * 2).add(0.5);
  const e = 1 / 256;
  const cellM = (ripples.extent * 2) / 256;
  const rh = (o: [number, number]) => texture(ripples.texture, rUV.add(vec2(...o))).r;
  const ring = vec2(rh([e, 0]).sub(rh([-e, 0])), rh([0, e]).sub(rh([0, -e]))).div(2 * cellM);
  const wind1 = mx_noise_vec3(vec3(positionWorld.xz.mul(0.6).add(time.mul(vec2(0.25, 0.1))), time.mul(0.3))).xy;
  const wind2 = mx_noise_vec3(vec3(positionWorld.xz.mul(2.1).sub(time.mul(vec2(0.15, 0.3))), time.mul(0.5))).xy;
  const slope = ring.add(wind1.mul(0.03)).add(wind2.mul(0.015));
  const waterNormal = cameraViewMatrix.mul(vec4(vec3(slope.x.negate(), 1, slope.y.negate()).normalize(), 0)).xyz.normalize();
  const waterOpacity = smoothstep(0.25, 0.55, regions.sample(positionWorld.xz).z).mul(0.92);
  const waterMaterial = () => {
    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0, roughness: 0.04 });
    m.colorNode = vec3(0.025, 0.04, 0.035);
    m.normalNode = waterNormal;
    m.opacityNode = waterOpacity;
    return m;
  };
  // low: the sky (and moon) from the environment map only; medium and up: a true mirror of the
  // scene above (people, trees, sky, moon; not the grass and flowers), bent by the ripples, drawn
  // only near the marsh
  const waterLow = waterMaterial();
  let waterHigh: THREE.MeshStandardNodeMaterial | null = null;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(260, 640, 1, 1).rotateX(-Math.PI / 2), waterLow);
  water.position.set(-230, MARSH_WATER, 0);
  // dev: ?mirror=0 turns it off, to weigh its cost
  if (Q.post && !(import.meta.env.DEV && new URLSearchParams(location.search).get('mirror') === '0')) {
    const mirror = reflector({ resolutionScale: 0.5, bounces: false });
    mirror.target.rotateX(-Math.PI / 2);
    mirrorPass(mirror, () => [sun, ...(csm as unknown as { lights: THREE.DirectionalLight[] }).lights]);
    mirror.uvNode = mirror.uvNode!.add(slope.mul(0.04));
    waterHigh = waterMaterial();
    const facing = max(dot(waterNormal, positionViewDirection), 0);
    const fresnel = mix(0.25, 1, pow(float(1).sub(facing), 5));
    waterHigh.envNode = vec3(0);
    waterHigh.emissiveNode = mirror.rgb.mul(fresnel);
  }
  water.name = 'water';
  scene.add(water);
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

  const pollen = mood === 'night' ? null : createPollen({ count: Q.post ? 700 : 200, box: 24, sunDir: sunDirU, sunColor: sunColU, windDir });
  if (pollen) scene.add(pollen.sprite);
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
  for (const s of [...rockSpots, ...snowRocks]) if ((s.s ?? 1) > 1) colliders.add(s.x, s.z, (s.s ?? 1) * 0.45);
  void createRocks({ spots: snowRocks, heightAt, base: ASSETS, snow: float(1) }).then((rocks) => {
    rocks.group.name = 'rocks-snow';
    scene.add(unmirrored(rocks.group));
    updaters.push(rocks);
  });
  void createRocks({ spots: rockSpots, heightAt, base: ASSETS }).then((rocks) => {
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
        return float(1).sub(max(max(B.x, B.y), B.z));
      },
    }).then((g) => scene.add(unmirrored(Object.assign(g, { name: 'cover' }))));

  // the photographed sky lights everything; haze takes its colour
  let night: ReturnType<typeof createNightSky> | null = null;
  const skyReady = loadSky(M.sky, { base: ASSETS, minSunY: mood === 'day' ? 0.35 : 0.07 }).then(({ hdr, sunDir, sunColor }) => {
    if (mood === 'night') {
      navyNight(hdr, M.bg);
      night = createNightSky(scene, sunDirU.value);
    }
    // the full photograph is the visible sky; a quarter-size copy lights the scene, as its prefiltered
    // maps from the full 4096x2048 float image cost tens of seconds of GPU work while loading
    const light = shrinkSky(hdr);
    scene.background = hdr;
    scene.environment = light;
    sunDirU.value.copy(sunDir);
    if (M.color) sun.color.setRGB(...M.color);
    else sun.color.copy(sunColor).lerp(new THREE.Color(1, 0.72, 0.45), M.warm ?? 0);
    // the light the plants' translucency reads: dimmed with the key light, so leaves never glow by moonlight
    sunColU.value.copy(sun.color).multiplyScalar(Math.min(1, M.sun / 3.2));
    scene.fogNode = hazeFog({ sky: light, sunDir: sunDirU, sunColor: sunColU, heightTex, extent: EXT, falloff: 0.09, ...M.haze, brightness: scene.backgroundIntensity });
    // beams through the gaps in the cherry crowns, for the falling petals to drift through
    // large additive beams overdraw heavily on weak GPUs: medium and up only
    if (mood !== 'night' && Q.post) {
      const r = rng(907);
      const spots = Array.from({ length: 14 }, () => {
        const a = r() * Math.PI * 2;
        const d = Math.sqrt(r()) * GROVE.r * 0.8;
        const x = GROVE.x + Math.cos(a) * d;
        const z = GROVE.z + Math.sin(a) * d;
        return { x, z, y: heightAt(x, z) };
      });
      const shafts = createShafts({ spots, sunDir: sunDir, tint: sun.color.clone().lerp(new THREE.Color(1, 0.9, 0.75), 0.5), strength: mood === 'golden' ? 0.09 : 0.06 });
      shafts.name = 'shafts';
      unmirrored(shafts);
      scene.add(shafts);
    }
  });

  const wildlife = createWildlife({ heightAt, meadow: (x, z) => 1 - biomeAt(x, z).desert, snow: (x, z) => biomeAt(x, z).alpine, waterLevel: -100 }, clearings);
  scene.add(wildlife.group);
  const hub = buildHub(colliders);
  scene.add(hub.group);
  unmirrored(hub.group);

  const windNow = new THREE.Vector2();
  let relayer = 0;
  let lastDt = 1 / 60;
  return {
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
    /** Someone moving at `speed` (m/s) through the marsh water at (x, z): rings, a wake, splashes. */
    wade(x: number, z: number, speed: number) {
      if (speed < 0.2) return;
      ripples.addDrop(x, z, Math.min(speed, 8) * 0.003 * lastDt * 60);
      if (speed > 4 && Math.random() < lastDt * speed * 2) splashes.burst(x, MARSH_WATER, z, speed, 3 + Math.floor(Math.random() * 4));
    },
    update(t: number, focus: THREE.Vector3, dt = 1 / 60, camera?: THREE.Camera) {
      lastDt = dt;
      // parts load and grow in after they are added: keep them out of the mirror as they come
      if ((relayer -= dt) <= 0) {
        relayer = 1;
        for (const o of mirrorless) o.traverse((c) => c.layers.set(1));
      }
      if (camera) {
        camera.layers.enable(1);
        // the mirror only within 120 m of the marsh's water
        const p = camera.position;
        const near = Math.hypot(Math.max(0, Math.abs(p.x + 230) - 130), Math.max(0, Math.abs(p.z) - 320)) < 120;
        water.material = waterHigh && near ? waterHigh : waterLow;
      }
      ripples.update(dt, focus);
      trails.update(dt, focus);
      splashes.update(dt);
      postMood.gold.value = env.gold;
      push.value.copy(focus);
      if (camera) for (const u of updaters) u.update(camera.position);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDirU.value, 150);
      windNow.copy(windDir.value).multiplyScalar(0.6 + env.wind * 2.2);
      hub.update(t, dt, windNow, camera as THREE.PerspectiveCamera | undefined, env.night);
      wildlife.update(t, dt, focus, env, windNow, camera as THREE.PerspectiveCamera | undefined);
      if (night && camera) night.update(dt, camera);
      if (pollen) {
        pollen.fade.value = (1 - Math.min(1, env.rain * 2)) * (1 - env.snow);
        pollen.resize(innerHeight);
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
  const g = await new GLTFLoader().loadAsync(`${ASSETS}/fern_02/fern_02.gltf`);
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
    m.alphaToCoverage = true;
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
