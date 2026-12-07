import * as THREE from 'three/webgpu';
import { alphaToCoverage } from '../engine/quality';
import { Tree } from '@dgreenheck/ez-tree';
import {
  attribute, cos, cross, dot, float, fwidth, length, log2, max, mix, mx_noise_float, faceDirection, normalViewGeometry, normalWorld, positionGeometry, positionLocal, positionWorld, sin, smoothstep, texture, time, uniform, uv, vec3, vec4,
} from 'three/tsl';
import { rng } from '../world/noise';
import { translucent } from './atmosphere';

const mkV2 = () => uniform(new THREE.Vector2());
const mkV3 = () => uniform(new THREE.Vector3());
const mkC3 = () => uniform(new THREE.Color());

/** One tree model: an EZ-Tree preset and seed, a height range, and optional changes to its options. */
export type TreeModel = {
  preset: string;
  seed: number;
  /** Height range (m); for a model that lies down, its length. */
  height: [number, number];
  tweak?: (o: Tree['options']) => void;
  /** Laid on its side (fallen logs). */
  lie?: boolean;
};

/** The handful of tree models the whole forest is built from (EZ-Tree presets, different seeds). */
const DEFAULT_MODELS: TreeModel[] = [
  { preset: 'Oak Large', seed: 23399, height: [19, 25] },
  { preset: 'Oak Large', seed: 7811, height: [18, 24] },
  { preset: 'Ash Large', seed: 29919, height: [20, 26] },
  { preset: 'Ash Large', seed: 1207, height: [19, 25] },
  { preset: 'Oak Medium', seed: 35729, height: [11, 15] },
  { preset: 'Pine Large', seed: 44166, height: [22, 28] },
];

/** Where a tree stands; optionally which model, its height and its turn. */
export type Spot = { x: number; z: number; model?: number; h?: number; yaw?: number };

/** Distance bands (m) for the three detail levels. */
const DEFAULT_BANDS: [number, number] = [40, 80];

/**
 * Builds one EZ-Tree model and records where each branch level's triangles end in the index
 * buffer. EZ-Tree builds branches breadth-first, so "trunk + first limbs" is a prefix of it.
 */
function buildTree(m: TreeModel, segments?: number[]) {
  const tree = new Tree();
  tree.loadPreset(m.preset);
  tree.options.seed = m.seed;
  m.tweak?.(tree.options);
  if (segments) segments.forEach((v, i) => ((tree.options.branch.segments as unknown as Record<number, number>)[i] = v));
  const t = tree as unknown as { generateBranch: (b: { level: number }) => void; branches: { indices: number[] } };
  const orig = t.generateBranch.bind(tree);
  const levelEnd: number[] = [];
  t.generateBranch = (b) => {
    orig(b);
    levelEnd[b.level] = t.branches.indices.length;
  };
  tree.generate();
  tree.updateMatrixWorld(true);
  return { tree, levelEnd };
}

/**
 * Gives flat leaf cards depth. Each card (EZ-Tree: 4 vertices, base at vertices 1-2, tip at 0-3) is
 * tilted a random amount about its base so the cards point every way instead of layering; normals
 * bend toward "out of the crown", so light wraps round the crown like a volume; and each card stores
 * its base and stem axis so the shader can flip it about its stem in the wind.
 */
function prepLeaves(src: THREE.BufferGeometry, seed: number, tilt: number, round: number) {
  const geo = src.clone();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  geo.computeBoundingBox();
  const centre = geo.boundingBox!.getCenter(new THREE.Vector3());
  const r = rng(seed);
  const cards = pos.count / 4;
  const card = new Float32Array(pos.count * 4);
  const axisA = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const base = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const ax = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const n = new THREE.Vector3();
  const out = new THREE.Vector3();
  for (let c = 0; c < cards; c++) {
    const i = c * 4;
    base.fromBufferAttribute(pos, i + 1).add(v.fromBufferAttribute(pos, i + 2)).multiplyScalar(0.5);
    tip.fromBufferAttribute(pos, i).add(v.fromBufferAttribute(pos, i + 3)).multiplyScalar(0.5);
    const stem = tip.clone().sub(base).normalize();
    // tilt about a random axis across the stem
    ax.set(r() - 0.5, r() - 0.5, r() - 0.5).cross(stem).normalize();
    q.setFromAxisAngle(ax, (r() - 0.5) * 2 * tilt);
    stem.applyQuaternion(q);
    const s = r();
    for (let k = 0; k < 4; k++) {
      v.fromBufferAttribute(pos, i + k).sub(base).applyQuaternion(q).add(base);
      pos.setXYZ(i + k, v.x, v.y, v.z);
      n.fromBufferAttribute(nor, i + k).applyQuaternion(q);
      out.copy(v).sub(centre).normalize();
      if (n.dot(out) < 0) n.negate();
      n.lerp(out, round).normalize();
      nor.setXYZ(i + k, n.x, n.y, n.z);
      card.set([base.x, base.y, base.z, s], (i + k) * 4);
      axisA.set([stem.x, stem.y, stem.z], (i + k) * 3);
    }
  }
  geo.setAttribute('card', new THREE.BufferAttribute(card, 4));
  geo.setAttribute('cardAxis', new THREE.BufferAttribute(axisA, 3));
  return geo;
}

