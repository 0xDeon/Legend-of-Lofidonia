import * as THREE from 'three/webgpu';
import { alphaToCoverage } from '../engine/quality';
import { gltfLoader } from '../engine/gltf';
import {
  unpackRGBToNormal, packNormalToRGB, float, mix, mrt, mx_noise_float, normalView, output, pass, positionGeometry, positionLocal, positionWorld, renderOutput, sample, sin, smoothstep, texture, time, uniform, uv, vec2, vec3, vec4, length, screenUV,
} from 'three/tsl';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { dof } from 'three/examples/jsm/tsl/display/DepthOfFieldNode.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSMShadowNode } from 'three/examples/jsm/csm/CSMShadowNode.js';
import { fbm, rng } from '../world/noise';
import { createMeadow } from './meadow';
import { createForest } from './forest';
import { createFlowerField, FIELDS } from './flowers';
import { createCherryGrove, GROVE } from './cherry';
import { loadSky, SKIES } from './sky';
import { realismGrade } from './grade';
import { realismGround } from './ground';
import { createRocks, type RockSpot } from './rocks';
import { ALPINE, DEADWOOD, DESERT, MARSH } from './biomes';
import { createGroundCover, DEFAULT_COVER, PEBBLES, WILDFLOWERS } from './cover';
import { createDapple, createDust, createShafts, hazeFog, translucent } from './atmosphere';

/**
 * Realism slice: one small meadow valley at golden hour, built only from scanned (Poly Haven, CC0)
 * assets, lit by a real sky, on the WebGPU renderer with a film-style post stack. A test bed for the
 * look, separate from the game.
 */

const q = new URLSearchParams(location.search);
/** ?sky=day: clear midday sky (to compare with Grassworks); default is golden hour. */
const DAY = q.get('sky') === 'day';
/** The forest mood from the reference video: dark under the canopy, teal haze, gold sun patches. */
const FOREST = (q.get('mood') ?? (q.get('view') === 'forest' ? 'forest' : '')) === 'forest';
const ASSETS = '/realism';
/** ?hide=grass,forest,...: leave systems out, to measure what each costs. */
const HIDE = new Set((q.get('hide') ?? '').split(','));

