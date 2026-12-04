import * as THREE from 'three/webgpu';
import { float, length, mix, mx_noise_float, positionLocal, positionWorld, sin, smoothstep, texture, time, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CSMShadowNode } from 'three/examples/jsm/csm/CSMShadowNode.js';
import { fbm, rng } from '../world/noise';
import { Colliders } from '../world/colliders';
import { createWildlife } from '../world/wildlife';
import type { Env } from '../world/weather';
import { quality } from '../engine/quality';
import { postMood } from '../engine/post';
import { createMeadow } from './meadow';
import { createForest } from './forest';
import { createFlowerField, FIELDS } from './flowers';
import { createCherryGrove, GROVE } from './cherry';
import { loadSky, SKIES } from './sky';
import { realismGround } from './ground';
import { createRocks, type RockSpot } from './rocks';
import { hazeFog, translucent } from './atmosphere';

/**
 * The realism page's golden-hour valley as the game's world: the same ground, meadow, spider lily,
 * lily and rose fields, cherry grove, EZ-Tree woods, scanned rocks, sky, sun and haze, with the
 * village hub (crystal, campfire, farmhouses with windmills) set in its central clearing.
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
  return (x: number, z: number) => Math.max(0.6, base(x, z) + lift);
}

/** The valley's extent (m from the centre) the player is kept inside. */
export const VALLEY_BOUND = 300;
/** Where the player starts: at the edge of the spider lily field. */
export const VALLEY_SPAWN = (() => {
  const f = FIELDS.find((x) => x.kind === 'spiderLily') ?? FIELDS[0];
  return { x: f.x - f.r * 0.55, z: f.z - f.r * 0.35 };
})();

type Hub = { group: THREE.Group; update(t: number, dt: number, wind: THREE.Vector2, camera: THREE.PerspectiveCamera | undefined, night: number): void };