/**
 * Thins a leaf cloud for distance: keeps one leaf in `keep` and grows it about its stem so the
 * crown keeps its coverage. EZ-Tree leaves are double quads (8 vertices each) laid out in order.
 */
function thinLeaves(src: THREE.BufferGeometry, keep: number, grow: number) {
  const pos = src.attributes.position.array as Float32Array;
  const nor = src.attributes.normal.array as Float32Array;
  const uvA = src.attributes.uv.array as Float32Array;
  const out = Math.floor(pos.length / 24 / keep);
  const P = new Float32Array(out * 24);
  const N = new Float32Array(out * 24);
  const U = new Float32Array(out * 16);
  const I: number[] = [];
  for (let o = 0; o < out; o++) {
    const l = o * keep;
    const bx = (pos[l * 24 + 3] + pos[l * 24 + 6]) / 2;
    const by = (pos[l * 24 + 4] + pos[l * 24 + 7]) / 2;
    const bz = (pos[l * 24 + 5] + pos[l * 24 + 8]) / 2;
    for (let v = 0; v < 8; v++) {
      const si = l * 24 + v * 3;
      const di = o * 24 + v * 3;
      P[di] = bx + (pos[si] - bx) * grow;
      P[di + 1] = by + (pos[si + 1] - by) * grow;
      P[di + 2] = bz + (pos[si + 2] - bz) * grow;
      N.set(nor.subarray(si, si + 3), di);
      U.set(uvA.subarray(l * 16 + v * 2, l * 16 + v * 2 + 2), o * 16 + v * 2);
    }
    const b = o * 8;
    I.push(b, b + 1, b + 2, b, b + 2, b + 3, b + 4, b + 5, b + 6, b + 4, b + 6, b + 7);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setIndex(I);
  return g;
}

/**
 * A forest from six EZ-Tree models instanced hundreds of times, as in the forest scene the user
 * pointed at. EZ-Tree builds the geometry and supplies its CC0 bark and leaf textures; the materials
 * are our own node materials, because EZ-Tree's wind is an onBeforeCompile hook that WebGPU ignores.
 * Leaves sway (more at the tips of the crown), are lit through from behind, and everything casts
 * shadows so the canopy throws dappled light on the grass.
 *
 * Three detail levels per model: full up close; coarser bark and a third of the leaves (grown to
 * cover) in the middle distance; trunk, main limbs and an eighth of the leaves far away.
 * `update(cameraPosition)` re-sorts the trees into levels as the camera moves.
 */
export function createForest(opts: {
  heightAt: (x: number, z: number) => number;
  spots: Spot[];
  windDir: ReturnType<typeof mkV2>;
  sunDir: ReturnType<typeof mkV3>;
  sunColor: ReturnType<typeof mkC3>;
  /** Other tree models (default: the mixed oak, ash and pine woods). */
  models?: TreeModel[];
  /** Replaces the leaf texture and its tint range (dark → light), e.g. for blossom. */
  leaves?: { map: THREE.Texture; lo: THREE.Color; hi: THREE.Color };
  /** Per-tree leaf colour (multiplies the leaves), e.g. white-pink to deep pink blossom. */
  tint?: (r: () => number) => THREE.Color;
  /** Bark colour multiplier. */
  barkTint?: THREE.Color;
  /** Largest random tilt of each leaf card about its base (radians). */
  cardTilt?: number;
  /** Moss on the upward faces of the trunk and limbs. */
  moss?: boolean;
  /** 0..1: snow on the faces that look up (leaves and bark). */
  snow?: THREE.Node<'float'>;
  /** Largest lean of a tree off vertical (radians). */
  lean?: number;
  /** Distances (m) where trees switch to the middle level and to impostor cards. */
  bands?: [number, number];
  /** Trees farther than this (m) are not drawn. */
  far?: number;
  /** Bakes far trees into impostor cards (needs the renderer); without it far trees thin their leaves. */
  renderer?: THREE.WebGPURenderer;
  seed?: number;
}) {
  const group = new THREE.Group();
  const r = rng(opts.seed ?? 404);
  const MODELS = opts.models ?? DEFAULT_MODELS;
  const BANDS = opts.bands ?? DEFAULT_BANDS;
  const per: Spot[][] = MODELS.map(() => []);
  for (const s of opts.spots) per[s.model ?? Math.floor(r() * MODELS.length)].push(s);
  type Lod = { meshes: THREE.InstancedMesh[]; verts: number; leaf: THREE.InstancedMesh };
  const models: { mats: THREE.Matrix4[]; pos: THREE.Vector3[]; cols: THREE.Color[]; lods: Lod[]; dead: boolean[]; height: number[]; bark: THREE.Material; leaf: THREE.Material }[] = [];
  let fullVerts = 0;
  MODELS.forEach((m, i) => {
    if (!per[i].length) return;
    const n = per[i].length;
    const { tree } = buildTree(m);
    const box = new THREE.Box3().setFromObject(tree);
    const modelH = box.max.y - box.min.y;
    const bark = tree.branchesMesh.material as THREE.MeshPhongMaterial;
    const leaf = tree.leavesMesh.material as THREE.MeshPhongMaterial;
    const barkMat = barkMaterial(bark, modelH, opts);
    const { m: leafMat, albedo } = leafMaterial(leaf, modelH, opts);
    const fullBark = tree.branchesMesh.geometry as unknown as THREE.BufferGeometry;
    const fullLeaves = tree.leavesMesh.geometry as unknown as THREE.BufferGeometry;
    const mid = buildTree(m, [4, 3, 3, 3]);
    const midBark = mid.tree.branchesMesh.geometry as unknown as THREE.BufferGeometry;
    const lods: Lod[] = [];
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow: boolean) => {
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.count = 0;
      mesh.frustumCulled = false;
      group.add(mesh);
      return mesh;
    };
    const cardTilt = opts.cardTilt ?? 0.5;
    const near: [THREE.BufferGeometry, THREE.BufferGeometry][] = [
      [fullBark, prepLeaves(fullLeaves, 11 + i, cardTilt, 0.65)],
      [midBark, prepLeaves(thinLeaves(fullLeaves, 3, 1.55), 23 + i, cardTilt, 0.75)],
    ];
    for (const [b, l] of near) {
      const lm = add(l, leafMat, true);
      lods.push({ meshes: [add(b, barkMat, true), lm], verts: b.attributes.position.count + l.attributes.position.count, leaf: lm });
    }
    if (opts.renderer) {
      const card = bakeImpostor(opts.renderer, [[fullBark, barkCaptureMaterial(bark, opts)], [fullLeaves, albedo]], box);
      const cm = add(card.geo, card.mat, true);
      lods.push({ meshes: [cm], verts: card.geo.attributes.position.count, leaf: cm });
    } else {
      const farBark = midBark.clone();
      farBark.setIndex(Array.from(midBark.index!.array as ArrayLike<number>).slice(0, mid.levelEnd[1] ?? midBark.index!.count));
      const lm = add(prepLeaves(thinLeaves(fullLeaves, 16, 3.2), 37 + i, cardTilt, 0.8), leafMat, false);
      const bv = Math.round(farBark.attributes.position.count * (farBark.index!.count / midBark.index!.count));
      lods.push({ meshes: [add(farBark, barkMat, false), lm], verts: bv + lm.geometry.attributes.position.count, leaf: lm });
    }
    fullVerts += lods[0].verts * n;
    const mats: THREE.Matrix4[] = [];
    const pos: THREE.Vector3[] = [];
    const cols: THREE.Color[] = [];
    const heights: number[] = [];
    const qq = new THREE.Quaternion();
    const tilt = new THREE.Quaternion();
    for (const s of per[i]) {
      const h = s.h ?? m.height[0] + r() * (m.height[1] - m.height[0]);
      const k = h / modelH;
      qq.setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.yaw ?? r() * Math.PI * 2);
      const la = r() * Math.PI * 2;
      tilt.setFromAxisAngle(new THREE.Vector3(Math.cos(la), 0, Math.sin(la)), (opts.lean ?? 0) * r());
      const p = new THREE.Vector3(s.x, opts.heightAt(s.x, s.z) - 0.15, s.z);
      const rot = tilt.clone().multiply(qq);
      if (m.lie) {
        rot.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
        p.y += (box.max.x - box.min.x) * 0.3 * k;
      }
      const sy = m.lie ? k : k * (0.92 + r() * 0.16);
      mats.push(new THREE.Matrix4().compose(p, rot, new THREE.Vector3(k, sy, k)));
      heights.push(m.lie ? 0 : modelH * sy);
      pos.push(p);
      cols.push(opts.tint ? opts.tint(r) : new THREE.Color(1, 1, 1));
    }
    models.push({ mats, pos, cols, lods, dead: mats.map(() => false), height: heights, bark: barkMat, leaf: leafMat });
  });

  const FAR = opts.far ?? Infinity;
  const forceLod = new URLSearchParams(location.search).get('lod');
  const last = new THREE.Vector3(1e9, 0, 0);
  let verts = 0;
  function update(cam: THREE.Vector3) {
    if (last.distanceToSquared(cam) < 9) return;
    last.copy(cam);
    verts = 0;
    for (const md of models) {
      const counts = [0, 0, 0];
      md.pos.forEach((p, i) => {
        if (md.dead[i]) return;
        const d = Math.hypot(p.x - cam.x, p.z - cam.z);
        if (d > FAR) return;
        const level = forceLod ? +forceLod : d < BANDS[0] ? 0 : d < BANDS[1] ? 1 : 2;
        const lod = md.lods[level];
        for (const mesh of lod.meshes) mesh.setMatrixAt(counts[level], md.mats[i]);
        lod.leaf.setColorAt(counts[level], md.cols[i]);
        counts[level]++;
      });
      md.lods.forEach((lod, level) => {
        verts += lod.verts * counts[level];
        for (const mesh of lod.meshes) {
          mesh.count = counts[level];
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
      });
    }
  }
  return {
    group,
    update,
    fullVerts,
    /** Standing trees whose base is within `r` of x, z. */
    near(x: number, z: number, r: number) {
      const out: { model: number; i: number; x: number; z: number; height: number }[] = [];
      models.forEach((md, model) =>
        md.pos.forEach((p, i) => {
          if (!md.dead[i] && md.height[i] > 0 && (p.x - x) ** 2 + (p.z - z) ** 2 < r * r) out.push({ model, i, x: p.x, z: p.z, height: md.height[i] });
        }),
      );
      return out;
    },
    /**
     * Pull one tree out of the forest (it is felled, burnt or blown away) and hand back what is needed
     * to draw it on its own: its full-detail bark and leaves with their materials, where it stood, and
     * its leaf colour.
     */
    take(model: number, i: number) {
      const md = models[model];
      if (!md || md.dead[i]) return null;
      md.dead[i] = true;
      last.set(1e9, 0, 0);
      const [barkMesh, leafMesh] = md.lods[0].meshes;
      return { bark: barkMesh.geometry, leaves: leafMesh?.geometry ?? null, barkMat: md.bark, leafMat: md.leaf, matrix: md.mats[i].clone(), colour: md.cols[i].clone(), height: md.height[i] };
    },
    /** Put a taken tree back where it stood, whole (the land has mended). */
    give(model: number, i: number) {
      const md = models[model];
      if (!md || !md.dead[i]) return;
      md.dead[i] = false;
      last.set(1e9, 0, 0);
    },
    get verts() {
      return verts;
    },
  };
}