/** ?rs=: render scale on top of the device pixel ratio (quality setting, default 1.0). */
const RENDER_SCALE = Number(q.get('rs') ?? 1);
const MSAA = Number(q.get('msaa') ?? 4);
const pixelRatio = () => Math.min(devicePixelRatio, 2) * RENDER_SCALE;
const renderer = new THREE.WebGPURenderer({ antialias: MSAA > 1, samples: MSAA });
renderer.setPixelRatio(pixelRatio());
renderer.setSize(innerWidth, innerHeight);
console.warn(`resolution: canvas ${renderer.domElement.width}x${renderer.domElement.height}, css ${innerWidth}x${innerHeight}, devicePixelRatio ${devicePixelRatio}, render scale ${RENDER_SCALE} (was capped at ${Math.min(devicePixelRatio, 1.5)})`);
renderer.toneMapping = q.get('tm') === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = Number(q.get('exp') ?? (FOREST ? 0.68 : 0.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const add = (name: string, o: THREE.Object3D) => {
  o.name = name;
  if (!HIDE.has(name)) scene.add(o);
};
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.05, 1500);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// ---------------------------------------------------------------- land
const heightAt = (x: number, z: number) => {
  const rolling = fbm(x * 0.012 + 4, z * 0.012 - 2, 4) * 5;
  const hills = Math.max(0, Math.hypot(x, z) - 90) * 0.12 * (0.6 + fbm(x * 0.01, z * 0.01, 3));
  return rolling + hills;
};

function buildGround() {
  const size = 700;
  const geo = new THREE.PlaneGeometry(size, size, 350, 350).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const wp = positionWorld.xz;
  // ?biomes: test the game's biome layers in bands across the valley
  const band = (c: number) => smoothstep(c - 12, c - 4, positionWorld.x).mul(smoothstep(c + 12, c + 4, positionWorld.x));
  const weights = q.has('biomes') ? { mud: band(-60), sand: band(-20), snow: band(20), rock: band(60), trail: band(100), shore: band(140) } : undefined;
  const mat = realismGround({
    base: ASSETS,
    weights,
    // the flower fields read as a wash of their colour from afar; fallen petals carpet the cherry grove
    tint: (ground, k) => {
      let g = ground;
      for (const f of FIELDS) g = mix(g, vec3(...f.ground), smoothstep(f.r + 2, f.r - 8, length(wp.sub(vec2(f.x, f.z)))).mul(k.mul(0.55)));
      const petals = smoothstep(GROVE.r, GROVE.r - 10, length(wp.sub(vec2(GROVE.x, GROVE.z)))).mul(smoothstep(-0.2, 0.5, mx_noise_float(vec3(wp.mul(0.4), 6.0))));
      return mix(g, vec3(0.5, 0.32, 0.34), petals.mul(0.35));
    },
  });
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- sky and sun

// ---------------------------------------------------------------- wind (shared by every plant)
const windDir = uniform(new THREE.Vector2(0.8, 0.6).normalize());
const sunDirU = uniform(new THREE.Vector3(0, 1, 0));
const sunColU = uniform(new THREE.Color(1, 0.8, 0.55));
const wp2 = positionLocal.xz;
const drift = windDir.mul(time.mul(3.5));
// broad gusts roll across the field, finer ripples ride on them
const gust = smoothstep(
  -0.3,
  0.65,
  mx_noise_float(vec3(wp2.sub(drift).mul(0.05), time.mul(0.1))).mul(0.75).add(mx_noise_float(vec3(wp2.sub(drift.mul(1.7)).mul(0.22), 3.0)).mul(0.25)),
);

/** A plant material: sways with the wind (more toward its top) and glows when the sun is behind it. */
function plantMaterial(src: THREE.MeshStandardMaterial, heightRef: number, flex: number) {
  const m = new THREE.MeshStandardNodeMaterial();
  m.map = src.map;
  m.normalMap = src.normalMap;
  m.roughnessMap = src.roughnessMap;
  m.metalness = 0;
  m.roughness = 1;
  m.side = THREE.DoubleSide;
  m.alphaTest = 0.45;
  m.transparent = false;
  m.alphaToCoverage = alphaToCoverage();
  const h = positionGeometry.y.div(heightRef).clamp(0, 1.5);
  const flutter = sin(time.mul(4.7).add(wp2.x.mul(1.3)).add(wp2.y.mul(0.9))).mul(0.07);
  const amt = gust.mul(0.5).add(0.06).add(flutter).mul(h.mul(h)).mul(flex);
  m.positionNode = positionLocal.add(vec3(windDir.x.mul(amt), amt.mul(amt).mul(-0.35), windDir.y.mul(amt)));
  const t = texture(src.map!, uv());
  // a gust lays blades over and shows their paler side
  m.colorNode = vec4(t.rgb.mul(mix(float(1), vec3(1.22, 1.2, 1.05), gust.mul(h).mul(0.6))), t.a);
  // sunlight through the leaves when looking toward the sun
  translucent(m, h.mul(0.35).add(0.15), 3, 0.2);
  return m;
}

/** Meshes from a Poly Haven model, each re-centred on its own base. */
async function parts(id: string) {
  const g = await gltfLoader().loadAsync(`${ASSETS}/${id}/${id}.gltf`);
  const out: { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; h: number }[] = [];
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
    out.push({ geo, mat: mesh.material as THREE.MeshStandardMaterial, h: b.max.y - b.min.y });
  });
  return out;
}

type Placer = (r: () => number) => { x: number; z: number; s: number } | null;

function scatter(list: Awaited<ReturnType<typeof parts>>, count: number, place: Placer, seed: number, flex: number, shadows = true) {
  const r = rng(seed);
  const per = Math.ceil(count / list.length);
  const group = new THREE.Group();
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const col = new THREE.Color();
  for (const p of list) {
    const im = new THREE.InstancedMesh(p.geo, plantMaterial(p.mat, p.h, flex), per);
    let n = 0;
    for (let tries = 0; n < per && tries < per * 20; tries++) {
      const at = place(r);
      if (!at) continue;
      q4.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI * 2);
      m4.compose(new THREE.Vector3(at.x, heightAt(at.x, at.z) - 0.03, at.z), q4, new THREE.Vector3(at.s, at.s * (0.85 + r() * 0.35), at.s));
      im.setMatrixAt(n, m4);
      // green to sun-bleached straw, clump by clump
      const dry = r();
      im.setColorAt(n, col.setRGB(1, 1, 1).lerp(new THREE.Color(1.15, 1.0, 0.7), dry * dry * 0.6).multiplyScalar(0.85 + r() * 0.25));
      n++;
    }
    im.count = n;
    im.castShadow = shadows;
    im.receiveShadow = true;
    im.frustumCulled = false;
    group.add(im);
  }
  return group;
}

