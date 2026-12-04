import * as THREE from 'three/webgpu';
import {
  unpackRGBToNormal, packNormalToRGB, dot, float, mix, mrt, mx_noise_float, normalView, output, pass, positionGeometry, positionLocal, positionWorld, cameraPosition, renderOutput, sample, sin, smoothstep, texture, time, uniform, uv, vec2, vec3, vec4, length, screenUV,
} from 'three/tsl';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { dof } from 'three/examples/jsm/tsl/display/DepthOfFieldNode.js';
import { film } from 'three/examples/jsm/tsl/display/FilmNode.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSMShadowNode } from 'three/examples/jsm/csm/CSMShadowNode.js';
import { fbm, rng } from '../world/noise';
import { createMeadow } from './meadow';
import { createForest } from './forest';
import { createFlowerField, FIELDS } from './flowers';
import { createCherryGrove, GROVE } from './cherry';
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

const tex = (url: string, srgb = false, rep = 1) => {
  const t = new THREE.TextureLoader().load(url);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rep, rep);
  t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
};

function buildGround() {
  const size = 700;
  const geo = new THREE.PlaneGeometry(size, size, 350, 350).rotateX(-Math.PI / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, heightAt(p.getX(i), p.getZ(i)));
  geo.computeVertexNormals();
  const near = { d: tex(`${ASSETS}/forrest_ground_01/diff.jpg`, true), n: tex(`${ASSETS}/forrest_ground_01/nor.jpg`), a: tex(`${ASSETS}/forrest_ground_01/arm.jpg`) };
  const far = { d: tex(`${ASSETS}/aerial_grass_rock/diff.jpg`, true), n: tex(`${ASSETS}/aerial_grass_rock/nor.jpg`) };
  const mat = new THREE.MeshStandardNodeMaterial();
  const wp = positionWorld.xz;
  const uvNear = wp.mul(0.33);
  const uvFar = wp.mul(0.045);
  // near: forest floor under the grass; far: a meadow seen from above, so the land reads as grass where the clumps end
  const k = smoothstep(60.0, 90.0, length(wp.sub(cameraPosition.xz)));
  const macro = mx_noise_float(vec3(wp.mul(0.03), 0.0)).mul(0.5).add(0.5);
  // under the grass the soil is dark: shaded, damp, littered with dead blades
  const dNear = texture(near.d, uvNear).rgb.mul(vec3(0.32, 0.34, 0.2));
  // two scales of the aerial scan, pulled toward one meadow colour, so no tile repeats across the hills
  const dFar = mix(texture(far.d, uvFar).rgb.add(texture(far.d, wp.mul(0.0113).add(0.37)).rgb).mul(0.5), vec3(0.2, 0.2, 0.09), 0.45).mul(vec3(0.85, 0.95, 0.75));
  let ground = mix(dNear, dFar, k).mul(mix(0.78, 1.1, macro));
  // the flower fields read as a wash of their colour from afar; fallen petals carpet the cherry grove
  for (const f of FIELDS) {
    const m = smoothstep(f.r + 2, f.r - 8, length(wp.sub(vec2(f.x, f.z)))).mul(k.mul(0.55));
    ground = mix(ground, vec3(...f.ground), m);
  }
  const petals = smoothstep(GROVE.r, GROVE.r - 10, length(wp.sub(vec2(GROVE.x, GROVE.z)))).mul(smoothstep(-0.2, 0.5, mx_noise_float(vec3(wp.mul(0.4), 6.0))));
  ground = mix(ground, vec3(0.5, 0.32, 0.34), petals.mul(0.35));
  mat.colorNode = ground;
  void near.n;
  mat.roughnessNode = mix(texture(near.a, uvNear).g, float(0.95), k);
  mat.metalness = 0;
  const m = new THREE.Mesh(geo, mat);
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- sky and sun
async function loadSky() {
  const loader = new HDRLoader().setDataType(THREE.FloatType);
  const hdr = await loader.loadAsync(`${ASSETS}/${q.get('hdri') ?? (DAY ? 'kloofendal_48d_partly_cloudy_puresky' : FOREST ? 'grasslands_sunset' : 'belfast_sunset_puresky')}.hdr`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  // the sun is the brightest texel: aim the light from there, so shadows agree with the sky
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  let best = 0;
  let bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722;
    if (l > best) (best = l), (bi = i);
  }
  const u = ((bi % width) + 0.5) / width;
  const v = 1 - (Math.floor(bi / width) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2;
  const theta = (v - 0.5) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(theta) * Math.cos(phi), Math.sin(theta), Math.cos(theta) * Math.sin(phi)).normalize();
  // the light comes from the sun in the photo; only lifted a little if it sits right on the horizon,
  // so long shadows still land on the ground (the forest mood keeps its high sun for shafts)
  dir.y = Math.max(dir.y, FOREST ? 0.55 : 0.07);
  dir.normalize();
  // the sun's colour, from the texels round the brightest one, normalised to its brightest channel
  const sum = [0, 0, 0];
  const cx = bi % width;
  const cy = Math.floor(bi / width);
  for (let y = -6; y <= 6; y++)
    for (let x = -6; x <= 6; x++) {
      const j = (Math.min(height - 1, Math.max(0, cy + y)) * width + ((cx + x + width) % width)) * 4;
      for (let c = 0; c < 3; c++) sum[c] += data[j + c];
    }
  const top = Math.max(...sum);
  const sunColor = new THREE.Color(sum[0] / top, sum[1] / top, sum[2] / top);
  return { hdr, sunDir: dir, sunColor };
}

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
  m.alphaToCoverage = true;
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
  const g = await new GLTFLoader().loadAsync(`${ASSETS}/${id}/${id}.gltf`);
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
  const { hdr, sunDir, sunColor } = await loadSky();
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
  const spots: { x: number; z: number }[] = [];
  const fr = rng(808);
  const CLEAR = 24;
  for (let tries = 0; spots.length < Number(q.get('trees') ?? 320) && tries < 90000; tries++) {
    const a = fr() * Math.PI * 2;
    const d = 10 + Math.sqrt(fr()) * 170;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const want = d < CLEAR ? 0.02 : THREE.MathUtils.smoothstep(d, CLEAR, CLEAR + 40) * (0.45 + 0.55 * THREE.MathUtils.smoothstep(fbm(x * 0.02 + 9, z * 0.02, 3), -0.4, 0.3));
    if (fr() > want) continue;
    if (spots.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 4.8 * 4.8)) continue;
    // glades for the flower fields and the cherry grove
    if (FIELDS.some((f) => (f.x - x) ** 2 + (f.z - z) ** 2 < (f.r + 5) ** 2)) continue;
    if ((GROVE.x - x) ** 2 + (GROVE.z - z) ** 2 < (GROVE.r + 4) ** 2) continue;
    if ((heroTree.x - x) ** 2 + (heroTree.z - z) ** 2 < 10 * 10) continue;
    spots.push({ x, z });
  }
  const forest = createForest({ heightAt, spots, windDir, sunDir: sunDirU, sunColor: sunColU, renderer: q.get('impostors') === '0' ? undefined : renderer });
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
  const rocks = await parts('rock_moss_set_01');
  const rr = rng(9);
  for (let i = 0; i < 9; i++) {
    const p = rocks[i % rocks.length];
    const mat = p.mat.clone();
    const m = new THREE.Mesh(p.geo, mat);
    const a = rr() * Math.PI * 2;
    const d = 8 + rr() * 34;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    m.position.set(x, heightAt(x, z) - 0.25, z);
    m.rotation.y = rr() * Math.PI * 2;
    m.scale.setScalar(0.5 + rr() * 0.9);
    m.castShadow = m.receiveShadow = true;
    scene.add(m);
  }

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
    const lum = dot(mapped.rgb, vec3(0.2126, 0.7152, 0.0722));
    // split tone: cool teal shadows, warm gold highlights (much stronger in the forest mood)
    const split = FOREST
      ? mix(mapped.rgb.mul(vec3(0.8, 0.98, 1.02)), mapped.rgb.mul(vec3(1.14, 1.0, 0.76)), smoothstep(0.08, 0.6, lum))
      : GOLD
        ? mix(mapped.rgb.mul(vec3(0.88, 0.97, 1.1)).add(vec3(0.004, 0.007, 0.012)), mapped.rgb.mul(vec3(1.1, 1.0, 0.84)), smoothstep(0.08, 0.7, lum))
        : mix(mapped.rgb.mul(vec3(0.96, 1.0, 1.05)), mapped.rgb.mul(vec3(1.05, 1.0, 0.92)), smoothstep(0.2, 0.8, lum));
    // a touch more saturation, as Grassworks and neon-zenith grade (golden hour keeps a tighter palette)
    const graded = mix(vec3(dot(split, vec3(0.2126, 0.7152, 0.0722))), split, GOLD ? 1.02 : 1.12);
    const vig = smoothstep(1.15, 0.35, length(screenUV.sub(0.5).mul(vec2(1.0, 0.8))));
    final = film(vec4(graded.mul(mix(GOLD ? 0.7 : 0.8, 1.0, vig)), 1.0), float(GOLD ? 0.045 : 0.06));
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
  for (const f of fields) f.update(camera.position);
  console.warn(`forest: ${spots.length} trees, ${(forest.fullVerts / 1e6).toFixed(1)}M verts at full detail, ${(forest.verts / 1e6).toFixed(1)}M with LOD`);
  (window as unknown as { __ready: boolean }).__ready = true;
}

void main();
