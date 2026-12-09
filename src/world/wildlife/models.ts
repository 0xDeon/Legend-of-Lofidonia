import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gltfLoader } from '../../engine/gltf';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/** Which clip plays for each thing an animal does. Names are matched after any "Armature|" prefix. */
export type ClipSet = { idle: string[]; walk: string; run: string; trot?: string; eat?: string; die?: string; hit?: string };

type Spec = {
  url: string;
  /** Real size in metres along `axis` (the model's bind-pose bounding box). */
  size: number;
  axis: 'x' | 'y' | 'z';
  /** Turn so the model faces +z. */
  yaw: number;
  clips: ClipSet;
};

/** Sketchfab animals (credits in docs/models.md). */
export const ANIMALS = {
  hare: { url: '/models/animals/hare/scene.gltf', size: 0.55, axis: 'y', yaw: 0, clips: { idle: ['Idle'], walk: 'walk', run: 'run' } },
  rat: { url: '/models/animals/rat/scene.gltf', size: 0.5, axis: 'z', yaw: 0, clips: { idle: ['idle_A1', 'idle_A2', 'idle_A3'], walk: 'walk_A1', run: 'run_A1' } },
  chipmunk: { url: '/models/animals/chipmunk/scene.gltf', size: 0.36, axis: 'x', yaw: -Math.PI / 2, clips: { idle: ['GltfAnimation 0'], walk: 'GltfAnimation 0', run: 'GltfAnimation 0' } },
  elk: { url: '/models/animals/elk/scene.gltf', size: 2.1, axis: 'y', yaw: 0, clips: { idle: ['Stand_Breathing_01'], walk: 'Walk', run: 'Run', eat: 'Stand_Eating_01', die: 'Death_Stand_R01', hit: 'Hit_Stand_L01' } },
  pigeon: { url: '/models/animals/pigeon/scene.gltf', size: 0.32, axis: 'y', yaw: 0, clips: { idle: ['Animation'], walk: 'Animation', run: 'Animation' } },
  dove: { url: '/models/animals/dove/scene.gltf', size: 0.55, axis: 'x', yaw: 0, clips: { idle: ['Take 001'], walk: 'Take 001', run: 'Take 001' } },
} satisfies Record<string, Spec>;
export type AnimalName = keyof typeof ANIMALS;

/** Streams after the loading screen, like the vegetation. */
const loader = gltfLoader(new THREE.LoadingManager());
const cache = new Map<string, Promise<GLTF>>();

const clipName = (c: THREE.AnimationClip) => c.name.replace(/^.*\|/, '').trim().toLowerCase();

/** A clip with the travel taken out of it, and how far its root went per loop (in that node's units). */
type InPlace = { clip: THREE.AnimationClip; node: string | null; travel: number };
const inPlaceCache = new WeakMap<GLTF, InPlace[]>();

/**
 * Some models walk forward inside their clips (root motion). The game moves the animal itself, so that
 * travel would carry the body ahead and snap it back every loop. Take the steady first-to-last drift out of
 * any position track that has one, keeping the bob and sway, and remember how far it went.
 * Clips named in `keep` (one-shots such as a death, where the body really drops) are left whole.
 */
export function inPlaceClips(clips: THREE.AnimationClip[], keep: string[] = []): InPlace[] {
  return clips.map((clip) => {
    if (keep.some((k) => k.toLowerCase() === clipName(clip))) return { clip, node: null, travel: 0 };
    let node: string | null = null;
    let travel = 0;
    const tracks = clip.tracks.map((t) => {
      if (!t.name.endsWith('.position') || t.times.length < 2) return t;
      const n = t.times.length;
      const d = [0, 1, 2].map((a) => t.values[(n - 1) * 3 + a] - t.values[a]);
      const len = Math.hypot(d[0], d[1], d[2]);
      // a still clip's tiny float noise is not travel
      const span = Math.max(...[0, 1, 2].map((a) => Math.abs(t.values[a]))) + 1e-6;
      if (len < 1e-3 * Math.max(1, span) || len < travel) return t;
      travel = len;
      node = t.name.slice(0, -'.position'.length);
      const c = t.clone();
      const t0 = c.times[0];
      const T = c.times[n - 1] - t0 || 1;
      for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c.values[i * 3 + a] -= (d[a] * (c.times[i] - t0)) / T;
      return c;
    });
    return { clip: travel > 0 ? new THREE.AnimationClip(clip.name, clip.duration, tracks) : clip, node, travel };
  });
}

/** One placed, animated animal. */
export type AnimalRig = {
  object: THREE.Object3D;
  /** Cross-fade to an activity; walk/run take a playback rate. */
  play(what: 'idle' | 'walk' | 'trot' | 'run' | 'eat' | 'die' | 'hit', rate?: number): void;
  /**
   * Advance the animation. With `dist` (metres from the player) far animals animate at a lower rate,
   * and past a distance set by their size they are neither posed nor drawn (unless `cull` is false).
   */
  update(dt: number, dist?: number, cull?: boolean): void;
  /** Ground speed (m/s) a gait clip shows at rate 1, if the model walked forward in it; else null. */
  speedOf(what: 'walk' | 'trot' | 'run' | 'idle' | 'eat' | 'die'): number | null;
};

