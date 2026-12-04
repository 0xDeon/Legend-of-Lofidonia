import * as THREE from 'three/webgpu';
import {
  atan, attribute, cameraPosition, cameraViewMatrix, clamp, cos, cross, dot, faceDirection, float, floor, fract, ivec2, length, max, min, mix, normalize, positionGeometry, positionView, pow, select, sin, smoothstep, step, texture, textureLoad, uniform, uniformArray, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { rng } from './noise';
import { wind } from './wind';
import { onQualityChange, quality } from '../engine/quality';
import { blossomAt, blossomTint, gNoise, plotMask, type F, type V2, type V3, type V4 } from './nodes';

/** Slots for spots where grass lies flat (small animals). */
export const CLEARINGS = 32;
// sized from the quality settings when the grass is built (reference: 420k blades over an 80 m patch)
let BLADES = 420_000;
let FLOWERS = 26_000;
let PATCH = 80; // metres of grass carried around the player
let FLOWER_PATCH = 56;
/** Flower head size, relative (quality setting, applies at once). */
export const flowerScale = uniform(1);
onQualityChange((q) => (flowerScale.value = q.flowerSize));
const TEX = 1024; // bake resolution for height and grass maps

/**
 * Infinite meadow (after Bruno Simon's devlog 2): one merged geometry of blades whose centres live in
 * a patch that travels with the player and wraps around, so the same blades are reused forever.
 * Height, density and dryness come from textures baked once from the terrain. Blades are rounded
 * (normals curve across the width), dark at the root, lit through when backlit, and graded from deep
 * green in lush meadows to straw in dry country. A second field scatters wildflowers in clumps.
 */
export function createGrass(
  worldHalf: number,
  heightAt: (x: number, z: number) => number,
  grassAt: (x: number, z: number) => { density: number; dry: number },
  terrainLight: THREE.Texture,
  /** Small animals: x, z, radius (r <= 0 unused). Grass lies flat around them so they can be seen. */
  clearings: THREE.Vector3[] = [],
  /** Wider curved blades, rolling gusts, tall fields, grass pushed aside underfoot. */
  meadow = false,
  /** Draw this module's own blades (off when the realism meadow carpets the world instead). */
  withBlades = true,
) {
  const qs = quality();
  PATCH = Math.round(qs.grassRange);
  BLADES = Math.round(420_000 * qs.grassDensity * (PATCH / 80) ** 2);
  FLOWER_PATCH = Math.round(qs.flowerRange * (56 / 44));
  FLOWERS = Math.round(26_000 * qs.flowerDensity * (FLOWER_PATCH / 56) ** 2);
  flowerScale.value = qs.flowerSize;
  // bake maps
  const hData = new Float32Array(TEX * TEX);
  const gData = new Uint8Array(TEX * TEX * 4);
  for (let j = 0; j < TEX; j++)
    for (let i = 0; i < TEX; i++) {
      const x = -worldHalf + ((i + 0.5) / TEX) * worldHalf * 2;
      const z = -worldHalf + ((j + 0.5) / TEX) * worldHalf * 2;
      const k = j * TEX + i;
      hData[k] = heightAt(x, z);
      const g = grassAt(x, z);
      gData.set([Math.min(1, g.dry) * 255, 0, 0, Math.min(1, g.density) * 255], k * 4);
    }
  const hTex = new THREE.DataTexture(hData, TEX, TEX, THREE.RedFormat, THREE.FloatType);
  hTex.magFilter = hTex.minFilter = THREE.NearestFilter;
  hTex.needsUpdate = true;
  const gTex = new THREE.DataTexture(gData, TEX, TEX, THREE.RGBAFormat);
  gTex.magFilter = gTex.minFilter = THREE.LinearFilter;
  gTex.needsUpdate = true;

  const uv = (p: V2): V2 => p.add(worldHalf).div(worldHalf * 2);
  const clear = uniformArray(Array.from({ length: CLEARINGS }, (_, i) => clearings[i] ?? new THREE.Vector3(0, 0, -1)), 'vec3');
  const shared = {
    center: uniform(new THREE.Vector2()),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)),
    sunLight: uniform(new THREE.Color(1, 1, 1)),
    windy: uniform(0.3),
    clear,
    /** Ground height, bilinear over the baked height map. */
    heightAt(p: V2): F {
      const t = uv(p).mul(TEX).sub(0.5);
      const f = fract(t);
      const i = floor(t);
      const at = (dx: number, dy: number): F => textureLoad(hTex, ivec2(clamp(i.add(vec2(dx, dy)), 0, TEX - 1))).x as F;
      return mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y);
    },
    /** (dry, -, -, density) */
    grassAt: (p: V2): V4 => texture(gTex, uv(p)),
    /** Baked terrain light: (cast shadow, sky occlusion). */
    landLight: (p: V2): V2 => texture(terrainLight, uv(p)).rg,
    /** 0 at the heart of a clearing, 1 outside every clearing. */
    cleared(p: V2): F {
      let k: F = float(1);
      for (let i = 0; i < CLEARINGS; i++) {
        const c = clear.element(i) as unknown as V3;
        k = min(k, select(c.z.greaterThan(0), smoothstep(c.z.mul(0.45), c.z, length(p.sub(c.xy))), float(1)));
      }
      return k;
    },
  };

  const flowers = buildFlowers(shared);
  const group = new THREE.Group();
  group.add(flowers);
  if (withBlades) group.add(meadow ? buildMeadowBlades(shared) : buildBlades(shared));

  return {
    mesh: group,
    /** Baked over the whole world: dryness in R, grass cover in A. */
    grassTex: gTex,
    uniforms: shared,
    /** `windy`: 0 calm to 1+ gale. */
    update(focus: THREE.Vector3, windy = 0.3) {
      shared.center.value.set(focus.x, focus.z);
      shared.windy.value = windy;
    },
    setSun(dir: THREE.Vector3, light: THREE.Color) {
      shared.sunDir.value.copy(dir);
      shared.sunLight.value.copy(light);
    },
  };
}

