import * as THREE from 'three/webgpu';
import { createClimbRig, reach, type ClimbFrame } from './climb';
import { createAimRig, type AimFrame, type BowPose } from './archer';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gltfLoader } from '../engine/gltf';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Skin, Species } from '../data/types';
import { addShellFur } from './fur';
import { applyToon } from './toon';
import { createSecondaryMotion, faceForward, gaitBlend, type Drive } from './motion';
import { adoptMixamoNames, isMixamo, libraryRetargeter, renameMixamoClip } from './mixamo';
import { createDeathLayer, type DeathBlow } from './death';
import { dress, type OutfitManager } from './outfits/outfitManager';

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
  jump: ['Move_Jump', 'Jump_Loop'],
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
export const COMBAT_LIBRARY_URL = '/models/anim/combat.glb';
/**
 * Mixamo climbing clips (tools/build_climb_anims.sh), optional: without them the hero keeps its current loop and the
 * IK climb places hands and feet. Not built yet, so null (no request, no 404); set to '/models/anim/climb.glb' once
 * the file is in public/.
 */
export const CLIMB_LIBRARY_URL: string | null = null;
const loadClimb = () => (CLIMB_LIBRARY_URL ? load(CLIMB_LIBRARY_URL).catch(() => null) : Promise.resolve(null));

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
/**
 * Mixamo climbs carry the body up the wall in the hips track; the game moves the body itself, so take out
 * the steady travel from first frame to last and keep only the sway and bob around it.
 */
export function inPlace(clip: THREE.AnimationClip): THREE.AnimationClip {
  const t = clip.tracks.find((k) => k.name === 'pelvis.position');
  if (!t || t.times.length < 2) return clip;
  const c = t.clone();
  const n = c.times.length;
  const span = c.times[n - 1] - c.times[0] || 1;
  for (let a = 0; a < 3; a++) {
    const d = c.values[(n - 1) * 3 + a] - c.values[a];
    for (let i = 0; i < n; i++) c.values[i * 3 + a] -= (d * (c.times[i] - c.times[0])) / span;
  }
  return new THREE.AnimationClip(clip.name, clip.duration, clip.tracks.map((k) => (k === t ? c : k)));
}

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

/** Mixamo rigs name the same joints differently (three drops the ':' from "mixamorig:Hips"). */
const MIXAMO: Record<string, string> = { pelvis: 'Hips', Head: 'Head', foot_l: 'LeftFoot', foot_r: 'RightFoot', ball_l: 'LeftToeBase', ball_r: 'RightToeBase' };
export function boneOf(o: THREE.Object3D, name: string): THREE.Object3D | undefined {
  return o.getObjectByName(name) ?? (MIXAMO[name] ? o.getObjectByName(`mixamorig${MIXAMO[name]}`) : undefined);
}

let blobTexture: THREE.Texture | null = null;
/** A soft round shadow lying on the ground under a character, `r` metres across the middle. */
function contactShadow(r: number): THREE.Mesh {
  if (!blobTexture) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.5, 'rgba(0,0,0,0.6)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    blobTexture = new THREE.CanvasTexture(c);
  }
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(r * 2, r * 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: blobTexture, color: '#000000', transparent: true, opacity: 0.45, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
  );
  m.position.y = 0.015;
  m.renderOrder = 1;
  m.name = 'contactShadow';
  return m;
}

const loader = gltfLoader();
const retargetCache = new Map<string, THREE.AnimationClip[]>();
const phaseCache = new WeakMap<THREE.AnimationClip, number>();
let phaseRigShared: THREE.Object3D | null = null;

/**
 * Where in its cycle a gait clip has the left foot furthest forward (0..1), measured with full FK on
 * the library skeleton. Clips start on different feet, so blends line strides up by this phase.
 */