/** Load (once) and clone an animal, scaled to metres, standing on y=0 and facing +z. */
export async function makeAnimal(name: AnimalName): Promise<AnimalRig> {
  const spec: Spec = ANIMALS[name];
  let p = cache.get(spec.url);
  if (!p) cache.set(spec.url, (p = loader.loadAsync(spec.url)));
  const gltf = await p;
  const model = SkeletonUtils.clone(gltf.scene);
  model.traverse((o) => {
    // skinned meshes are bounded by their bind pose, which animation leaves behind
    o.frustumCulled = false;
    if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true;
  });
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  model.position.set(-centre.x, -box.min.y, -centre.z);
  const turn = new THREE.Group();
  turn.rotation.y = spec.yaw;
  turn.add(model);
  const object = new THREE.Group();
  object.scale.setScalar(spec.size / size[spec.axis]);
  object.add(turn);

  const mixer = new THREE.AnimationMixer(model);
  let clips = inPlaceCache.get(gltf);
  if (!clips) inPlaceCache.set(gltf, (clips = inPlaceClips(gltf.animations, [spec.clips.die, spec.clips.hit].filter((n): n is string => !!n))));
  const list = clips;
  const pick = (n: string) => list.find((c) => clipName(c.clip) === n.toLowerCase()) ?? list[0];
  const find = (n: string) => pick(n).clip;
  object.updateMatrixWorld(true);
  const ws = new THREE.Vector3();
  /** Metres per second the clip's feet cover at rate 1 (from the travel taken out of it), or null. */
  const naturalSpeed = (n: string): number | null => {
    const c = pick(n);
    if (!c.node || !c.travel) return null;
    const bone = model.getObjectByName(c.node);
    const scale = bone?.parent ? bone.parent.getWorldScale(ws).x : object.scale.x;
    return (c.travel * scale) / Math.max(0.05, c.clip.duration);
  };
  const actions = new Map<string, THREE.AnimationAction>();
  const action = (n: string) => {
    let a = actions.get(n);
    if (!a) actions.set(n, (a = mixer.clipAction(find(n))));
    return a;
  };
  let current: THREE.AnimationAction | null = null;
  let currentKey = '';
  let pending = 0;
  let tick = Math.floor(Math.random() * 4);
  mixer.timeScale = 0.9 + Math.random() * 0.2;
  return {
    object,
    speedOf(what) {
      const c = spec.clips;
      const key = what === 'idle' ? c.idle[0] : what === 'eat' ? (c.eat ?? c.idle[0]) : what === 'trot' ? (c.trot ?? c.walk) : what === 'die' ? (c.die ?? c.idle[0]) : c[what];
      return naturalSpeed(key);
    },
    play(what, rate = 1) {
      const c = spec.clips;
      if (what === 'idle' && c.idle.includes(currentKey)) return;
      if (currentKey === 'die') {
        if (what === 'die') return;
        // back from the dead (a new animal in this one's place): start clean
        mixer.stopAllAction();
        current = null;
        currentKey = '';
      }
      if (what === 'hit') {
        // a flinch, once; whatever plays next fades in over it
        if (!c.hit) return;
        const h = action(c.hit);
        h.reset().setLoop(THREE.LoopOnce, 1).play();
        if (current && current !== h) current.crossFadeTo(h, 0.08, false);
        current = h;
        currentKey = 'hit';
        return;
      }
      if (what === 'die') {
        // play once and hold the last frame; models without a death clip wind down where they are
        const d = c.die ? action(c.die) : null;
        if (d) {
          d.reset().setLoop(THREE.LoopOnce, 1).play();
          d.clampWhenFinished = true;
          if (current && current !== d) current.crossFadeTo(d, 0.15, false);
          current = d;
        } else current?.halt(0.35);
        currentKey = 'die';
        return;
      }
      const key = what === 'idle' ? c.idle[Math.floor(Math.random() * c.idle.length)] : what === 'eat' ? (c.eat ?? c.idle[0]) : what === 'trot' ? (c.trot ?? c.walk) : c[what];
      const next = action(key);
      next.timeScale = rate;
      if (key === currentKey) return;
      currentKey = key;
      next.reset().play();
      if (current && current !== next) current.crossFadeTo(next, 0.25, false);
      current = next;
    },
    update(dt, dist = 0, cull = true) {
      pending = Math.min(1, pending + dt);
      const shown = !cull || dist < Math.max(45, spec.size * 70);
      turn.visible = shown;
      if (!shown) return;
      const every = dist < 25 ? 1 : dist < 60 ? 2 : 4;
      if (++tick % every) return;
      mixer.update(pending);
      pending = 0;
    },
  };
}