export function buildValleyWorld(scene: THREE.Scene, heightAt: (x: number, z: number) => number, buildHub: (c: Colliders) => Hub) {
  const colliders = new Colliders();
  const windDir = uniform(new THREE.Vector2(0.8, 0.6).normalize());
  const sunDirU = uniform(new THREE.Vector3(0.3, 0.2, 0.9).normalize());
  const sunColU = uniform(new THREE.Color(1, 0.8, 0.55));
  const push = uniform(new THREE.Vector3());
  const env: Env = { night: 0, gold: 1, rain: 0, snow: 0, storm: 0, wind: 0.3, wet: 0, flash: 0, overcast: 0, sand: 0 };
  postMood.gold.value = 1;
  scene.environmentIntensity = 0.38;
  scene.backgroundIntensity = 0.48;
  scene.fog = null;

  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.8, 0.55), 5.2);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(Math.max(2048, quality().shadowRes));
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.near = 1;
  sc.far = 600;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.02;
  const csm = new CSMShadowNode(sun, { cascades: 3, maxFar: 140, mode: 'practical', lightMargin: 120 });
  csm.fade = true;
  sun.shadow.shadowNode = csm;
  scene.add(sun, sun.target);

  // ground
  const geo = new THREE.PlaneGeometry(700, 700, 350, 350).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const wp = positionWorld.xz;
  const ground = new THREE.Mesh(
    geo,
    realismGround({
      base: ASSETS,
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

  const meadow = createMeadow({ heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push, scale: 1, lawns: [...FIELDS.map((f) => ({ x: f.x, z: f.z, r: f.r, k: 0.62 })), { x: GROVE.x, z: GROVE.z, r: GROVE.r, k: 0.4 }, { x: 0, z: 0, r: 26, k: 0.5 }] });
  meadow.name = 'grass';
  scene.add(meadow);

  // woods: a clearing round the village, trees thickening outward, glades for the fields and the grove
  const spots: { x: number; z: number; h?: number }[] = [];
  const fr = rng(808);
  const CLEAR = 30;
  for (let tries = 0; spots.length < 280 && tries < 90000; tries++) {
    const a = fr() * Math.PI * 2;
    const d = 10 + Math.sqrt(fr()) * 170;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const want = d < CLEAR ? 0 : THREE.MathUtils.smoothstep(d, CLEAR, CLEAR + 40) * (0.3 + 0.7 * THREE.MathUtils.smoothstep(fbm(x * 0.02 + 9, z * 0.02, 3), -0.25, 0.3));
    if (fr() > want) continue;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 4.8 * 4.8)) continue;
    if (FIELDS.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < (f.r + 5) ** 2)) continue;
    if ((GROVE.x - x) ** 2 + (GROVE.z - z) ** 2 < (GROVE.r + 4) ** 2) continue;
    spots.push(fr() < 0.33 ? { x, z, h: 6 + fr() * 6 } : { x, z });
  }
  for (const t of spots) colliders.add(t.x, t.z, 0.5);
  const forest = createForest({ heightAt, spots, windDir, sunDir: sunDirU, sunColor: sunColU });
  forest.group.name = 'forest';
  scene.add(forest.group);
  const fields = FIELDS.map((field) => createFlowerField({ field, heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push }));
  for (const f of fields) scene.add(Object.assign(f.group, { name: 'fields' }));
  const grove = createCherryGrove({ heightAt, windDir, sunDir: sunDirU, sunColor: sunColU });
  grove.group.name = 'grove';
  scene.add(grove.group);

  const updaters: { update(cam: THREE.Vector3): void }[] = [forest, grove, ...fields];
  const rr = rng(9);
  const rockSpots: RockSpot[] = [];
  for (let i = 0; i < 40; i++) {
    const a = rr() * Math.PI * 2;
    const d = 34 + rr() * 110;
    rockSpots.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, s: 0.4 + rr() * rr() * 2.6, model: i % 7 });
  }
  for (const t of spots.slice(0, 30)) rockSpots.push({ x: t.x + (rr() - 0.5) * 3, z: t.z + (rr() - 0.5) * 3, s: 0.3 + rr() * 0.6, model: 1 + Math.floor(rr() * 6) });
  for (const s of rockSpots) if ((s.s ?? 1) > 1) colliders.add(s.x, s.z, (s.s ?? 1) * 0.45);
  void createRocks({ spots: rockSpots, heightAt, base: ASSETS }).then((rocks) => {
    rocks.group.name = 'rocks';
    scene.add(rocks.group);
    updaters.push(rocks);
  });
  void ferns(scene, heightAt, windDir, spots);

  // the photographed golden-hour sky lights everything; haze takes its colour
  const skyReady = loadSky(SKIES.golden, { base: ASSETS, minSunY: 0.07 }).then(({ hdr, sunDir, sunColor }) => {
    scene.background = hdr;
    scene.environment = hdr;
    sunDirU.value.copy(sunDir);
    sun.color.copy(sunColor).lerp(new THREE.Color(1, 0.72, 0.45), 0.35);
    sunColU.value.copy(sun.color);
    scene.fogNode = hazeFog({ sky: hdr, sunDir: sunDirU, sunColor: sunColU, heightTex, extent: EXT, aerial: 0.0016, ground: 0.004, falloff: 0.09, mist: 0.009, mistHeight: 2.6, brightness: scene.backgroundIntensity });
  });

  const wildlife = createWildlife({ heightAt, meadow: () => 1, snow: () => 0, waterLevel: -100 }, []);
  scene.add(wildlife.group);
  const hub = buildHub(colliders);
  scene.add(hub.group);

  const windNow = new THREE.Vector2();
  return {
    colliders,
    /** Resolves once the sky (and so the sun's direction) has loaded. */
    skyReady,
    sunDir: sunDirU.value,
    underwater: false,
    wildlifeGroup: wildlife.group,
    hunt: wildlife.hunt,
    setSneaking: wildlife.setSneaking,
    env,
    forceWeather: (_: 'rain' | 'snow' | 'storm') => {},
    update(t: number, focus: THREE.Vector3, dt = 1 / 60, camera?: THREE.Camera) {
      postMood.gold.value = 1;
      push.value.copy(focus);
      if (camera) for (const u of updaters) u.update(camera.position);
      sun.target.position.copy(focus);
      sun.position.copy(focus).addScaledVector(sunDirU.value, 150);
      windNow.copy(windDir.value).multiplyScalar(0.6 + env.wind * 2.2);
      hub.update(t, dt, windNow, camera as THREE.PerspectiveCamera | undefined, 0);
      wildlife.update(t, dt, focus, env, windNow, camera as THREE.PerspectiveCamera | undefined);
    },
  };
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