function stridePhase(clip: THREE.AnimationClip, rig: THREE.Object3D | null): number {
  let p = phaseCache.get(clip);
  if (p !== undefined) return p;
  p = 0;
  const fl = rig && boneOf(rig, 'foot_l');
  const fr = rig && boneOf(rig, 'foot_r');
  if (rig && fl && fr) {
    const mixer = new THREE.AnimationMixer(rig);
    mixer.clipAction(clip).play();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let best = -Infinity;
    for (let i = 0; i < 32; i++) {
      mixer.setTime((clip.duration * i) / 32);
      rig.updateMatrixWorld(true);
      const d = fl.getWorldPosition(a).z - fr.getWorldPosition(b).z;
      if (d > best) [best, p] = [d, i / 32];
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
  }
  phaseCache.set(clip, p);
  return p;
}
const headingCache = new WeakMap<THREE.AnimationClip, number>();
/**
 * Which way a death clip drops the body: from the hips at the start to the head at the end, as an angle about +y
 * in the rig's own space (0 = +z, its facing).
 */
function fallHeading(clip: THREE.AnimationClip, rig: THREE.Object3D): number {
  let h = headingCache.get(clip);
  if (h !== undefined) return h;
  h = Math.PI;
  const pelvis = boneOf(rig, 'pelvis');
  const head = boneOf(rig, 'Head');
  if (pelvis && head) {
    const mixer = new THREE.AnimationMixer(rig);
    mixer.clipAction(clip).play();
    mixer.setTime(0);
    rig.updateMatrixWorld(true);
    const a = rig.worldToLocal(pelvis.getWorldPosition(new THREE.Vector3()));
    mixer.setTime(clip.duration - 1e-3);
    rig.updateMatrixWorld(true);
    const b = rig.worldToLocal(head.getWorldPosition(new THREE.Vector3())).sub(a);
    if (Math.hypot(b.x, b.z) > 1e-3) h = Math.atan2(b.x, b.z);
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
  }
  headingCache.set(clip, h);
  return h;
}
const speedCache = new WeakMap<THREE.AnimationClip, number>();
/**
 * How fast a gait clip's feet travel over the ground at normal playback, in library metres per second:
 * twice the fore-aft swing of a foot relative to the hips, per cycle.
 */
function groundSpeed(clip: THREE.AnimationClip, rig: THREE.Object3D): number {
  let v = speedCache.get(clip);
  if (v !== undefined) return v;
  const foot = boneOf(rig, 'foot_l');
  const pelvis = boneOf(rig, 'pelvis');
  v = 1;
  if (foot && pelvis) {
    const mixer = new THREE.AnimationMixer(rig);
    mixer.clipAction(clip).play();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < 32; i++) {
      mixer.setTime((clip.duration * i) / 32);
      rig.updateMatrixWorld(true);
      const d = foot.getWorldPosition(a).z - pelvis.getWorldPosition(b).z;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
    v = Math.max(0.3, (2 * (hi - lo)) / clip.duration);
  }
  speedCache.set(clip, v);
  return v;
}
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
  /** standing height (m) */
  height: number;
  isPlaceholder: boolean;
  play(kind: ClipKind, rate?: number): void;
  /** Play an emote once, then return to idle. Movement (walk/run) cancels it. */
  emote(name: string): boolean;
  /** Play a clip once over the loops. `hold`: keep its last pose (a death) until `release`. */
  oneShot(name: string, rate?: number, lock?: boolean, hold?: boolean): number;
  /** Continuous gait for a ground speed; walk/run reference speeds match the clips' natural pace. */
  locomote(speed: number, walkRef: number, runRef: number): void;
  /** Take-off: plays the hero's jump once on top of whatever comes next. */
  jump(name?: string): void;
  /** Replace the idle/walk/run loops with one clip (blocking stance), or null to restore. */
  setOverride(name: string | null): void;
  has(name: string): boolean;
  /** Body state for the secondary-motion layer (lean, banking, head look). */
  drive(d: Partial<Drive>): void;
  mount(url: string, bone: string, length: number, dir: THREE.Vector3, face: THREE.Vector3, offset: THREE.Vector3): Promise<THREE.Object3D | null>;
  unmountAll(): void;
  setStance(stance: string | null): void;
  /** Pin the lowest foot to the floor (off while swimming or airborne). */
  setGrounding(on: boolean): void;
  /** Climbing: hands and feet grip the slope described by `frame` (null to stop). */
  setClimb(frame: ClimbFrame | null): void;
  /**
   * Riding: feet into the stirrups `l`/`r`, hands on the reins `handL`/`handR` (world space), torso leaning
   * `lean` radians forward (into speed, and as the horse moves under it); null to stop.
   */
  setStirrups(s: Ride | null): void;
  /** Drawing a bow: arms posed along `frame.dir` (null to stop; the pose eases out). */
  setAim(frame: AimFrame | null): void;
  /** Where the bow is held this frame (after `update`), or null when it is not up. */
  bowPose(): BowPose | null;
  /** Close a hand into a fist around a held weapon (the animation clips leave fingers open). */
  setGrip(side: 'l' | 'r', on: boolean): void;
  /**
   * Die: play death clip `name` (from `from` seconds, at `rate`) with the blow's weight on top: the body whips
   * away from it, turns to fall along it, lands without going through the ground, bounces and settles.
   */
  die(name: string, blow: DeathBlow, rate?: number, from?: number): void;
  /** Back on its feet (a respawn). */
  revive(): void;
  /** Brief red hit flash. */
  flash(): void;
  /** Let go of the current locking clip early (fades back to the loops), e.g. moving out of a swing's recovery. */
  release(): void;
  readonly locked: boolean;
  readonly emoting: boolean;
  update(dt: number): void;
  dispose(): void;
  /** Outfit pieces worn, for heroes built from an outfit kit; null for the rest. */
  outfit: OutfitManager | null;
};

/** Riding pose targets (see Character.setStirrups). */
export type Ride = { l: THREE.Vector3; r: THREE.Vector3; forward: THREE.Vector3; handL?: THREE.Vector3; handR?: THREE.Vector3; lean: number };

