import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Skin, Species } from '../data/types';

export type ClipKind =
  | 'idle' | 'walk' | 'run' | 'attack' | 'swim' | 'swimIdle' | 'crouch' | 'crawl' | 'roll' | 'jump' | 'punch' | 'fall';

/** Exact clip names from the Universal Animation Library, tried first. */
const PREFERRED: Record<ClipKind, string[]> = {
  idle: ['Idle_Loop'],
  walk: ['Walk_Loop'],
  run: ['Sprint_Loop', 'Jog_Fwd_Loop'],
  attack: ['Punch_Cross', 'Sword_Attack'],
  swim: ['Move_Swim', 'Swim_Fwd_Loop'],
  swimIdle: ['Move_Tread', 'Swim_Idle_Loop'],
  crouch: ['Move_CrouchIdle', 'Crouch_Idle_Loop'],
  crawl: ['Move_Crouch', 'Crouch_Fwd_Loop'],
  roll: ['Move_Roll', 'Roll'],
  jump: ['Jump_Loop'],
  punch: ['Punch_Jab'],
  fall: ['Move_Fall', 'Jump_Loop'],
};

/** Loose fallbacks for other models (robot, fox, generated creatures). */
const CLIP_WORDS: Record<ClipKind, string[]> = {
  idle: ['idle', 'survey'],
  walk: ['walk'],
  run: ['run', 'sprint', 'jog'],
  attack: ['attack', 'punch', 'slash', 'swipe', 'strike'],
  swim: ['swim'],
  swimIdle: ['swim'],
  crouch: ['crouch', 'duck'],
  crawl: ['crawl', 'crouch'],
  roll: ['roll'],
  jump: ['jump'],
  punch: ['punch', 'attack'],
  fall: ['fall', 'jump'],
};

export const ANIM_LIBRARY_URL = '/models/anim/ual.glb';
export const EMOTE_LIBRARY_URL = '/models/anim/emotes.glb';
export const MOVES_LIBRARY_URL = '/models/anim/moves.glb';

export const PLACEHOLDER_URL = '/models/placeholder.glb';

export function modelUrl(species: Species): string {
  return `/models/${species.model ?? species.id}.glb`;
}

export function findClip(names: string[], kind: ClipKind, overrides?: Partial<Record<string, string>>): string | null {
  const o = overrides?.[kind];
  if (o && names.includes(o)) return o;
  for (const p of PREFERRED[kind]) if (names.includes(p)) return p;
  const words = CLIP_WORDS[kind];
  return names.find((n) => words.some((w) => n.toLowerCase().includes(w))) ?? null;
}

export function emoteClip(names: string[], emote: string): string | null {
  return names.find((n) => n === `Emote_${emote}`) ?? names.find((n) => n.toLowerCase().includes(emote.toLowerCase())) ?? null;
}

/**
 * Adapt a shared-library clip to a body with different proportions: keep bone rotations,
 * drop per-bone translations (they encode the library body's bone lengths) and scale the
 * pelvis translation by the hip-height ratio.
 */
