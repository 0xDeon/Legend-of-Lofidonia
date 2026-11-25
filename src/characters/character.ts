import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Skin, Species } from '../data/types';
import { addShellFur } from './fur';
import { applyToon } from './toon';
import { createSecondaryMotion, faceForward, gaitWeights, type Drive } from './motion';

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
  oneShot(name: string, rate?: number, lock?: boolean): number;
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
  /** Close a hand into a fist around a held weapon (the animation clips leave fingers open). */
  setGrip(side: 'l' | 'r', on: boolean): void;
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

  const mixer = new THREE.AnimationMixer(model);
  // Heroes built on the Universal Base Character ship without clips and share the animation library.
  let clips = gltf.animations;
  if (!clips.length) {
    const lib = await load(ANIM_LIBRARY_URL);
    const libPelvis = lib.scene.getObjectByName('pelvis');
    const ownPelvis = gltf.scene.getObjectByName('pelvis');
    const ratio = libPelvis && ownPelvis ? ownPelvis.position.length() / libPelvis.position.length() : 1;
    const [emotes, moves, combat] = await Promise.all([
      load(EMOTE_LIBRARY_URL).catch(() => null),
      load(MOVES_LIBRARY_URL).catch(() => null),
      load(COMBAT_LIBRARY_URL).catch(() => null),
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
      cached = [...lib.animations, ...(emotes?.animations ?? []), ...(moves?.animations ?? []), ...(combat?.animations ?? [])].map((c) =>
        faceForward(retargetClip(c, ratio), parentQ, restQ),
      );
      retargetCache.set(key, cached);
    }
    clips = cached;
  }
  const names = clips.map((a) => a.name);
  const clipByName = new Map(clips.map((c) => [c.name, c]));
  const action = (name: string | null) => {
    const c = name ? clipByName.get(name) : undefined;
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
  function startOverlay(a: THREE.AnimationAction, rate: number, lock: boolean, fade = 0.08, cancelOnMove = false) {
    overlayCancels = cancelOnMove;
    if (overlay && overlay !== a) overlay.stop();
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
  function endOverlay() {
    overlayOn = false;
    lockAction = null;
    emoteAction = null;
  }

  function play(kind: ClipKind, rate = 1) {
    if (lockAction) return;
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

  /** Continuous gait: idle, walk and run blended by speed with strides kept in step. */
  function locomote(speed: number, walkRef: number, runRef: number) {
    if (lockAction) return;
    const g = { idle: action(clipFor('idle')), walk: action(clipFor('walk')), run: action(clipFor('run')) };
    const w = gaitWeights(speed, walkRef, runRef);
    const fresh = !gait || gait.walk !== g.walk || gait.run !== g.run;
    gait = g;
    setLoops([[g.idle, w.idle], [g.walk, w.walk], [g.run, w.run]]);
    if (g.walk && g.run) {
      const wd = g.walk.getClip().duration;
      const rd = g.run.getClip().duration;
      if (fresh) g.run.time = (g.walk.time / wd) * rd;
      // one shared stride phase: cycles per second blended from each clip's natural pace
      const walkRate = THREE.MathUtils.clamp(speed / walkRef, 0.55, 1.5) / wd;
      const runRate = THREE.MathUtils.clamp(speed / runRef, 0.75, 1.35) / rd;
      const sum = w.walk + w.run || 1;
      const phase = ((w.walk * walkRate + w.run * runRate) / sum) * stride;
      g.walk.timeScale = phase * wd;
      g.run.timeScale = phase * rd;
    }
    if (g.idle) g.idle.timeScale = 1;
    // stop an emote or fidget when we start moving
    if (speed > 0.6 && overlayOn && overlayCancels) endOverlay();
    if (speed < 0.25 && !overlayOn) {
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
  function oneShot(name: string, rate = 1, lock = true): number {
    const a = action(name);
    if (!a) return 0;
    startOverlay(a, rate, lock);
    emoteAction = null;
    return a.getClip().duration / rate;
  }

  mixer.addEventListener('finished', (e) => {
    if (e.action === overlay) endOverlay();
  });

  function blend(dt: number) {
    const fadeK = Math.min(1, dt / Math.max(0.04, overlayFade));
    overlayW += ((overlayOn ? 1 : 0) - overlayW) * Math.min(1, fadeK * 2.5);
    if (overlay) {
      overlay.setEffectiveWeight(overlayW);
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

  // Palm centres in rest pose: the middle of every vertex that rides the hand or its fingers, so a held
  // weapon goes through this character's own fist whatever its hand proportions.
  const palm: Record<string, THREE.Vector3> = {};
  model.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (!sm.isSkinnedMesh) return;
    const pos = sm.geometry.getAttribute('position');
    const si = sm.geometry.getAttribute('skinIndex');
    const sw = sm.geometry.getAttribute('skinWeight');
    if (!pos || !si || !sw) return;
    const bones = sm.skeleton.bones;
    const sideOf = bones.map((b) => (/^(hand|index|middle|ring|pinky|thumb)_.*_?([lr])$/.test(b.name) ? b.name.slice(-1) : ''));
    const acc: Record<string, { v: THREE.Vector3; n: number }> = { l: { v: new THREE.Vector3(), n: 0 }, r: { v: new THREE.Vector3(), n: 0 } };
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      let best = 0;
      let bi = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > best) (best = sw.getComponent(i, k)), (bi = si.getComponent(i, k));
      const side = bi >= 0 ? sideOf[bi] : '';
      if (!side) continue;
      acc[side].v.add(v.fromBufferAttribute(pos, i).applyMatrix4(sm.matrixWorld));
      acc[side].n++;
    }
    for (const side of ['l', 'r']) if (acc[side].n > 20) palm[`hand_${side}`] = acc[side].v.divideScalar(acc[side].n);
  });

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
    const x = new THREE.Vector3().crossVectors(y, z);
    const world = new THREE.Matrix4()
      .makeBasis(x, y, z)
      .scale(new THREE.Vector3(k, k, k))
      .setPosition(palm[bone] ? palm[bone].clone() : new THREE.Vector3().setFromMatrixPosition(rest).add(offset.clone().multiplyScalar(species.height / 1.9)));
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
    get locked() {
      return lockAction !== null;
    },
    get emoting() {
      return emoteAction !== null;
    },
    update(dt) {
      strideT += dt;
      stride = 1 + Math.sin(strideT * 0.41 + seedN) * 0.045 + Math.sin(strideT * 0.97 + seedN * 2) * 0.02;
      blend(dt);
      furT += dt;
      for (const f of furs) f.update(furT);
      mixer.update(dt);
      secondary?.apply(dt, drive);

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
    setGrip() {},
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