/** Skylight scattered into the crowns (0..~0.3): high by day, near zero at night. */
export const forestFill = uniform(0.25);

type LeafOpts = { windDir: ReturnType<typeof mkV2>; sunColor: ReturnType<typeof mkC3>; snow?: THREE.Node<'float'>; leaves?: { map: THREE.Texture; lo: THREE.Color; hi: THREE.Color } };

/** Leaves (or blossom cards): sway, colour varied across the forest, darker low in the crown and seen from below. */
function leafMaterial(src: THREE.MeshPhongMaterial, modelH: number, o: LeafOpts) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.75 });
  m.alphaTest = src.alphaTest || 0.5;
  const DBG = new URLSearchParams(location.search);
  m.alphaToCoverage = alphaToCoverage() && DBG.get('a2c') !== '0';
  const map = o.leaves?.map ?? src.map!;
  const tex = texture(map, uv());
  // mipmaps average sparse alpha below the cutoff, so far crowns go bare: scale alpha back up per mip level
  const texSize = (map.image as { width?: number } | undefined)?.width ?? 512;
  const lod = log2(max(length(fwidth(uv().mul(uniform(texSize)))), 1)).clamp(0, 7);
  const alpha = tex.a.mul(lod.mul(0.4).add(1));
  const tint = o.leaves ? new THREE.Color(1, 1, 1) : src.color;
  // deeper, less yellow leaves than the library default, varied across the forest
  const vary = mx_noise_float(vec3(positionWorld.xz.mul(0.02), 4.0)).mul(0.5).add(0.5);
  const range = o.leaves ? [o.leaves.lo, o.leaves.hi] : [new THREE.Color(0.62, 0.72, 0.5), new THREE.Color(0.85, 0.9, 0.62)];
  // per-model values are uniforms, not constants, so every model shares one compiled shader
  const col = tex.rgb.mul(uniform(tint.clone())).mul(mix(uniform(range[0].clone()), uniform(range[1].clone()), vary));
  // the bottom of the crown sits in its own shade, and a leaf seen from below is darker
  const h = positionGeometry.y.div(uniform(modelH)).clamp(0, 1);
  const low = mix(0.9, 1.0, smoothstep(0.25, 0.75, h));
  const under = mix(1.0, 0.95, smoothstep(0.1, -0.6, normalWorld.y));
  const lit = col.mul(low).mul(under);
  m.colorNode = vec4(o.snow ? mix(lit, vec3(0.9, 0.93, 0.97), smoothstep(0.15, 0.6, normalWorld.y).mul(o.snow)) : lit, alpha);
  // sway: the crown rocks slowly, each leaf flutters; both grow toward the top of the tree
  const wp = positionLocal;
  const rock = sin(time.mul(0.9).add(wp.x.mul(0.05)).add(wp.z.mul(0.04))).mul(0.18);
  const flutter = mx_noise_float(vec3(wp.xz.mul(0.6), time.mul(1.7))).mul(0.06);
  const amt = rock.add(flutter).mul(h.mul(h));
  // each card flips back and forth about its own stem, faster and wider toward the top of the crown
  const card = attribute<'vec4'>('card', 'vec4');
  const k = attribute<'vec3'>('cardAxis', 'vec3');
  const th = (DBG.get('flip') === '0' ? float(0) : float(1)).mul(sin(time.mul(card.w.mul(2.2).add(1.4)).add(card.w.mul(60.0))).mul(mix(0.25, 0.6, h)));
  const rel = positionGeometry.sub(card.xyz);
  const flipped = rel.mul(cos(th)).add(cross(k, rel).mul(sin(th))).add(k.mul(dot(k, rel)).mul(float(1).sub(cos(th)))).add(card.xyz);
  // the flip is in model space, so it goes in before the instance transform (positionNode runs after it)
  const setupPosition = m.setupPosition.bind(m);
  m.setupPosition = (builder) => {
    positionLocal.assign(flipped);
    return setupPosition(builder);
  };
  m.positionNode = positionLocal.add(vec3(o.windDir.x.mul(amt), flutter.mul(0.5).mul(h), o.windDir.y.mul(amt)));
  // the crown-shaped normals hold on both sides of the card
  // the crown-shaped normals, turned to face the viewer on a card's back face (else a leaf seen from
  // inside the crown is lit as if from behind and goes black)
  if (DBG.get('nn') !== '0') m.normalNode = normalViewGeometry.mul(faceDirection);
  // light coming through the canopy: a floor of transmitted sun- and skylight, so shaded leaves
  // under a crown stay leaf-coloured rather than black
  // plus skylight scattered into the crown (forestFill, set per time of day), so the shaded side of a
  // crown reads as green leaves, not a black mass
  m.emissiveNode = col.mul(low).mul(o.sunColor.mul(0.12).add(vec3(0.78, 0.88, 1.0).mul(forestFill.add(0.3))));
  // sunlight through the leaves
  translucent(m, 0.45, 4, 0.2);
  // unlit copy for baking impostors
  const albedo = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  albedo.alphaTest = m.alphaTest;
  albedo.colorNode = vec4(col.mul(low), tex.a);
  return { m, albedo };
}

