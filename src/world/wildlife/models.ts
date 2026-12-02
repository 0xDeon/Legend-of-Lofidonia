import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

/** Which clip plays for each thing an animal does. Names are matched after any "Armature|" prefix. */
export type ClipSet = { idle: string[]; walk: string; run: string; trot?: string; eat?: string; die?: string };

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
  elk: { url: '/models/animals/elk/scene.gltf', size: 2.1, axis: 'y', yaw: 0, clips: { idle: ['Stand_Breathing_01'], walk: 'Walk', run: 'Run', eat: 'Stand_Eating_01', die: 'Death_Stand_R01' } },
  // the riding mount: the elk's body and gaits (antlers taken off by the stables)
  horse: { url: '/models/animals/elk/scene.gltf', size: 2.1, axis: 'y', yaw: 0, clips: { idle: ['Stand_Breathing_01'], walk: 'Walk', trot: 'Trot', run: 'Sprint', eat: 'Stand_Eating_01', die: 'Death_Stand_R01' } },
  pigeon: { url: '/models/animals/pigeon/scene.gltf', size: 0.32, axis: 'y', yaw: 0, clips: { idle: ['Animation'], walk: 'Animation', run: 'Animation' } },
  dove: { url: '/models/animals/dove/scene.gltf', size: 0.55, axis: 'x', yaw: 0, clips: { idle: ['Take 001'], walk: 'Take 001', run: 'Take 001' } },
} satisfies Record<string, Spec>;
export type AnimalName = keyof typeof ANIMALS;

/** Streams after the loading screen, like the vegetation. */
const loader = new GLTFLoader(new THREE.LoadingManager());
const cache = new Map<string, Promise<GLTF>>();

const clipName = (c: THREE.AnimationClip) => c.name.replace(/^.*\|/, '').trim().toLowerCase();

/** One placed, animated animal. */
export type AnimalRig = {
  object: THREE.Object3D;
  /** Cross-fade to an activity; walk/run take a playback rate. */
  play(what: 'idle' | 'walk' | 'trot' | 'run' | 'eat' | 'die', rate?: number): void;
  /**
   * Advance the animation. With `dist` (metres from the player) far animals animate at a lower rate,
   * and past a distance set by their size they are neither posed nor drawn (unless `cull` is false).
   */
  update(dt: number, dist?: number, cull?: boolean): void;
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
  const find = (n: string) => gltf.animations.find((c) => clipName(c) === n.toLowerCase()) ?? gltf.animations[0];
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
    play(what, rate = 1) {
      const c = spec.clips;
      if (what === 'idle' && c.idle.includes(currentKey)) return;
      if (what === 'die') {
        // play once and hold the last frame; models without a death clip just stop
        const d = c.die ? action(c.die) : null;
        if (d) {
          d.reset().setLoop(THREE.LoopOnce, 1).play();
          d.clampWhenFinished = true;
          if (current && current !== d) current.crossFadeTo(d, 0.15, false);
        } else current?.stop();
        current = d;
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