export function retargetClip(clip: THREE.AnimationClip, pelvisRatio: number): THREE.AnimationClip {
  const tracks = clip.tracks
    .filter((t) => t.name.endsWith('.quaternion') || t.name === 'pelvis.position')
    .map((t) => {
      if (t.name !== 'pelvis.position') return t;
      const c = t.clone();
      c.values = c.values.map((v) => v * pelvisRatio) as typeof c.values;
      return c;
    });
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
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
const retargetCache = new Map<string, THREE.AnimationClip[]>();
const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
loader.setDRACOLoader(draco);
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
  oneShot(name: string, rate?: number): number;
  mount(url: string, bone: string, length: number, dir: THREE.Vector3, face: THREE.Vector3, offset: THREE.Vector3): Promise<THREE.Object3D | null>;
  unmountAll(): void;
  setStance(stance: string | null): void;
  /** Pin the lowest foot to the floor (off while swimming or airborne). */
  setGrounding(on: boolean): void;
  /** Brief red hit flash. */
  flash(): void;
  readonly locked: boolean;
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
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap'] as const) {
        const t = (mat as THREE.MeshStandardMaterial)[k];
        if (t) t.anisotropy = 16;
      }
    }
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
  // Heroes built on the Universal Base Character ship without clips and share the animation library.
  let clips = gltf.animations;
  if (!clips.length) {
    const lib = await load(ANIM_LIBRARY_URL);
    const libPelvis = lib.scene.getObjectByName('pelvis');
    const ownPelvis = gltf.scene.getObjectByName('pelvis');
    const ratio = libPelvis && ownPelvis ? ownPelvis.position.length() / libPelvis.position.length() : 1;
    const [emotes, moves] = await Promise.all([
      load(EMOTE_LIBRARY_URL).catch(() => null),
      load(MOVES_LIBRARY_URL).catch(() => null),
    ]);
    const key = ratio.toFixed(3);
    let cached = retargetCache.get(key);
    if (!cached) {
      cached = [...lib.animations, ...(emotes?.animations ?? []), ...(moves?.animations ?? [])].map((c) => retargetClip(c, ratio));
      retargetCache.set(key, cached);
    }
    clips = cached;
  }
  const names = clips.map((a) => a.name);
  let active: THREE.AnimationAction | null = null;
  let emoteAction: THREE.AnimationAction | null = null;
  let lockAction: THREE.AnimationAction | null = null;
  let stance: string | null = null;

  function stanceClip(kind: ClipKind): string | null {
    if (!stance) return null;
    const want = kind === 'idle' ? `${stance}_Idle` : kind === 'run' || kind === 'walk' ? `${stance}_Run` : null;
    return want && names.includes(want) ? want : null;
  }

  function play(kind: ClipKind, rate = 1) {
    if (lockAction) return;
    if (emoteAction) {
      if (kind === 'idle') return;
      emoteAction = null;
    }
    const name = stanceClip(kind) ?? findClip(names, kind, species.clips) ?? (kind === 'idle' ? names[0] ?? null : null);
    const clip = name ? clips.find((a) => a.name === name) : undefined;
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
    const clip = clipName ? clips.find((a) => a.name === clipName) : undefined;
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
  /** Play a clip once (attack, roll, hit) and block locomotion changes until it ends. Returns its length in seconds. */
  function oneShot(name: string, rate = 1): number {
    const clip = clips.find((a) => a.name === name);
    if (!clip) return 0;
    const action = mixer.clipAction(clip);
    action.setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.timeScale = rate;
    action.reset().fadeIn(0.08).play();
    if (active && active !== action) active.fadeOut(0.08);
    active = action;
    emoteAction = null;
    lockAction = action;
    return clip.duration / rate;
  }

  mixer.addEventListener('finished', (e) => {
    if (e.action === lockAction) {
      lockAction = null;
      active = null;
      play('idle');
      return;
    }
    if (e.action !== emoteAction) return;
    emoteAction = null;
    play('idle');
  });

  // Rest-pose world matrices of mount bones, captured before any animation runs.
  model.updateMatrixWorld(true);
  const restWorld = new Map<string, THREE.Matrix4>();
  for (const n of ['hand_r', 'hand_l', 'lowerarm_l', 'spine_03']) {
    const b = model.getObjectByName(n);
    if (b) restWorld.set(n, b.matrixWorld.clone());
  }
  const mounted: THREE.Object3D[] = [];

  // Foot grounding: keep the lowest foot at its rest height so feet meet the floor in every clip.
  const feet = ['ball_l', 'ball_r', 'foot_l', 'foot_r'].map((n) => model.getObjectByName(n)).filter((b): b is THREE.Object3D => !!b);
  const tmp = new THREE.Vector3();
  const lowestFoot = () => {
    let m = Infinity;
    for (const f of feet) m = Math.min(m, root.worldToLocal(f.getWorldPosition(tmp)).y);
    return m;
  };
  root.updateMatrixWorld(true);
  const restFoot = feet.length ? lowestFoot() : 0;
  const baseY = model.position.y;
  let lift = 0;
  let grounding = true;
  let flashT = 0;
  const flashMats: THREE.MeshStandardMaterial[] = [];
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
      const sm = mat as THREE.MeshStandardMaterial;
      if (sm.emissive) {
        sm.userData.baseEmissive = sm.emissive.clone();
        flashMats.push(sm);
      }
    }
  });

  /**
   * Attach a model to a bone. `dir` is where the model's +Y points and `face` where its +Z points,
   * both in rest-pose world space (character faces +Z, arms out along ±X); `offset` is from the bone origin.
   */
  async function mount(url: string, bone: string, length: number, dir: THREE.Vector3, face: THREE.Vector3, offset: THREE.Vector3) {
    const rest = restWorld.get(bone);
    const target = model.getObjectByName(bone);
    if (!rest || !target) return null;
    const g = await load(url);
    const obj = g.scene.clone(true);
    obj.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.castShadow = true;
    });
    const box = new THREE.Box3().setFromObject(obj);
    const len = box.max.y - box.min.y || 1;
    const k = (length * species.height) / 1.9 / len;
    const y = dir.clone().normalize();
    const z = face.clone().sub(y.clone().multiplyScalar(face.dot(y))).normalize();
    const x = new THREE.Vector3().crossVectors(y, z);
    const world = new THREE.Matrix4()
      .makeBasis(x, y, z)
      .scale(new THREE.Vector3(k, k, k))
      .setPosition(new THREE.Vector3().setFromMatrixPosition(rest).add(offset.clone().multiplyScalar(species.height / 1.9)));
    const local = rest.clone().invert().multiply(world);
    local.decompose(obj.position, obj.quaternion, obj.scale);
    target.add(obj);
    mounted.push(obj);
    return obj;
  }

  function unmountAll() {
    for (const o of mounted.splice(0)) o.removeFromParent();
  }

  return {
    root,
    isPlaceholder,
    play,
    emote,
    oneShot,
    mount,
    unmountAll,
    setStance(s: string | null) {
      if (s === stance) return;
      stance = s;
      if (!lockAction && !emoteAction) {
        active?.fadeOut(0.2);
        active = null;
        play('idle');
      }
    },
    get locked() {
      return lockAction !== null;
    },
    get emoting() {
      return emoteAction !== null;
    },
    update(dt) {
      mixer.update(dt);
      if (flashT > 0) {
        flashT = Math.max(0, flashT - dt);
        const k = flashT / 0.18;
        for (const m of flashMats) m.emissive.copy(m.userData.baseEmissive).lerp(new THREE.Color('#ff3b2f'), k);
      }
      if (!feet.length) return;
      if (!grounding) {
        lift += (0 - lift) * Math.min(1, dt * 8);
      } else {
        root.updateMatrixWorld(true);
        const want = Math.min(0.3, Math.max(-0.8, lift + (restFoot - lowestFoot())));
        lift += (want - lift) * Math.min(1, dt * 14);
      }
      model.position.y = baseY + lift;
    },
    flash() {
      flashT = 0.18;
    },
    setGrounding(on: boolean) {
      grounding = on;
    },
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