export type Shared = ReturnType<typeof createGrass>['uniforms'];

/** Where a blade (or flower) stands: its seed wraps inside a patch that follows the player. */
export function wrapped(seed: V2, patch: number, center: V2): V2 {
  const x = seed.mul(patch).sub(center).add(patch * 0.5);
  return x.sub(floor(x.div(patch)).mul(patch)).add(center).sub(patch * 0.5);
}

/** Camera-facing frame round a root, with a per-blade twist: (side, face) on the ground plane. */
function facing(root: V3, twist: F) {
  const toCam = cameraPosition.sub(root);
  const ang = atan(toCam.x, toCam.z).add(twist);
  return { side: vec3(cos(ang), 0, sin(ang).negate()), face: vec3(sin(ang), 0, cos(ang)) };
}

function windBend(root: V2, seed: F): V2 {
  const gust = sin(dot(root, wind.dir).mul(0.11).sub(wind.time.mul(1.7))).mul(0.5).add(0.5);
  const flutter = sin(root.x.mul(0.9).add(wind.time.mul(3.3)).add(seed.mul(6))).mul(0.5).add(0.5);
  return wind.dir.mul(gust.mul(0.28).add(flutter.mul(0.12))).mul(wind.strength);
}

/**
 * Lambert shading for the grass and flowers: `color` (fragment side) as the diffuse colour, a world
 * normal from the vertex stage, and backlit blades and petals glowing where the sun shines through
 * them (`lit`: how much light reaches this vertex), with a glint off their faces.
 */
export function skin(mat: THREE.MeshLambertNodeMaterial, sh: Shared, color: V3, lit: F, normalW: V3) {
  const n = normalize(cameraViewMatrix.mul(vec4(varying(normalW), 0)).xyz).mul(faceDirection);
  const litV = varying(lit);
  const toEye = normalize(positionView);
  const sunV = normalize(cameraViewMatrix.mul(vec4(sh.sunDir, 0)).xyz);
  const through = pow(max(dot(toEye, sunV), 0), 4);
  const glint = pow(max(dot(n, normalize(sunV.sub(toEye))), 0), 24);
  const sun = sh.sunLight as unknown as V3;
  mat.colorNode = color;
  mat.normalNode = n;
  mat.emissiveNode = color.mul(through.mul(litV).mul(1.1).add(0.05)).mul(sun).add(vec3(0.9, 0.95, 0.8).mul(glint.mul(litV).mul(0.18)).mul(sun));
}

function bladeMesh(geo: THREE.BufferGeometry, mat: THREE.Material) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = true;
  return mesh;
}