type MixamoAnimations = { own: THREE.AnimationClip[]; library: Map<string, () => THREE.AnimationClip>; rig: THREE.Object3D };
const mixamoCache = new WeakMap<GLTF, Promise<MixamoAnimations>>();
/** A Mixamo hero's own clips under the game's bone names, plus every shared-library clip it lacks, retargeted on first use. */
function mixamoAnimations(gltf: GLTF): Promise<MixamoAnimations> {
  let m = mixamoCache.get(gltf);
  if (!m) {
    m = (async () => {
      const own = gltf.animations.map(renameMixamoClip);
      const [lib, emotes, moves, combat, climbLib] = await Promise.all([
        load(ANIM_LIBRARY_URL),
        load(EMOTE_LIBRARY_URL).catch(() => null),
        load(MOVES_LIBRARY_URL).catch(() => null),
        load(COMBAT_LIBRARY_URL).catch(() => null),
        loadClimb(),
      ]);
      const src = cloneSkinned(lib.scene);
      // the same forward-facing fix the library gets on every other hero, measured on the library's own body
      const pelvis = src.getObjectByName('pelvis');
      const parentQ = new THREE.Quaternion();
      if (pelvis?.parent) {
        src.updateMatrixWorld(true);
        pelvis.parent.getWorldQuaternion(parentQ).premultiply(src.getWorldQuaternion(new THREE.Quaternion()).invert());
      }
      const restQ = pelvis ? pelvis.quaternion.clone() : new THREE.Quaternion();
      const retarget = libraryRetargeter(src, adoptMixamoNames(cloneSkinned(gltf.scene)));
      const have = new Set(own.map((c) => c.name));
      const library = new Map<string, () => THREE.AnimationClip>();
      for (const c of [...lib.animations, ...(emotes?.animations ?? []), ...(moves?.animations ?? []), ...(combat?.animations ?? []), ...(climbLib?.animations ?? []).map(inPlace)]) {
        if (have.has(c.name) || library.has(c.name)) continue;
        let done: THREE.AnimationClip | undefined;
        library.set(c.name, () => (done ??= retarget(faceForward(retargetClip(c, 1), parentQ, restQ))));
      }
      return { own, library, rig: adoptMixamoNames(cloneSkinned(gltf.scene)) };
    })();
    mixamoCache.set(gltf, m);
  }
  return m;
}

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
  const mixamo = isMixamo(model);
  if (mixamo) adoptMixamoNames(model);
  const outfit = species.outfit ? await dress(model, species.outfit) : null;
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

  // Furry heroes: shell fur on every surface whose material is named lofi_fur.
  const furs: ReturnType<typeof addShellFur>[] = [];
  const furMeshes: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && (m.material as THREE.Material).name?.startsWith('lofi_fur')) furMeshes.push(m);
  });
  // Cartoon heroes (lofi_* materials, like the 2D mascot): cel shading and a black outline instead.
  let toonStyle = false;
  model.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && (m.material as THREE.Material).name?.startsWith('lofi_')) toonStyle = true;
  });
  if (toonStyle) applyToon(model, 0.004);
  else for (const m of furMeshes) furs.push(addShellFur(m));
  let furT = 0;

  const root = new THREE.Group();
  root.name = `${species.id}:${skin.id}`;
  root.add(model);
  if (species.contactShadow) root.add(contactShadow(species.height * 0.34));
  if (species.headScale) model.getObjectByName('Head')?.scale.setScalar(species.headScale);

  const mixer = new THREE.AnimationMixer(model);
  // Heroes built on the Universal Base Character ship without clips and share the animation library.
  let clips = gltf.animations;
  let phaseRig: THREE.Object3D | null = null;
  // this body's hip height over the library body's: library foot speeds scale by it
  let bodyScale = 1;
  let fromLibrary: Map<string, () => THREE.AnimationClip> | null = null;
  // Mixamo heroes bring their own clips: measure their strides on an unscaled copy, scaled to this body;
  // everything else (emotes, weapon moves, swimming) comes from the shared library, retargeted to their rig
  if (mixamo) {
    const m = await mixamoAnimations(gltf);
    clips = m.own;
    fromLibrary = m.library;
    phaseRig = m.rig;
    bodyScale = scale;
  }
  if (!clips.length) {
    const lib = await load(ANIM_LIBRARY_URL);
    phaseRig = phaseRigShared ??= cloneSkinned(lib.scene);
    const libThigh = lib.scene.getObjectByName('thigh_l');
    const ownThigh = model.getObjectByName('thigh_l');
    if (libThigh && ownThigh) {
      lib.scene.updateMatrixWorld(true);
      root.updateMatrixWorld(true);
      const hl = libThigh.getWorldPosition(new THREE.Vector3()).y;
      const ho = root.worldToLocal(ownThigh.getWorldPosition(new THREE.Vector3())).y;
      if (hl > 0.1 && ho > 0.1) bodyScale = ho / hl;
    }
    const libPelvis = lib.scene.getObjectByName('pelvis');
    const ownPelvis = gltf.scene.getObjectByName('pelvis');
    const ratio = libPelvis && ownPelvis ? ownPelvis.position.length() / libPelvis.position.length() : 1;
    const [emotes, moves, combat, climbLib] = await Promise.all([
      load(EMOTE_LIBRARY_URL).catch(() => null),
      load(MOVES_LIBRARY_URL).catch(() => null),
      load(COMBAT_LIBRARY_URL).catch(() => null),
      loadClimb(),
    ]);
    const key = ratio.toFixed(3);
    let cached = retargetCache.get(key);
    if (!cached) {
      const pelvis = model.getObjectByName('pelvis');
      const parentQ = new THREE.Quaternion();
      if (pelvis?.parent) {
        model.updateMatrixWorld(true);
        const mq = model.getWorldQuaternion(new THREE.Quaternion()).invert();
        pelvis.parent.getWorldQuaternion(parentQ).premultiply(mq);
      }
      const restQ = pelvis ? pelvis.quaternion.clone() : new THREE.Quaternion();
      cached = [...lib.animations, ...(emotes?.animations ?? []), ...(moves?.animations ?? []), ...(combat?.animations ?? []), ...(climbLib?.animations ?? []).map(inPlace)].map((c) =>
        faceForward(retargetClip(c, ratio), parentQ, restQ),
      );
      retargetCache.set(key, cached);
    }
    clips = cached;
  }
  const names = [...clips.map((a) => a.name), ...(fromLibrary?.keys() ?? [])];
  const clipByName = new Map(clips.map((c) => [c.name, c]));
  const action = (name: string | null) => {
    const c = name ? clipByName.get(name) ?? fromLibrary?.get(name)?.() : undefined;
    return c ? mixer.clipAction(c) : null;
  };

  // Loop layer: weighted blend of looping clips (idle/walk/run, swim, crouch, air). Weights ease toward
  // their targets and always sum to one, so changes are fluid instead of hard switches.
  const loopW = new Map<THREE.AnimationAction, number>();
  const loopTarget = new Map<THREE.AnimationAction, number>();
  // Overlay layer: one-shot clips (attacks, hits, emotes, landings, idle fidgets) on top of the loops.
  let overlay: THREE.AnimationAction | null = null;
  let overlayW = 0;
  let overlayOn = false;
  let lockAction: THREE.AnimationAction | null = null;
  let emoteAction: THREE.AnimationAction | null = null;
  let stance: string | null = null;
  let gait: { idle: THREE.AnimationAction | null; walk: THREE.AnimationAction | null; run: THREE.AnimationAction | null } | null = null;
  let idleTime = 0;
  let nextFidget = 8 + Math.random() * 8;
  const FIDGETS = ['Loco_IdleA', 'Loco_IdleC', 'Idle_Talking_Loop', 'Emote_Shrug', 'Interact'].filter((n) => names.includes(n));

  function stanceClip(kind: ClipKind): string | null {
    if (!stance) return null;
    const want = kind === 'idle' ? `${stance}_Idle` : kind === 'run' || kind === 'walk' ? `${stance}_Run` : null;
    return want && names.includes(want) ? want : null;
  }
  let override: string | null = null;
  const clipFor = (kind: ClipKind) => (override && (kind === 'idle' || kind === 'walk' || kind === 'run') ? override : null) ?? stanceClip(kind) ?? findClip(names, kind, species.clips) ?? (kind === 'idle' ? names[0] ?? null : null);

  function setLoops(targets: [THREE.AnimationAction | null, number][]) {
    for (const a of loopTarget.keys()) loopTarget.set(a, 0);
    for (const [a, w] of targets) {
      if (!a) continue;
      loopTarget.set(a, (loopTarget.get(a) ?? 0) + w);
      if (!loopW.has(a)) {
        loopW.set(a, 0);
        a.reset().setLoop(THREE.LoopRepeat, Infinity).setEffectiveWeight(0).play();
        a.time = Math.random() * a.getClip().duration;
      }
    }
  }

  let overlayCancels = false;
  let holdOverlay = false;
  function startOverlay(a: THREE.AnimationAction, rate: number, lock: boolean, fade = 0.08, cancelOnMove = false) {
    overlayCancels = cancelOnMove;
    holdOverlay = false;
    if (prevOverlay && prevOverlay !== a) prevOverlay.stop();
    prevOverlay = null;
    if (overlay && overlay !== a) {
      // one move flows into the next: the old clip fades out under the new one instead of snapping
      if (overlayW > 0.05) (prevOverlay = overlay), (prevW = overlayW);
      else overlay.stop();
    }
    a.reset().setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = true;
    a.timeScale = rate;
    a.setEffectiveWeight(overlayW).play();
    overlay = a;
    overlayOn = true;
    overlayFade = fade;
    lockAction = lock ? a : null;
  }
  let overlayFade = 0.08;
  let prevOverlay: THREE.AnimationAction | null = null;
  let prevW = 0;
  function endOverlay() {
    overlayOn = false;
    lockAction = null;
    emoteAction = null;
  }

  let climbMove: THREE.AnimationAction | null = null;
  let stirrups: Ride | null = null;
  const kneePole = new THREE.Vector3();
  const SIDE_AXIS = new THREE.Vector3(1, 0, 0);
  /** Riding: how far (rad) the feet tip toes-up in the stirrups. */
  const HEELS_DOWN = -0.35;
  const tq = new THREE.Quaternion();
  const tp = new THREE.Quaternion();
  const tm = new THREE.Quaternion();
  /** Turn a bone about an axis in the model's own space (+x its right side), whatever the bone's axes. */
  function turnInModel(b: THREE.Object3D | null, axis: THREE.Vector3, angle: number) {
    if (!b?.parent || Math.abs(angle) < 1e-5) return;
    model.getWorldQuaternion(tm);
    b.parent.getWorldQuaternion(tp);
    tp.premultiply(tm.invert());
    tq.setFromAxisAngle(axis, angle);
    b.quaternion.premultiply(tm.copy(tp).invert().multiply(tq).multiply(tp)).normalize();
  }
  const kneeSide = new THREE.Vector3();
  const kneeTmp = new THREE.Vector3();
  const climbUpAction = action('Climb_Up');
  const climbHangAction = action('Climb_Hang') ?? climbUpAction;

  let swimming = false;
  function play(kind: ClipKind, rate = 1) {
    swimming = kind === 'swim';
    if (lockAction || climbMove) return;
    if (emoteAction) {
      if (kind === 'idle') return;
      endOverlay();
    }
    if (kind === 'idle' || kind === 'walk' || kind === 'run') {
      locomote(kind === 'idle' ? 0 : kind === 'walk' ? 2 * rate : 6 * rate, 2, 6);
      return;
    }
    gait = null;
    const a = action(clipFor(kind));
    if (!a) return;
    a.timeScale = rate;
    setLoops([[a, 1]]);
  }

  /**
   * Continuous gait: idle, walk, jog and run blended by speed. Each clip plays at the rate that makes its feet
   * cover the ground as fast as the body moves (measured on the clip, scaled to this body), with every
   * stride kept in step.
   */
  function locomote(speed: number, walkRef: number, runRef: number) {
    if (lockAction) return;
    const idle = action(clipFor('idle'));
    const moving: THREE.AnimationAction[] = [];
    for (const a of [action(clipFor('walk')), names.includes('Jog_Fwd_Loop') ? action('Jog_Fwd_Loop') : null, action(clipFor('run'))])
      if (a && !moving.includes(a)) moving.push(a);
    const natural = moving.map((a, i) => (phaseRig ? groundSpeed(a.getClip(), phaseRig) * bodyScale : [walkRef, runRef][Math.min(i, 1)]));
    // walk at its own pace, jog at the game's walk speed, sprint at its run speed
    const refs = [0, Math.max(1, natural[0] * 1.2), walkRef, runRef].slice(0, moving.length + 1);
    // the foot-swing measure misses the airborne part of a running stride, so it reads jog and sprint clips as
    // slower than they are; take each running clip to be at least as fast as the speed it is blended in at
    for (let i = 1; i < moving.length; i++) natural[i] = Math.max(natural[i], refs[i + 1]);
    const w = gaitBlend(speed, refs);
    const g = { idle, walk: moving[0] ?? null, run: moving[moving.length - 1] ?? null };
    const fresh = !gait || gait.walk !== g.walk || gait.run !== g.run;
    gait = g;
    setLoops([[idle, w[0]], ...moving.map((a, i) => [a, w[i + 1]] as [THREE.AnimationAction, number])]);
    if (moving.length) {
      const lead = moving[0];
      const ld = lead.getClip().duration;
      if (fresh)
        for (const a of moving.slice(1)) {
          const shift = stridePhase(a.getClip(), phaseRig) - stridePhase(lead.getClip(), phaseRig);
          a.time = ((((lead.time / ld + shift) % 1) + 1) % 1) * a.getClip().duration;
        }
      // one shared stride phase: cycles per second blended from each clip's ground-matched rate
      let sum = 0;
      let cps = 0;
      moving.forEach((a, i) => {
        const rate = THREE.MathUtils.clamp(speed / natural[i], 0.6, 1.8);
        cps += w[i + 1] * (rate / a.getClip().duration);
        sum += w[i + 1];
      });
      const phase = (sum > 1e-3 ? cps / sum : 1 / ld) * stride;
      for (const a of moving) a.timeScale = phase * a.getClip().duration;
    }
    if (g.idle) g.idle.timeScale = 1;
    // stop an emote or fidget when we start moving
    if (speed > 0.6 && overlayOn && overlayCancels) endOverlay();
    // no shrugs or chatter in the saddle
    if (speed < 0.25 && !overlayOn && !stirrups) {
      idleTime += 1 / 60;
      if (idleTime > nextFidget && FIDGETS.length) {
        idleTime = 0;
        nextFidget = 9 + Math.random() * 10;
        const f = action(FIDGETS[Math.floor(Math.random() * FIDGETS.length)]);
        if (f) startOverlay(f, 0.9 + Math.random() * 0.2, false, 0.5, true);
      }
    } else idleTime = 0;
  }
  let stride = 1;
  play('idle');

  function emote(name: string): boolean {
    const a = action(emoteClip(names, name));
    if (!a) return false;
    startOverlay(a, 1, false, 0.15, true);
    emoteAction = a;
    return true;
  }
  /** Play a clip once over the loops. Locking clips (attacks, rolls, hits) hold locomotion until done. */
  function oneShot(name: string, rate = 1, lock = true, hold = false): number {
    const a = action(name);
    if (!a) return 0;
    startOverlay(a, rate, lock);
    holdOverlay = hold;
    emoteAction = null;
    return a.getClip().duration / rate;
  }

  mixer.addEventListener('finished', (e) => {
    if (e.action === overlay && !holdOverlay) endOverlay();
  });

  function blend(dt: number) {
    const fadeK = Math.min(1, dt / Math.max(0.04, overlayFade));
    overlayW += ((overlayOn ? 1 : 0) - overlayW) * Math.min(1, fadeK * 2.5);
    if (prevOverlay) {
      prevW -= dt / 0.1;
      if (prevW <= 0.01) {
        prevOverlay.stop();
        prevOverlay = null;
        prevW = 0;
      } else prevOverlay.setEffectiveWeight(Math.min(prevW, overlayW));
    }
    if (overlay) {
      overlay.setEffectiveWeight(Math.max(0, overlayW - (prevOverlay ? Math.min(prevW, overlayW) : 0)));
      if (!overlayOn && overlayW < 0.01) {
        overlay.stop();
        overlay = null;
        overlayW = 0;
      }
    }
    const k = Math.min(1, dt * 7);
    let total = 0;
    for (const [a, w] of loopW) {
      const nw = w + ((loopTarget.get(a) ?? 0) - w) * k;
      loopW.set(a, nw);
      total += nw;
    }
    for (const [a, w] of loopW) {
      const tgt = loopTarget.get(a) ?? 0;
      if (tgt === 0 && w < 0.002) {
        a.stop();
        loopW.delete(a);
        loopTarget.delete(a);
        continue;
      }
      a.setEffectiveWeight((w / (total || 1)) * (1 - overlayW));
    }
  }

  // Secondary motion: lean, banking, head look, breathing and per-character drift on top of the clips.
  let seedN = 0;
  for (const ch of species.id) seedN = (seedN * 31 + ch.charCodeAt(0)) % 997;
  const climbRig = createClimbRig(model);
  let climbFrame: ClimbFrame | null = null;
  const aimRig = createAimRig(model);
  let aimFrame: AimFrame | null = null;
  const secondary = createSecondaryMotion(model, seedN + 1 + Math.floor(Math.random() * 500));
  const drive: Drive = { speed: 0, turn: 0, accel: 0, look: 0, airborne: false };
  let strideT = 0;

  // Rest-pose world matrices of mount bones, captured before any animation runs.
  model.updateMatrixWorld(true);
  const restWorld = new Map<string, THREE.Matrix4>();
  for (const n of ['hand_r', 'hand_l', 'lowerarm_l', 'spine_03']) {
    const b = model.getObjectByName(n);
    if (b) restWorld.set(n, b.matrixWorld.clone());
  }
  const mounted: THREE.Object3D[] = [];

  // Fist vertices per hand (hand + finger bones), to find where the closed hand really is when a
  // weapon is put in it.
  const fistVerts: Record<'l' | 'r', { mesh: THREE.SkinnedMesh; index: number }[]> = { l: [], r: [] };
  model.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const si = sm.geometry.getAttribute('skinIndex');
    const sw = sm.geometry.getAttribute('skinWeight');
    if (!si || !sw) return;
    const sideOf = sm.skeleton.bones.map((bn) => (/^(hand|index|middle|ring|pinky|thumb)_(\d\d_)?[lr]$/.test(bn.name) ? bn.name.slice(-1) : ''));
    for (let i = 0; i < si.count; i++) {
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
      const side = bi >= 0 ? sideOf[bi] : '';
      if (side === 'l' || side === 'r') fistVerts[side].push({ mesh: sm, index: i });
    }
  });
  // Torso surface in rest pose (arms left out), so back-mounted gear sits on the body, not in the air.
  const bodyPts: THREE.Vector3[] = [];
  model.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const si = sm.geometry.getAttribute('skinIndex');
    const sw = sm.geometry.getAttribute('skinWeight');
    const pos = sm.geometry.getAttribute('position');
    if (!si || !sw) return;
    const arm = sm.skeleton.bones.map((bn) => /^(upperarm|lowerarm|hand|index|middle|ring|pinky|thumb|neck|head)/.test(bn.name));
    const step = Math.max(1, Math.floor(pos.count / 6000));
    for (let i = 0; i < pos.count; i += step) {
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
      if (bi < 0 || arm[bi]) continue;
      bodyPts.push(sm.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(sm.matrixWorld));
    }
  });

  /** Centre of the fist right now, in world space (null if this model has no hand mesh). */
  function fistCentre(side: 'l' | 'r') {
    const list = fistVerts[side];
    if (list.length < 8) return null;
    root.updateMatrixWorld(true);
    const sum = new THREE.Vector3();
    const v = new THREE.Vector3();
    const step = Math.max(1, Math.floor(list.length / 400));
    let n = 0;
    for (let i = 0; i < list.length; i += step) {
      const { mesh, index } = list[i];
      mesh.getVertexPosition(index, v);
      sum.add(v.applyMatrix4(mesh.matrixWorld));
      n++;
    }
    return sum.divideScalar(n);
  }

  // Foot grounding: keep the lowest foot at its rest height so feet meet the floor in every clip.
  const feet = ['ball_l', 'ball_r', 'foot_l', 'foot_r'].map((n) => boneOf(model, n)).filter((b): b is THREE.Object3D => !!b);
  const tmp = new THREE.Vector3();
  const lowestFoot = () => {
    let m = Infinity;
    for (const f of feet) m = Math.min(m, root.worldToLocal(f.getWorldPosition(tmp)).y);
    return m;
  };
  root.updateMatrixWorld(true);
  const restFoot = (feet.length ? lowestFoot() : 0) - (species.sink ?? 0);
  const baseY = model.position.y - (species.sink ?? 0);
  // Foot planting: a foot on the ground keeps its rest orientation (sole flat on the floor), turned only to the
  // heading the clip gives it, whatever pitch or roll the clip puts in the ankle and toes.
  root.updateMatrixWorld(true);
  const rootRestQ = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const heading = (foot: THREE.Object3D, ball: THREE.Object3D) => {
    const d = root.worldToLocal(ball.getWorldPosition(new THREE.Vector3())).sub(root.worldToLocal(foot.getWorldPosition(new THREE.Vector3())));
    return Math.atan2(d.x, d.z);
  };
  const plant = (['l', 'r'] as const)
    .map((s) => ({ foot: boneOf(model, `foot_${s}`), ball: boneOf(model, `ball_${s}`) }))
    .filter((f): f is { foot: THREE.Object3D; ball: THREE.Object3D } => !!f.foot && !!f.ball)
    .map((f) => ({
      ...f,
      restY: root.worldToLocal(f.foot.getWorldPosition(new THREE.Vector3())).y,
      restHeading: heading(f.foot, f.ball),
      restQ: rootRestQ.clone().multiply(f.foot.getWorldQuaternion(new THREE.Quaternion())),
      toeRest: f.ball.quaternion.clone(),
    }));
  const UP_AXIS = new THREE.Vector3(0, 1, 0);
  const pv = new THREE.Vector3();
  const pq = new THREE.Quaternion();
  const pr = new THREE.Quaternion();
  const ps = new THREE.Quaternion();
  function plantFeet() {
    root.updateMatrixWorld(true);
    root.getWorldQuaternion(pr);
    for (const f of plant) {
      const y = root.worldToLocal(f.foot.getWorldPosition(pv)).y;
      const k = 1 - THREE.MathUtils.smoothstep(y - f.restY, 0.03, 0.12);
      if (k <= 0) continue;
      // target world rotation: root * yaw(heading change) * rest (in root space)
      pq.setFromAxisAngle(UP_AXIS, heading(f.foot, f.ball) - f.restHeading).multiply(f.restQ).premultiply(pr);
      f.foot.getWorldQuaternion(ps).slerp(pq, k);
      f.foot.quaternion.copy(f.foot.parent!.getWorldQuaternion(pq).invert().multiply(ps));
      f.foot.updateMatrixWorld(true);
      f.ball.quaternion.slerp(f.toeRest, k);
      f.ball.updateMatrixWorld(true);
    }
  }
  let lift = 0;
  let grounding = true;
  const restX = model.position.x;
  const restZ = model.position.z;
  const death = createDeathLayer(model, root, species.height);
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
   * both in rest-pose world space (character faces +Z, arms out along +/-X); `offset` is from the bone origin.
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
    const onBack = bone.startsWith('spine') && bodyPts.length > 0;
    if (onBack) {
      // lie flat: turn about the long axis to wherever the weapon is thinnest front to back
      const z0 = z.clone();
      const basis = new THREE.Matrix4();
      const tb = new THREE.Box3();
      let thin = Infinity;
      for (let a = 0; a < 180; a += 10) {
        const zz = z0.clone().applyAxisAngle(y, THREE.MathUtils.degToRad(a));
        tb.copy(box).applyMatrix4(basis.makeBasis(new THREE.Vector3().crossVectors(y, zz), y, zz));
        const d = tb.max.z - tb.min.z;
        if (d < thin - 1e-4) (thin = d), z.copy(zz);
      }
    }
    const x = new THREE.Vector3().crossVectors(y, z);
    const world = new THREE.Matrix4()
      .makeBasis(x, y, z)
      .scale(new THREE.Vector3(k, k, k))
      .setPosition(new THREE.Vector3().setFromMatrixPosition(rest).add(offset.clone().multiplyScalar(species.height / 1.9)));
    if (onBack) {
      // slide along the back axis until the weapon's body side touches the rearmost point under it
      const wb = new THREE.Box3().setFromObject(obj).applyMatrix4(world);
      // body points under the weapon's long axis (seen from behind), between its two ends
      const c = new THREE.Vector3().setFromMatrixPosition(world);
      const ax = new THREE.Vector2(y.x, y.y).normalize();
      const half = (box.max.y - box.min.y) * k * 0.5;
      const band = 0.06 * species.height;
      // back profile: the rearmost point in each slice along the weapon
      const slices = new Array<number>(12).fill(Infinity);
      for (const p of bodyPts) {
        const dx = p.x - c.x;
        const dy = p.y - (wb.min.y + wb.max.y) / 2;
        const along = dx * ax.x + dy * ax.y;
        if (Math.abs(dx * ax.y - dy * ax.x) < band && Math.abs(along) < half) {
          const i = Math.min(11, Math.floor(((along + half) / (2 * half)) * 12));
          slices[i] = Math.min(slices[i], p.z);
        }
      }
      // rest on the typical back surface; a lone bump like a bedroll may sink in slightly rather than hold it off
      const prof = slices.filter((v) => v < Infinity).sort((a, b) => a - b);
      if (prof.length) world.elements[14] += prof[Math.floor(prof.length * 0.3)] + 0.01 * species.height - wb.max.z;
    }
    const local = rest.clone().invert().multiply(world);
    local.decompose(obj.position, obj.quaternion, obj.scale);
    // put the grip inside this character's actual fist, measured in its current pose
    const side = bone === 'hand_r' ? 'r' : bone === 'hand_l' ? 'l' : null;
    const fist = side ? fistCentre(side) : null;
    if (fist) {
      target.updateWorldMatrix(true, false);
      obj.position.copy(target.worldToLocal(fist));
    }
    target.add(obj);
    mounted.push(obj);
    return obj;
  }

  function unmountAll() {
    for (const o of mounted.splice(0)) o.removeFromParent();
  }

  return {
    root,
    outfit,
    height: species.height,
    isPlaceholder,
    play,
    emote,
    oneShot,
    locomote,
    setOverride(name: string | null) {
      if (name && !names.includes(name)) name = null;
      if (name === override) return;
      override = name;
      gait = null;
    },
    has(name: string) {
      return names.includes(name);
    },
    jump(name?: string) {
      const a = action(name && names.includes(name) ? name : clipFor('jump'));
      if (a && !lockAction) startOverlay(a, 1.2, false, 0.05);
    },
    drive(d) {
      Object.assign(drive, d);
    },
    mount,
    unmountAll,
    setStance(s: string | null) {
      if (s === stance) return;
      stance = s;
      gait = null;
    },
    release() {
      if (!lockAction && !holdOverlay) return;
      holdOverlay = false;
      overlayFade = 0.1;
      endOverlay();
    },
    get locked() {
      return lockAction !== null;
    },
    get emoting() {
      return emoteAction !== null;
    },
    update(dt) {
      // a body that has come to rest costs nothing more
      if (death.settled) return;
      strideT += dt;
      stride = 1 + Math.sin(strideT * 0.41 + seedN) * 0.045 + Math.sin(strideT * 0.97 + seedN * 2) * 0.02;
      blend(dt);
      furT += dt;
      for (const f of furs) f.update(furT);
      mixer.update(dt);
      drive.gait = 1 - overlayW;
      drive.swimming = swimming;
      if (!death.active) secondary?.apply(dt, drive);
      if (climbFrame && climbRig) climbRig.apply(climbFrame, climbMove ? 0.6 : 1);
      else if (!death.active) aimRig?.apply(aimFrame, dt);
      if (grounding && !climbFrame && !death.active) plantFeet();
      if (stirrups) {
        // the torso leans over the horse's neck as it goes faster, and gives as the horse moves under it
        root.updateMatrixWorld(true);
        for (const n of ['spine_01', 'spine_02', 'spine_03']) turnInModel(model.getObjectByName(n) ?? null, SIDE_AXIS, stirrups.lean / 3);
        root.updateMatrixWorld(true);
        // hands on the reins, elbows down and a little out
        if (stirrups.handL && stirrups.handR)
          for (const side of ['l', 'r'] as const) {
            const [ua, la, ha] = (['upperarm_', 'lowerarm_', 'hand_'] as const).map((n) => model.getObjectByName(n + side));
            if (!ua || !la || !ha) continue;
            const target = side === 'l' ? stirrups.handL : stirrups.handR;
            ua.getWorldPosition(kneePole).addScaledVector(stirrups.forward, -0.3);
            kneePole.y -= 0.6;
            kneePole.add(kneeSide.copy(target).sub(ua.getWorldPosition(kneeTmp)).setY(0).normalize().multiplyScalar(0.25));
            reach(ua, la, ha, target, kneePole);
          }
        // astride: each leg reaches its stirrup, the knee out and forward round the horse's side
        for (const side of ['l', 'r'] as const) {
          const [thigh, calf, foot] = (['thigh_', 'calf_', 'foot_'] as const).map((n) => model.getObjectByName(n + side));
          if (!thigh || !calf || !foot) continue;
          const target = side === 'l' ? stirrups.l : stirrups.r;
          // the knee goes well out to the side (and a little forward) so the leg wraps the barrel
          kneePole.copy(thigh.getWorldPosition(kneePole)).addScaledVector(stirrups.forward, 0.8).add(kneeSide.copy(target).sub(thigh.getWorldPosition(kneeTmp)).setY(0).normalize().multiplyScalar(1.0));
          reach(thigh, calf, foot, target, kneePole);
          // heels down in the stirrup: the foot tipped toes-up
          root.updateMatrixWorld(true);
          turnInModel(foot, SIDE_AXIS, HEELS_DOWN);
        }
      }

      if (flashT > 0) {
        flashT = Math.max(0, flashT - dt);
        const k = flashT / 0.18;
        for (const m of flashMats) m.emissive.copy(m.userData.baseEmissive).lerp(new THREE.Color('#ff3b2f'), k);
      }
      if (death.active) {
        death.apply(dt, restX, restZ, baseY);
        return;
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
    die(name, blow, rate = 1, from = 0) {
      const clip = clipByName.get(name);
      if (!clip) return;
      aimFrame = null;
      oneShot(name, rate, true, true);
      if (from > 0 && overlay) overlay.time = Math.min(from, clip.duration * 0.6);
      death.start(blow, fallHeading(clip, phaseRig ?? model), lift);
    },
    revive() {
      if (!death.active) return;
      death.stop();
      model.position.x = restX;
      model.position.z = restZ;
      holdOverlay = false;
      endOverlay();
    },
    setGrip() {},
    setGrounding(on: boolean) {
      grounding = on;
    },
    setStirrups(st) {
      stirrups = st;
    },
    setClimb(frame) {
      climbFrame = frame;
      if (!frame) {
        climbMove = null;
        return;
      }
      // with Mixamo clips the whole body climbs; the IK then only pulls hands and feet onto the rock
      const moving = frame.effort > 0.4;
      const a = moving ? climbUpAction : climbHangAction;
      if (!a) return;
      if (moving && climbUpAction) climbUpAction.time = frame.phase * climbUpAction.getClip().duration;
      climbUpAction?.setEffectiveTimeScale(moving ? 0 : 1);
      if (climbMove !== a) {
        gait = null;
        setLoops([[a, 1]]);
        climbMove = a;
      }
    },
    setAim(frame) {
      aimFrame = frame;
    },
    bowPose() {
      return aimRig?.pose() ?? null;
    },
    dispose() {
      mixer.stopAllAction();
      outfit?.dispose();
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
      root.removeFromParent();
    },
  };
}
