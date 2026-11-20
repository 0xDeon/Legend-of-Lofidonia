import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Skin, Species } from '../data/types';

export type ClipKind = 'idle' | 'walk' | 'run' | 'attack';

const CLIP_WORDS: Record<ClipKind, string[]> = {
  idle: ['idle'],
  walk: ['walk'],
  run: ['run'],
  attack: ['attack', 'punch', 'slash', 'swipe', 'strike'],
};

export const PLACEHOLDER_URL = '/models/placeholder.glb';

export function modelUrl(species: Species): string {
  return `/models/${species.model ?? species.id}.glb`;
}

export function findClip(names: string[], kind: ClipKind): string | null {
  const words = CLIP_WORDS[kind];
  return names.find((n) => words.some((w) => n.toLowerCase().includes(w))) ?? null;
}

export function emoteClip(names: string[], emote: string): string | null {
  return names.find((n) => n === `Emote_${emote}`) ?? names.find((n) => n.toLowerCase().includes(emote.toLowerCase())) ?? null;
}

export function fitToHeight(box: THREE.Box3, height: number): { scale: number; offset: THREE.Vector3 } {
  const h = box.isEmpty() ? 0 : box.max.y - box.min.y;
  const scale = h > 1e-6 ? height / h : 1;
  if (box.isEmpty()) return { scale, offset: new THREE.Vector3() };
  const c = box.getCenter(new THREE.Vector3());
  return { scale, offset: new THREE.Vector3(-c.x * scale, -box.min.y * scale, -c.z * scale) };
}

export function formatStat(v: number): string {
  return (v * 10 - 0.1).toFixed(1).padStart(4, '0');
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<GLTF>>();

function load(url: string): Promise<GLTF> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url);
    cache.set(url, p);
    p.catch(() => cache.delete(url));
  }
  return p;
}

function tinted(src: THREE.Material, tint: THREE.Color): THREE.Material {
  const m = src.clone();
  const c = (m as THREE.MeshStandardMaterial).color;
  if (c) c.multiply(tint);
  return m;
}

export type Character = {
  root: THREE.Group;
  isPlaceholder: boolean;
  play(kind: ClipKind, rate?: number): void;
  /** Play an emote once, then return to idle. Movement (walk/run) cancels it. */
  emote(name: string): boolean;
  readonly emoting: boolean;
  update(dt: number): void;
  dispose(): void;
};

export async function createCharacter(species: Species, skin: Skin): Promise<Character> {
  let gltf: GLTF;
  let isPlaceholder = false;
  try {
    gltf = await load(modelUrl(species));
  } catch {
    gltf = await load(PLACEHOLDER_URL);
    isPlaceholder = true;
  }

  const model = cloneSkinned(gltf.scene);
  const tint = new THREE.Color(skin.tint);
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    if (!m.geometry.getAttribute('normal')) m.geometry.computeVertexNormals();
    m.material = Array.isArray(m.material) ? m.material.map((x) => tinted(x, tint)) : tinted(m.material, tint);
  });

  model.updateMatrixWorld(true);
  const { scale, offset } = fitToHeight(new THREE.Box3().setFromObject(model, true), species.height);
  model.scale.setScalar(scale);
  model.position.copy(offset);

  const root = new THREE.Group();
  root.name = `${species.id}:${skin.id}`;
  root.add(model);

  const mixer = new THREE.AnimationMixer(model);
  const names = gltf.animations.map((a) => a.name);
  let active: THREE.AnimationAction | null = null;
  let emoteAction: THREE.AnimationAction | null = null;

  function play(kind: ClipKind, rate = 1) {
    if (emoteAction) {
      if (kind === 'idle') return;
      emoteAction = null;
    }
    const name = findClip(names, kind) ?? (kind === 'idle' ? names[0] ?? null : null);
    const clip = name ? gltf.animations.find((a) => a.name === name) : undefined;
    if (!clip) return;
    const next = mixer.clipAction(clip);
    next.timeScale = rate;
    if (next === active) return;
    next.reset().fadeIn(0.2).play();
    active?.fadeOut(0.2);
    active = next;
  }
  play('idle');

  function emote(name: string): boolean {
    const clipName = emoteClip(names, name);
    const clip = clipName ? gltf.animations.find((a) => a.name === clipName) : undefined;
    if (!clip) return false;
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.timeScale = 1;
    action.reset().fadeIn(0.15).play();
    if (active && active !== action) active.fadeOut(0.15);
    active = action;
    emoteAction = action;
    return true;
  }
  mixer.addEventListener('finished', (e) => {
    if (e.action !== emoteAction) return;
    emoteAction = null;
    play('idle');
  });

  return {
    root,
    isPlaceholder,
    play,
    emote,
    get emoting() {
      return emoteAction !== null;
    },
    update: (dt) => mixer.update(dt),
    dispose() {
      mixer.stopAllAction();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
      root.removeFromParent();
    },
  };
}
