import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { dot, float, floor, fract, length, max, mix, sin, smoothstep, step, texture, vec2, vec3, vec4 } from 'three/tsl';
import { BLOSSOM, BLOSSOM_PLOTS } from './blossomField';
import { WORLD_HALF } from './worldgen';
import { worldTextures } from './worldTextures';

/**
 * Shader building blocks shared by the world's node materials (TSL), the WebGPU counterparts of the
 * GLSL snippets the WebGL renderer used: value noise, the Blossom Fields' layout, the baked world
 * textures and the baked terrain light.
 */

export type F = Node<'float'>;
export type V2 = Node<'vec2'>;
export type V3 = Node<'vec3'>;
export type V4 = Node<'vec4'>;

export const gHash = (p: V2): F => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));

/** Smooth value noise in [0, 1]; the same function the grass, flowers and ground agree on. */
export function gNoise(p: V2): F {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(f.mul(-2).add(3));
  const a = gHash(i);
  const b = gHash(i.add(vec2(1, 0)));
  const c = gHash(i.add(vec2(0, 1)));
  const d = gHash(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * Which Blossom field a spot lies in (one-hot: red spider lilies, white flowers, pink cosmos) and, in
 * .w, how thickly flowers grow there. `jit` blurs the borders per flower.
 */
export function blossomAt(p: V2, jit: V3 = vec3(0)): V4 {
  const zone = smoothstep(BLOSSOM.r, BLOSSOM.r * 0.7, length(p.sub(vec2(BLOSSOM.x, BLOSSOM.z))));
  const w = vec3(gNoise(p.mul(0.035).add(1)), gNoise(p.mul(0.035).add(40)), gNoise(p.mul(0.035).add(90))).add(jit);
  const m = max(w.x, max(w.y, w.z));
  const pick = step(m.sub(1e-5), w);
  const picked = pick.div(max(float(1), pick.x.add(pick.y).add(pick.z)));
  const thick = smoothstep(0.22, 0.42, gNoise(p.mul(0.06).add(13)).mul(0.75).add(gNoise(p.mul(0.3)).mul(0.25)));
  return vec4(picked, zone.mul(thick));
}

/** 1 inside a Blossom plot (realism flowers or the cherry grove), fading to 0 over its ragged edge. */
export function plotMask(p: V2): F {
  let k: F = float(0);
  for (const b of BLOSSOM_PLOTS) k = max(k, smoothstep(b.r + 4, b.r - 2, length(p.sub(vec2(b.x, b.z)))));
  return k;
}

export const blossomTint = (pick: V3): V3 =>
  vec3(0.6, 0.03, 0.03).mul(pick.x).add(vec3(0.82, 0.82, 0.78).mul(pick.y)).add(vec3(0.9, 0.48, 0.64).mul(pick.z));

/** World xz to texture uv over the whole world. */
export const worldUv = (xz: V2): V2 => xz.add(WORLD_HALF).div(WORLD_HALF * 2);

/** snow, rain, sun, desert */
export const climateA = (xz: V2): V4 => texture(worldTextures().climate[0], worldUv(xz));
/** marsh, forest, dry, grass */
export const climateB = (xz: V2): V4 => texture(worldTextures().climate[1], worldUv(xz));
/** metres to the nearest trail centreline (up to 25.5) */
export const trailDist = (xz: V2): F => texture(worldTextures().trail, worldUv(xz)).r.mul(25.5);
/** Baked ground layer weights: LAYERS 0-3, 4-7, 8-11. */
export const groundWeights = (xz: V2): V4[] => worldTextures().ground.map((t) => texture(t, worldUv(xz)));

/** Baked terrain light at a world xz: (cast shadow, sky occlusion). */
export const terrainLight = (tex: THREE.Texture, xz: V2): V2 => texture(tex, worldUv(xz)).rg;

const NODE_CLASS: Record<string, new () => THREE.NodeMaterial> = {
  MeshStandardMaterial: THREE.MeshStandardNodeMaterial,
  MeshPhysicalMaterial: THREE.MeshPhysicalNodeMaterial,
  MeshLambertMaterial: THREE.MeshLambertNodeMaterial,
  MeshPhongMaterial: THREE.MeshPhongNodeMaterial,
  MeshBasicMaterial: THREE.MeshBasicNodeMaterial,
  MeshToonMaterial: THREE.MeshToonNodeMaterial,
  MeshMatcapMaterial: THREE.MeshMatcapNodeMaterial,
  PointsMaterial: THREE.PointsNodeMaterial,
  SpriteMaterial: THREE.SpriteNodeMaterial,
  LineBasicMaterial: THREE.LineBasicNodeMaterial,
};
const converted = new WeakMap<THREE.Material, THREE.NodeMaterial>();

/**
 * The node-material twin of a classic material (as the renderer would make on first draw), so node
 * hooks (wind, frost, see-through) can be layered on it. Converting the same material twice returns
 * the same twin, so meshes that shared a material still share one.
 */
export function asNodeMaterial<T extends THREE.Material>(m: T): THREE.NodeMaterial {
  if ((m as unknown as THREE.NodeMaterial).isNodeMaterial) return m as unknown as THREE.NodeMaterial;
  const done = converted.get(m);
  if (done) return done;
  const Cls = NODE_CLASS[m.type];
  if (!Cls) throw new Error(`no node material for ${m.type}`);
  const n = new Cls();
  const src = m as unknown as Record<string, unknown>;
  const dst = n as unknown as Record<string, unknown>;
  for (const key in src) if (key !== 'uuid' && key !== 'id' && key !== 'type') dst[key] = src[key];
  converted.set(m, n);
  return n;
}
