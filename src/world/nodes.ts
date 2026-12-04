import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { dot, floor, fract, mix, sin, vec2 } from 'three/tsl';

/**
 * Shader building blocks shared by the world's node materials (TSL), the WebGPU counterparts of the
 * GLSL snippets the WebGL renderer used: value noise and node-material conversion.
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