async function main() {
  const hud = document.getElementById('hud')!;
  await renderer.init();
  const { hdr, sunDir, sunColor } = await loadSky(q.get('hdri') ?? (DAY ? SKIES.day : FOREST ? SKIES.forest : SKIES.golden), { base: ASSETS, minSunY: FOREST ? 0.55 : 0.07 });
  const GOLD = !DAY && !FOREST;
  scene.background = hdr;
  scene.environment = hdr;
  // golden hour: little fill from the sky, so the shade side stays deep and the sun side glows
  scene.environmentIntensity = Number(q.get('env') ?? (FOREST ? 0.3 : GOLD ? 0.38 : 0.7));
  scene.backgroundIntensity = Number(q.get('bg') ?? (FOREST ? 0.55 : GOLD ? 0.48 : 1));
  sunDirU.value.copy(sunDir);
  if (!GOLD) scene.fog = new THREE.FogExp2(FOREST ? new THREE.Color(0.16, 0.24, 0.25) : new THREE.Color(0.72, 0.8, 0.9), Number(q.get('fog') ?? (FOREST ? 0.014 : 0.0012)));

  const sun = new THREE.DirectionalLight(DAY ? new THREE.Color(1, 0.96, 0.9) : GOLD ? sunColor.clone().lerp(new THREE.Color(1, 0.72, 0.45), 0.35) : new THREE.Color(1, 0.78, 0.55), Number(q.get('sun') ?? (FOREST ? 4.5 : GOLD ? 5.2 : 3.2)));
  sun.position.copy(sunDir).multiplyScalar(120);
  sun.castShadow = true;
  const SHADOW = Number(q.get('shadow') ?? 4096);
  sun.shadow.mapSize.set(SHADOW, SHADOW);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  sc.near = 1;
  sc.far = 600;
  sun.shadow.bias = -0.0002;
  sun.shadow.normalBias = 0.02;
  // cascades: the first covers a few metres round the player at full map resolution
  const csm = q.get('csm') === '0' ? null : new CSMShadowNode(sun, { cascades: 3, maxFar: 140, mode: 'practical', lightMargin: 120 });
  if (csm) {
    csm.fade = true;
    sun.shadow.shadowNode = csm;
  } else {
    sc.left = sc.bottom = -45;
    sc.right = sc.top = 45;
  }
  scene.add(sun, sun.target);
  sunColU.value.copy(sun.color);

  add('ground', buildGround());

  // grass: Grassworks-style meadow following the camera; height comes from a baked map
  const EXT = 350;
  const HN = 512;
  const hd = new Uint16Array(HN * HN);
  for (let j = 0; j < HN; j++)
    for (let i = 0; i < HN; i++) hd[j * HN + i] = THREE.DataUtils.toHalfFloat(heightAt(-EXT + ((i + 0.5) / HN) * EXT * 2, -EXT + ((j + 0.5) / HN) * EXT * 2));
  const heightTex = new THREE.DataTexture(hd, HN, HN, THREE.RedFormat, THREE.HalfFloatType);
  heightTex.magFilter = heightTex.minFilter = THREE.LinearFilter;
  heightTex.needsUpdate = true;
  if (GOLD)
    scene.fogNode = hazeFog({
      sky: hdr,
      sunDir: sunDirU,
      sunColor: sunColU,
      heightTex,
      extent: EXT,
      aerial: Number(q.get('haze') ?? 0.0016),
      ground: Number(q.get('fog') ?? 0.004),
      falloff: 0.09,
      mist: Number(q.get('mist') ?? 0.009),
      mistHeight: 2.6,
      brightness: scene.backgroundIntensity,
    });
  const push = uniform(new THREE.Vector3());
  add('grass', createMeadow({ heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push, scale: Number(q.get('n') ?? 1), lawns: [...FIELDS.map((f) => ({ x: f.x, z: f.z, r: f.r, k: 0.62 })), { x: GROVE.x, z: GROVE.z, r: GROVE.r, k: 0.4 }] }));
  // flowers in drifts, ferns and rocks where the land rises
  const flowers = (await Promise.all((q.get('small') ?? 'celandine_01,dandelion_01').split(',').map((id) => parts(id)))).flat().filter((p) => p.geo.attributes.position.count <= 5000);
  add('smallflowers',
    scatter(flowers, 500, (r) => {
      const x = (r() - 0.5) * 60;
      const z = (r() - 0.5) * 60;
      return fbm(x * 0.06 + 40, z * 0.06, 2) > 0.15 ? { x, z, s: 1.4 + r() * 0.8 } : null;
    }, 23, 0.6, false),
  );
  // the hero cherry: ahead and to the left of the hero camera, its crown framing the top left of the shot
  const fwd = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
  const heroTree = { x: -fwd.x * 9 + fwd.x * 6.5 + fwd.z * 5.2, z: -fwd.z * 9 + fwd.z * 6.5 - fwd.x * 5.2, yaw: 0.6 };
  // forest: a clearing in the middle, a few lone trees in it, woods thickening outward; trees kept
  // at least ~5 m apart so you can walk between them
  const spots: { x: number; z: number; h?: number }[] = [];
  const fr = rng(808);
  const CLEAR = 24;
  for (let tries = 0; spots.length < Number(q.get('trees') ?? 280) && tries < 90000; tries++) {
    const a = fr() * Math.PI * 2;
    const d = 10 + Math.sqrt(fr()) * 170;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const want = d < CLEAR ? 0.02 : THREE.MathUtils.smoothstep(d, CLEAR, CLEAR + 40) * (0.3 + 0.7 * THREE.MathUtils.smoothstep(fbm(x * 0.02 + 9, z * 0.02, 3), -0.25, 0.3));
    if (fr() > want) continue;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 4.8 * 4.8)) continue;
    // glades for the flower fields and the cherry grove
    if (FIELDS.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < (f.r + 5) ** 2)) continue;
    if ((GROVE.x - x) ** 2 + (GROVE.z - z) ** 2 < (GROVE.r + 4) ** 2) continue;
    if ((heroTree.x - x) ** 2 + (heroTree.z - z) ** 2 < 10 * 10) continue;
    // woods of mixed age: a third are young trees, well under the old ones
    spots.push(fr() < 0.33 ? { x, z, h: 6 + fr() * 6 } : { x, z });
  }
  // ?treeset=desert|alpine|marsh|deadwood: try the game's biome tree sets in place of the woods
  const SETS = { desert: DESERT, alpine: ALPINE, marsh: MARSH, deadwood: DEADWOOD } as const;
  const treeSet = SETS[q.get('treeset') as keyof typeof SETS];
  const forest = createForest({ heightAt, spots, windDir, sunDir: sunDirU, sunColor: sunColU, models: treeSet, snow: q.get('treeset') === 'alpine' ? float(1) : undefined, renderer: q.get('impostors') === '0' ? undefined : renderer });
  add('forest', forest.group);
  const fields = FIELDS.map((field) => createFlowerField({ field, heightTex, extent: EXT, windDir, sunDir: sunDirU, sunColor: sunColU, push }));
  for (const f of fields) add('fields', f.group);
  // sunlit patches everywhere outside the woods' own canopy (?dapple=0 turns them off, a number sets shade cover)
  const dappleCover = Number(q.get('dapple') ?? (FOREST || GOLD ? 0 : 0.55));
  const dapple = dappleCover > 0 ? createDapple({ windDir, coverage: dappleCover }) : null;
  if (dapple) add('dapple', dapple);
  const grove = createCherryGrove({ heightAt, windDir, sunDir: sunDirU, sunColor: sunColU, renderer: q.get('impostors') === '0' ? undefined : renderer, hero: q.get('hero') === '0' ? undefined : heroTree });
  add('grove', grove.group);
  if (FOREST) {
    // light shafts where the sun gets through: between trees at the clearing's edge and in the woods
    const shaftR = rng(19);
    const shaftSpots: { x: number; z: number; y: number }[] = [];
    // gaps in the canopy, each letting through a few thin, nearly parallel beams
    for (let tries = 0; shaftSpots.length < 90 && tries < 4000; tries++) {
      const a = shaftR() * Math.PI * 2;
      const d = 12 + shaftR() * 50;
      const gx = Math.cos(a) * d;
      const gz = Math.sin(a) * d;
      if (spots.some((t) => (t.x - gx) ** 2 + (t.z - gz) ** 2 < 2.5 * 2.5)) continue;
      const beams = 2 + Math.floor(shaftR() * 4);
      for (let b = 0; b < beams; b++) {
        const x = gx + (shaftR() - 0.5) * 2.2;
        const z = gz + (shaftR() - 0.5) * 2.2;
        shaftSpots.push({ x, z, y: heightAt(x, z) - 1 });
      }
    }
    scene.add(createShafts({ spots: shaftSpots, sunDir }));
    scene.add(createDust({ count: 2500, box: 24, sunDir: sunDirU }));
  }
  const trees = spots.slice(0, 60).map((t) => new THREE.Vector3(t.x, 0, t.z));
  const ferns = await parts('fern_02');
  add('ferns',
    scatter(ferns, 100, (r) => {
      const t = trees[Math.floor(r() * trees.length)];
      const a = r() * Math.PI * 2;
      const d = 1.2 + r() * 4;
      return { x: t.x + Math.cos(a) * d, z: t.z + Math.sin(a) * d, s: 1 + r() * 0.7 };
    }, 31, 0.35),
  );
  if (q.has('cover')) add('cover', await createGroundCover({ heightTex, extent: EXT, windDir, base: ASSETS, kinds: q.get('cover') === 'wild' ? WILDFLOWERS : q.get('cover') === 'pebbles' ? PEBBLES : q.get('cover') ? DEFAULT_COVER.filter((k) => q.get('cover')!.split(',').includes(k.id)) : undefined }));
  const sunFlat0 = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
  // scanned rocks: scattered boulders, mossy stones round the tree trunks
  const rr = rng(9);
  const rockSpots: RockSpot[] = [];
  for (let i = 0; i < 40; i++) {
    const a = rr() * Math.PI * 2;
    const d = 8 + rr() * 120;
    rockSpots.push({ x: Math.cos(a) * d, z: Math.sin(a) * d, s: 0.4 + rr() * rr() * 2.6, model: i % 7 });
  }
  for (const t of trees.slice(0, 30)) rockSpots.push({ x: t.x + (rr() - 0.5) * 3, z: t.z + (rr() - 0.5) * 3, s: 0.3 + rr() * 0.6, model: 1 + Math.floor(rr() * 6) });
  // foreground framing for the hero shot: a mossy boulder low on the right, ferns either side
  const right = new THREE.Vector3(-sunFlat0.z, 0, sunFlat0.x);
  const camAt = sunFlat0.clone().multiplyScalar(-9);
  const frame = (f: number, r: number) => camAt.clone().add(sunFlat0.clone().multiplyScalar(f)).add(right.clone().multiplyScalar(r));
  const fr0 = frame(4.2, 2.9);
  rockSpots.push({ x: fr0.x, z: fr0.z, s: 2.6, model: 3, yaw: 1.1 });
  const fr1 = frame(6.5, -3.2);
  rockSpots.push({ x: fr1.x, z: fr1.z, s: 0.9, model: 5 });
  add('ferns',
    scatter(ferns, 14, (r) => {
      const p = r() < 0.6 ? frame(2.6 + r() * 1.6, 1.2 + r() * 1.8) : frame(3 + r() * 2.5, -2 - r() * 1.8);
      return { x: p.x, z: p.z, s: 1.1 + r() * 0.6 };
    }, 47, 0.35),
  );
  const rocks = await createRocks({ spots: rockSpots, heightAt, base: ASSETS });
  add('rocks', rocks.group);

  // camera: low in the grass, looking toward the sun so the meadow is backlit
  const sunFlat = new THREE.Vector3(sunDir.x, 0, sunDir.z).normalize();
  const views: Record<string, () => void> = {
    back: () => {
      const at = sunFlat.clone().multiplyScalar(-9);
      camera.position.set(at.x, heightAt(at.x, at.z) + 1.25, at.z);
      const look = sunFlat.clone().multiplyScalar(30);
      controls.target.set(look.x, heightAt(look.x, look.z) + 2.0, look.z);
    },
    side: () => {
      const s = new THREE.Vector3(-sunFlat.z, 0, sunFlat.x);
      const at = s.clone().multiplyScalar(-14);
      camera.position.set(at.x, heightAt(at.x, at.z) + 1.6, at.z);
      controls.target.set(s.x * 20, heightAt(s.x * 20, s.z * 20) + 1, s.z * 20);
    },
    // at the forest edge, looking out across the clearing toward the sun
    forest: () => {
      // in the woods, sun from the side so its shafts slant across the view
      const across = new THREE.Vector3(-sunFlat.z, 0, sunFlat.x);
      const at = across.clone().multiplyScalar(-58);
      camera.position.set(at.x, heightAt(at.x, at.z) + 1.7, at.z);
      const look = at.clone().add(sunFlat.clone().multiplyScalar(-6)).add(across.clone().multiplyScalar(22));
      controls.target.set(look.x, heightAt(look.x, look.z) + 1.6, look.z);
    },
    // close-ups from the hero camera's spot, looking toward the sun: 0.5 m and 2 m to the subject
    c05: () => {
      const at = sunFlat.clone().multiplyScalar(-9);
      camera.position.set(at.x, heightAt(at.x, at.z) + 0.45, at.z);
      const look = at.clone().addScaledVector(sunFlat, 0.5);
      controls.target.set(look.x, heightAt(look.x, look.z) + 0.3, look.z);
    },
    c2: () => {
      const at = sunFlat.clone().multiplyScalar(-9);
      camera.position.set(at.x, heightAt(at.x, at.z) + 0.8, at.z);
      const look = at.clone().addScaledVector(sunFlat, 2);
      controls.target.set(look.x, heightAt(look.x, look.z) + 0.45, look.z);
    },
    // knee height in the grass, like the Grassworks video
    low: () => {
      const s = new THREE.Vector3(-sunFlat.z, 0, sunFlat.x);
      camera.position.set(0, heightAt(0, 0) + 0.75, 0);
      const look = s.clone().multiplyScalar(12);
      controls.target.set(look.x, heightAt(look.x, look.z) + 0.2, look.z);
    },
    // at the edge of a field (or the grove), looking across it toward the sun so the petals glow
    ...Object.fromEntries(
      [...FIELDS.map((f) => [f.kind, f] as const), ['cherry', { x: GROVE.x, z: GROVE.z, r: GROVE.r }] as const].map(([name, f]) => [
        name,
        () => {
          const at = new THREE.Vector3(f.x, 0, f.z).addScaledVector(sunFlat, q.has('close') ? -Number(q.get('close') || 2.2) : -(f.r - 6));
          camera.position.set(at.x, heightAt(at.x, at.z) + (name === 'cherry' ? 1.7 : 1.3), at.z);
          const look = new THREE.Vector3(f.x, 0, f.z).addScaledVector(sunFlat, q.has('close') ? 0 : 6);
          controls.target.set(look.x, heightAt(look.x, look.z) + (name === 'cherry' ? 3 : 0.5), look.z);
        },
      ]),
    ),
    high: () => {
      camera.position.set(-sunFlat.x * 30, heightAt(-sunFlat.x * 30, -sunFlat.z * 30) + 9, -sunFlat.z * 30);
      controls.target.set(0, 1, 0);
    },
  };
  (views[q.get('view') ?? 'back'] ?? views.back)();
  controls.update();

  // every texture at the GPU's maximum anisotropy, so ground and bark stay crisp at grazing angles
  const maxAniso = renderer.getMaxAnisotropy();
  scene.traverse((o) => {
    const mats = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mats) ? mats : mats ? [mats] : []) {
      for (const v of Object.values(m)) {
        if (v instanceof THREE.Texture && v.anisotropy !== maxAniso) {
          v.anisotropy = maxAniso;
          v.needsUpdate = true;
        }
      }
    }
  });

  // ---------------------------------------------------------------- post: AO, bloom, depth of field, grade, grain
  const post = new THREE.RenderPipeline(renderer);
  let final;
  if (q.get('post') === '0') {
    final = pass(scene, camera, { samples: MSAA });
  } else {
    const scenePass = pass(scene, camera, { samples: MSAA });
    scenePass.setMRT(mrt({ output, normal: packNormalToRGB(normalView) }));
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const nrm = scenePass.getTextureNode('normal');
    const aoPass = ao(depth, sample((u) => unpackRGBToNormal(nrm.sample(u))), camera);
    aoPass.resolutionScale = 1;
    const lit = vec4(color.rgb.mul(aoPass.getTextureNode().sample(screenUV).r.mul(0.85).add(0.15)), color.a);
    // golden hour: a wider, stronger glow round the sun and the backlit petals and blades
    const withBloom = lit.add(GOLD ? bloom(lit, Number(q.get('bloom') ?? 0.2), 0.6, 0.72) : bloom(lit, 0.08, 0.4, 0.9));
    // shallow depth of field on the foreground only: what is much nearer than the subject softens,
    // the subject and everything behind it stay sharp
    const focusDist = Number(q.get('focus') ?? camera.position.distanceTo(controls.target));
    const viewDist = scenePass.getViewZNode().negate();
    const blurred = dof(withBloom, scenePass.getViewZNode(), focusDist, Number(q.get('dofRange') ?? focusDist * 0.6), 0.7);
    const focused = q.get('dof') === '0' ? withBloom : mix(withBloom, blurred as unknown as typeof withBloom, smoothstep(focusDist * 0.45, focusDist * 0.15, viewDist));
    // grade after tone mapping: a little warmth in the highlights, cooler shadows, gentle vignette
    const mapped = renderOutput(focused);
    final = realismGrade(mapped, FOREST ? 'forest' : GOLD ? 'golden' : 'day');
    post.outputColorTransform = false;
  }
  post.outputNode = final;

  let frames = 0;
  let last = performance.now();
  let prevFrame = last;
  let frameMs = 0;
  let frameCount = 0;
  const deltas: number[] = [];
  const median = () => [...deltas].sort((a, b) => a - b)[deltas.length >> 1] ?? 0;
  let calls = 0;
  let tris = 0;
  (window as unknown as { __stats: () => object }).__stats = () => ({
    canvas: `${renderer.domElement.width}x${renderer.domElement.height}`,
    css: `${innerWidth}x${innerHeight}`,
    devicePixelRatio,
    renderScale: RENDER_SCALE,
    msaa: MSAA,
    maxAnisotropy: maxAniso,
    frameMs: +median().toFixed(2),
    frames: frameCount,
    drawCalls: calls,
    triangles: tris,
    treeVerts: forest.verts + grove.verts,
  });
  renderer.setAnimationLoop(() => {
    const t0 = performance.now();
    deltas.push(t0 - prevFrame);
    if (deltas.length > 120) deltas.shift();
    frameMs = median();
    frameCount++;
    prevFrame = t0;
    controls.update();
    push.value.copy(controls.target);
    forest.update(camera.position);
    grove.update(camera.position);
    rocks.update(camera.position);
    for (const f of fields) f.update(camera.position);
    sun.target.position.copy(controls.target);
    // the canopy hangs 7 m up along the sun ray, so its pools of light land where you look
    dapple?.position.copy(controls.target).addScaledVector(sunDir, 7 / Math.max(sunDir.y, 0.05));
    sun.position.copy(controls.target).addScaledVector(sunDir, 150);
    post.render();
    calls = renderer.info.render.drawCalls;
    tris = renderer.info.render.triangles;
    frames++;
    const now = performance.now();
    if (now - last > 1000) {
      hud.textContent = `${frames} fps  ${frameMs.toFixed(1)} ms  ${(renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'}  ${renderer.domElement.width}x${renderer.domElement.height}  ${calls} draws  ${(tris / 1e6).toFixed(2)}M tris  trees ${((forest.verts + grove.verts) / 1e6).toFixed(1)}M verts`;
      frames = 0;
      last = now;
    }
  });
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(innerWidth, innerHeight);
    if (csm?.camera) csm.updateFrustums();
  });
  forest.update(camera.position);
  grove.update(camera.position);
  rocks.update(camera.position);
  for (const f of fields) f.update(camera.position);
  console.warn(`forest: ${spots.length} trees, ${(forest.fullVerts / 1e6).toFixed(1)}M verts at full detail, ${(forest.verts / 1e6).toFixed(1)}M with LOD`);
  (window as unknown as { __ready: boolean }).__ready = true;
}

void main();