function buildBlades(sh: Shared) {
  // one blade = 7 vertices, 5 triangles, gently tapered; every vertex carries its blade's random seed
  const VERTS: [number, number][] = [[-1, 0], [1, 0], [-0.78, 0.4], [0.78, 0.4], [-0.42, 0.74], [0.42, 0.74], [0, 1]];
  const pos = new Float32Array(BLADES * 7 * 3);
  const seed = new Float32Array(BLADES * 7 * 4);
  const idx = new Uint32Array(BLADES * 15);
  const r = rng(4242);
  for (let b = 0; b < BLADES; b++) {
    const s = [r(), r(), r(), r()];
    for (let v = 0; v < 7; v++) {
      const o = b * 7 + v;
      pos.set([VERTS[v][0], VERTS[v][1], 0], o * 3);
      seed.set(s, o * 4);
    }
    const o = b * 7;
    idx.set([o, o + 1, o + 2, o + 1, o + 3, o + 2, o + 2, o + 3, o + 4, o + 3, o + 5, o + 4, o + 4, o + 5, o + 6], b * 15);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const S = attribute<'vec4'>('seed', 'vec4');
  const x = positionGeometry.x;
  const tip = positionGeometry.y;
  const centre = wrapped(S.xy, PATCH, sh.center);
  const g = sh.grassAt(centre);
  const dry = g.r;
  const dist = length(centre.sub(sh.center));
  const keep = g.a.mul(mix(1.0, 0.3, smoothstep(12.0, PATCH * 0.5, dist))).mul(smoothstep(PATCH * 0.5, PATCH * 0.42, dist));
  const alive = step(S.z, keep);
  const clump = gNoise(centre.mul(0.45));
  const h = S.w.mul(S.w).mul(0.62).add(0.22)
    .mul(mix(0.7, 1.2, g.a)).mul(mix(0.75, 1.25, clump)).mul(mix(1.0, 1.15, dry)).mul(alive).mul(mix(0.12, 1.0, sh.cleared(centre)));
  const w = S.z.mul(0.008).add(0.011).mul(mix(1.0, 0.8, dry)).mul(smoothstep(6.0, PATCH * 0.5, dist).mul(3.2).add(1)).mul(alive);
  const root = vec3(centre.x, sh.heightAt(centre).sub(0.04), centre.y);
  const { side, face } = facing(root, S.x.sub(0.5).mul(0.9));
  const bend = windBend(root.xz, S.y).add(vec2(S.y.sub(0.5), S.x.sub(0.5)).mul(mix(0.35, 0.55, dry)));
  const k = tip.mul(tip).mul(h);

  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = root.add(side.mul(x.mul(w))).add(vec3(bend.x.mul(k), tip.mul(h).sub(dot(bend, bend).mul(k).mul(0.3)), bend.y.mul(k)));

  // palette: deep green meadow to golden straw, with stragglers of each in the other
  const pick = fract(S.w.mul(17.3).add(S.x.mul(5.1)));
  const d = clamp(dry.add(select(pick.lessThan(0.12), 0.55, 0.0)).sub(select(pick.greaterThan(0.8), dry.mul(0.45), float(0))), 0, 1);
  // hue drifts from yellow-green to blue-green across a field, per clump and per blade
  const hue = gNoise(centre.mul(0.07).add(11)).mul(0.6).add(gNoise(centre.mul(0.6)).mul(0.25)).add(S.y.mul(0.15));
  const lushTip = mix(vec3(0.3, 0.42, 0.1), vec3(0.14, 0.33, 0.12), hue);
  const dryTip = mix(vec3(0.74, 0.62, 0.36), vec3(0.55, 0.5, 0.3), S.y);
  let tipCol: V3 = mix(lushTip, dryTip, d).mul(mix(0.72, 1.12, gNoise(centre.mul(0.13).add(3))));
  // a few dead blades in every meadow
  tipCol = mix(tipCol, vec3(0.52, 0.45, 0.3), step(0.93, fract(S.z.mul(31.7))).mul(0.8));
  const rootCol = mix(vec3(0.06, 0.08, 0.035), vec3(0.2, 0.16, 0.09), d);
  // shade with the land: blades in a ridge's shadow or a deep hollow go dark and stop glowing
  const tl = sh.landLight(centre);
  const col = mix(rootCol, tipCol, smoothstep(0.0, 0.7, tip)).mul(mix(0.42, 1.0, tl.x).mul(mix(0.6, 1.0, tl.y)));
  const nrm = normalize(vec3(0, 0.75, 0).add(face.mul(0.55)).add(side.mul(x.mul(0.45))));
  skin(mat, sh, varying(col), tip.mul(tip).mul(tl.x), nrm);
  return bladeMesh(geo, mat);
}

function buildMeadowBlades(sh: Shared) {
  // one blade = 9 vertices in four rows, so it can curve
  const VERTS: [number, number][] = [[-1, 0], [1, 0], [-0.92, 0.3], [0.92, 0.3], [-0.72, 0.58], [0.72, 0.58], [-0.4, 0.82], [0.4, 0.82], [0, 1]];
  const N = VERTS.length;
  const pos = new Float32Array(BLADES * N * 3);
  const seed = new Float32Array(BLADES * N * 4);
  const idx = new Uint32Array(BLADES * 21);
  const r = rng(4242);
  for (let b = 0; b < BLADES; b++) {
    const s = [r(), r(), r(), r()];
    for (let v = 0; v < N; v++) {
      const o = b * N + v;
      pos.set([VERTS[v][0], VERTS[v][1], 0], o * 3);
      seed.set(s, o * 4);
    }
    const o = b * N;
    const t: number[] = [];
    for (let l = 0; l < 3; l++) {
      const a = o + l * 2;
      t.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    t.push(o + 6, o + 7, o + 8);
    idx.set(t, b * 21);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));

  const S = attribute<'vec4'>('seed', 'vec4');
  const x = positionGeometry.x;
  const tip = positionGeometry.y;
  const centre = wrapped(S.xy, PATCH, sh.center);
  const g = sh.grassAt(centre);
  const dry = g.r;
  const dist = length(centre.sub(sh.center));
  const cover = min(g.a.mul(1.35), 1.0);
  const keep = cover.mul(mix(1.0, 0.35, smoothstep(14.0, PATCH * 0.5, dist))).mul(smoothstep(PATCH * 0.5, PATCH * 0.42, dist));
  const alive = step(S.z, keep);
  const clump = gNoise(centre.mul(0.45));
  // tall fields: waist-high swathes in lush country
  const tall0 = smoothstep(0.58, 0.78, gNoise(centre.mul(0.03).add(31)).mul(0.8).add(gNoise(centre.mul(0.2)).mul(0.2)))
    .mul(smoothstep(0.35, 0.7, g.a)).mul(dry.mul(-0.4).add(1));
  // in the flower fields the grass stays short, so the flowers stand above it
  const bloom = blossomAt(centre, vec3(0));
  const plot = plotMask(centre);
  const tall = tall0.mul(bloom.w.oneMinus()).mul(plot.oneMinus());
  const h = S.w.mul(S.w).mul(0.55).add(0.26)
    .mul(mix(0.75, 1.2, g.a)).mul(mix(0.8, 1.2, clump)).mul(mix(float(1), S.y.add(2.6), tall)).mul(mix(1.0, 0.5, bloom.w)).mul(mix(1.0, 0.6, plot))
    .mul(alive).mul(mix(0.12, 1.0, sh.cleared(centre)));
  const w = S.z.mul(0.022).add(0.026).mul(mix(1.0, 0.75, dry)).mul(mix(1.0, 0.8, tall)).mul(smoothstep(8.0, PATCH * 0.5, dist).mul(2.2).add(1)).mul(alive);
  const root = vec3(centre.x, sh.heightAt(centre).sub(0.04), centre.y);
  const { side, face } = facing(root, S.x.sub(0.5).mul(1.4));
  // gusts: broad waves of wind roll across the field, a finer ripple on top, and each blade flutters
  const drift = wind.dir.mul(wind.time);
  const wave = gNoise(root.xz.sub(drift.mul(5.0)).mul(0.045)).mul(0.65).add(gNoise(root.xz.sub(drift.mul(8.0)).mul(0.16)).mul(0.35));
  const gust = smoothstep(0.32, 0.86, wave);
  const flutter = sin(wind.time.mul(S.w.mul(2.0).add(3.0)).add(S.y.mul(6.28)).add(dot(root.xz, vec2(0.7, 0.4)))).mul(0.5).add(0.5);
  const windK = sh.windy.mul(0.9).add(0.35);
  let bend: V2 = wind.dir.mul(gust.mul(0.55).add(0.1).add(flutter.mul(0.08))).mul(windK).mul(wind.strength);
  bend = bend.add(vec2(S.y.sub(0.5), S.x.sub(0.5)).mul(mix(0.45, 0.65, dry)));
  // pushed aside where the player walks
  const away = root.xz.sub(sh.center);
  const near = smoothstep(0.25, 1.3, length(away)).oneMinus();
  bend = bend.add(normalize(away.add(vec2(1e-4))).mul(near.mul(1.4)));
  const bl = min(length(bend), 1.3);
  bend = normalize(bend.add(vec2(1e-5))).mul(bl);
  // curve: the tip bends most, and the blade keeps its length as it leans
  const k = tip.mul(tip).mul(h);

  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = root.add(side.mul(x.mul(w))).add(vec3(bend.x.mul(k), tip.mul(h).mul(float(1).sub(bl.mul(bl).mul(tip).mul(0.38))), bend.y.mul(k)));

  const pick = fract(S.w.mul(17.3).add(S.x.mul(5.1)));
  const d = clamp(dry.add(select(pick.lessThan(0.1), 0.5, 0.0)).sub(select(pick.greaterThan(0.8), dry.mul(0.45), float(0))), 0, 1);
  const hue = gNoise(centre.mul(0.06).add(11)).mul(0.6).add(gNoise(centre.mul(0.5)).mul(0.25)).add(S.y.mul(0.15));
  const lushTip = mix(vec3(0.42, 0.55, 0.14), vec3(0.2, 0.44, 0.14), hue);
  const dryTip = mix(vec3(0.8, 0.68, 0.38), vec3(0.62, 0.55, 0.32), S.y);
  let tipCol: V3 = mix(lushTip, dryTip, d).mul(mix(0.8, 1.1, gNoise(centre.mul(0.13).add(3))));
  // tall grass goes to seed: pale gold heads
  tipCol = mix(tipCol, vec3(0.78, 0.7, 0.42), tall.mul(smoothstep(0.75, 1.0, tip)).mul(0.7));
  tipCol = mix(tipCol, vec3(0.55, 0.48, 0.32), step(0.95, fract(S.z.mul(31.7))).mul(0.7));
  // past the flower patch, the tips of the grass take the colour of the field they stand in
  tipCol = mix(tipCol, blossomTint(bloom.xyz).mul(1.25), bloom.w.mul(smoothstep(16.0, 24.0, dist)).mul(smoothstep(0.5, 1.0, tip)).mul(0.85));
  const rootCol = mix(vec3(0.1, 0.15, 0.05), vec3(0.24, 0.2, 0.11), d);
  const tl = sh.landLight(centre);
  const col = mix(rootCol, tipCol, smoothstep(0.0, 0.8, tip)).mul(mix(0.45, 1.0, tl.x).mul(mix(0.65, 1.0, tl.y)));
  const sheen = varying(gust.mul(windK).mul(tip).mul(tl.x));
  const nrm = normalize(vec3(0, 0.8, 0).add(face.mul(0.5)).add(side.mul(x.mul(0.5))).sub(vec3(bend.x, 0, bend.y).mul(0.4)));
  // a gust lays blades over and they flash paler, so the wind shows as waves crossing the field
  skin(mat, sh, mix(varying(col), vec3(0.78, 0.82, 0.55), clamp(sheen, 0, 1).mul(0.38)), tip.mul(tip).mul(tl.x), nrm);
  return bladeMesh(geo, mat);
}

/** Wildflower palette: petals then centre. */
const PETALS: [string, string][] = [
  ['#f4f1e8', '#e8b928'], // daisy
  ['#f2cf2a', '#c98b16'], // buttercup
  ['#8e5bd0', '#f0d36a'], // aster
  ['#d8382c', '#2a1a12'], // poppy
  ['#4f7de0', '#f4eac0'], // cornflower
  ['#ec8fbd', '#f6d860'], // clover pink
  ['#f08a2a', '#6a3510'], // marigold
];

function buildFlowers(sh: Shared) {
  // stem: 2 tris camera-facing; head: 6-petal star facing up and a little toward the camera
  const PETAL_N = 6;
  const vertsPer = 4 + 1 + PETAL_N * 2;
  const pos = new Float32Array(FLOWERS * vertsPer * 3);
  const part = new Float32Array(FLOWERS * vertsPer);
  const seed = new Float32Array(FLOWERS * vertsPer * 4);
  const idx: number[] = [];
  const r = rng(9191);
  for (let f = 0; f < FLOWERS; f++) {
    const s = [r(), r(), r(), r()];
    const o = f * vertsPer;
    const local: [number, number, number, number][] = [
      [-1, 0, 0, 0],
      [1, 0, 0, 0],
      [-0.6, 1, 0, 0],
      [0.6, 1, 0, 0],
      [0, 0, 0, 2],
    ];
    for (let k = 0; k < PETAL_N; k++) {
      const a0 = (k / PETAL_N) * Math.PI * 2;
      const a1 = a0 + (Math.PI * 2) / PETAL_N;
      const am = (a0 + a1) / 2;
      local.push([Math.cos(am) * 1, Math.sin(am) * 1, 0, 1]);
      local.push([Math.cos(a1) * 0.35, Math.sin(a1) * 0.35, 0, 1]);
    }
    local.forEach(([x, y, z, p], v) => {
      pos.set([x, y, z], (o + v) * 3);
      part[o + v] = p;
      seed.set(s, (o + v) * 4);
    });
    idx.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
    for (let k = 0; k < PETAL_N; k++) {
      const tipV = o + 5 + k * 2;
      const inner = o + 5 + k * 2 + 1;
      const prevInner = k === 0 ? o + 5 + (PETAL_N - 1) * 2 + 1 : o + 5 + (k - 1) * 2 + 1;
      idx.push(o + 4, prevInner, tipV, o + 4, tipV, inner);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('part', new THREE.BufferAttribute(part, 1));
  geo.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  geo.setIndex(idx);

  const S = attribute<'vec4'>('seed', 'vec4');
  const P = attribute<'float'>('part', 'float');
  const px = positionGeometry.x;
  const py = positionGeometry.y;
  const centre = wrapped(S.xy, FLOWER_PATCH, sh.center);
  const g = sh.grassAt(centre);
  const dry = g.r;
  const dist = length(centre.sub(sh.center));
  // flowers grow in clumps; dry country keeps a sparse scatter of hardy kinds
  const clumps = smoothstep(0.48, 0.72, gNoise(centre.mul(0.09).add(13)).mul(0.7).add(gNoise(centre.mul(0.4)).mul(0.3)));
  const keep = g.a.mul(clumps).mul(mix(1.0, 0.45, dry)).mul(smoothstep(FLOWER_PATCH * 0.5, FLOWER_PATCH * 0.4, dist));
  const alive = step(S.z, keep);
  const kind0 = floor(fract(gNoise(centre.mul(0.05).add(4)).mul(3.0).add(S.w.mul(0.6))).mul(PETALS.length));
  const hardy = dry.greaterThan(0.5).and(kind0.equal(2).or(kind0.equal(4)).or(kind0.equal(5)));
  const kind = select(hardy, select(kind0.equal(5), float(6), float(1)), kind0);
  const stemH = S.w.mul(0.32).add(0.22).mul(alive);
  const headR = S.x.mul(0.03).add(0.035).mul(alive).mul(flowerScale).mul(select(kind.equal(3), float(1.35), float(1)));
  const root = vec3(centre.x, sh.heightAt(centre).sub(0.02), centre.y);
  const { side, face } = facing(root, S.y.sub(0.5).mul(0.6));
  const sway = windBend(root.xz, S.y).mul(0.6);
  const top = root.add(vec3(sway.x.mul(stemH), stemH, sway.y.mul(stemH)));
  const isStem = P.lessThan(0.5);

  // head plane tilted 40 degrees from flat toward the camera
  const up = normalize(vec3(0, 0.77, 0).add(face.mul(0.64)));
  const along = normalize(cross(up, side));
  const stemPos = mix(root, top, py).add(side.mul(px.mul(0.005).mul(alive)));
  const headPos = top.add(side.mul(px).add(along.mul(py)).mul(headR));

  const c = (hex: string) => {
    const k = new THREE.Color(hex);
    return vec3(k.r, k.g, k.b);
  };
  const isCentre = P.greaterThan(1.5);
  let petal: V3 = c(PETALS[0][0]);
  let eye: V3 = c(PETALS[0][1]);
  for (let i = 1; i < PETALS.length; i++) {
    petal = select(kind.equal(i), c(PETALS[i][0]), petal);
    eye = select(kind.equal(i), c(PETALS[i][1]), eye);
  }
  const headCol = select(isCentre, eye, petal).mul(S.z.mul(0.3).add(0.85));
  const stemCol = mix(vec3(0.12, 0.2, 0.06), vec3(0.3, 0.45, 0.14), py);
  const tl = sh.landLight(centre);
  const col = select(isStem, stemCol, headCol).mul(mix(0.42, 1.0, tl.x).mul(mix(0.6, 1.0, tl.y)));

  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  mat.positionNode = select(isStem, stemPos, headPos);
  skin(mat, sh, varying(col), select(isStem, float(0.3), float(1)).mul(tl.x), select(isStem, normalize(face.add(vec3(0, 0.3, 0))), up));
  return bladeMesh(geo, mat);
}