/** Bark: the EZ-Tree scan, tinted; optionally moss on the faces that look up, thickest low on the trunk. */
function barkMaterial(src: THREE.MeshPhongMaterial, modelH: number, o: { barkTint?: THREE.Color; moss?: boolean; snow?: THREE.Node<'float'> }) {
  const tint = o.barkTint ? src.color.clone().multiply(o.barkTint) : src.color;
  const roughnessMap = (src as unknown as { roughnessMap: THREE.Texture | null }).roughnessMap;
  const m = new THREE.MeshStandardNodeMaterial({ map: src.map, normalMap: src.normalMap, roughnessMap, color: tint, metalness: 0 });
  if (o.moss) {
    const bark = texture(src.map!, uv()).rgb.mul(vec3(tint.r, tint.g, tint.b));
    const up = smoothstep(0.05, 0.65, normalWorld.y);
    const patch = smoothstep(-0.2, 0.35, mx_noise_float(positionGeometry.mul(1.3)));
    const low = smoothstep(0.75, 0.1, positionGeometry.y.div(uniform(modelH)));
    const moss = mix(vec3(0.05, 0.085, 0.018), vec3(0.12, 0.16, 0.035), mx_noise_float(positionGeometry.mul(6.0)).mul(0.5).add(0.5));
    m.colorNode = mix(bark, moss, up.mul(patch).mul(low.mul(0.7).add(0.3)).clamp(0, 0.9));
  }
  if (o.snow) {
    const base = m.colorNode ?? texture(src.map!, uv()).rgb.mul(vec3(tint.r, tint.g, tint.b));
    m.colorNode = mix(base as ReturnType<typeof vec3>, vec3(0.9, 0.93, 0.97), smoothstep(0.3, 0.8, normalWorld.y).mul(o.snow));
  }
  return m;
}

function barkCaptureMaterial(src: THREE.MeshPhongMaterial, o: { barkTint?: THREE.Color }) {
  return new THREE.MeshBasicNodeMaterial({ map: src.map, color: o.barkTint ? src.color.clone().multiply(o.barkTint) : src.color });
}

/**
 * Impostor for far trees: the tree drawn once from the side into a texture (unlit colour), shown on
 * two crossed cards. They take the scene's light, glow when backlit and cast shadows like the trees.
 */
function bakeImpostor(renderer: THREE.WebGPURenderer, parts: [THREE.BufferGeometry, THREE.Material][], box: THREE.Box3) {
  const S = 512;
  const rt = new THREE.RenderTarget(S, S, { samples: 4 });
  rt.texture.generateMipmaps = true;
  rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const sc = new THREE.Scene();
  for (const [g, mat] of parts) sc.add(new THREE.Mesh(g, mat));
  const half = Math.max(box.max.x - box.min.x, box.max.z - box.min.z, box.max.y - box.min.y) / 2;
  const cy = (box.min.y + box.max.y) / 2;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, half * 6);
  cam.position.set(0, cy, half * 3);
  cam.lookAt(0, cy, 0);
  const prevTarget = renderer.getRenderTarget();
  const prevColor = renderer.getClearColor(new THREE.Color());
  const prevAlpha = renderer.getClearAlpha();
  renderer.setRenderTarget(rt);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.render(sc, cam);
  renderer.setRenderTarget(prevTarget);
  renderer.setClearColor(prevColor, prevAlpha);
  // two crossed cards, as wide and tall as the capture square
  const P: number[] = [];
  const U: number[] = [];
  const I: number[] = [];
  for (const [dx, dz] of [[1, 0], [0, 1]]) {
    const b = P.length / 3;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      P.push(dx * sx * half, cy + sy * half, dz * sx * half);
      U.push((sx + 1) / 2, (sy + 1) / 2);
    }
    I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  geo.setIndex(I);
  geo.computeVertexNormals();
  // normals lean up and out so the cards shade softly like a crown, not like flat boards
  const nrm = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, nrm.getX(i) * 0.5, 0.85, nrm.getZ(i) * 0.5);
  const mat = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0, roughness: 0.85 });
  mat.map = rt.texture;
  mat.alphaTest = 0.4;
  mat.alphaToCoverage = alphaToCoverage();
  translucent(mat, 0.35, 4, 0.2);
  return { geo, mat };
}
