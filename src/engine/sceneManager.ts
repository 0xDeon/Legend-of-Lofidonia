import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createPost, type Post } from './post';
import { onQualityChange, quality } from './quality';

export interface GameView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update(dt: number, t: number): void;
  /** Settles once the view has what it needs to be shown (the game: its sky). */
  ready?: Promise<unknown>;
  resize?(width: number, height: number): void;
  dispose(): void;
}

export type App = { setView(v: GameView): void; prepare(): Promise<void>; ready(): Promise<unknown> };

export function createApp(container: HTMLElement): App {
  // post-processing (occlusion, bloom, grading) unless turned off with ?post=0
  const usePost = new URLSearchParams(location.search).get('post') !== '0' && quality().post;
  // WebGPU where the browser has it, WebGL 2 otherwise (?webgl=1 forces it)
  const forceWebGL = new URLSearchParams(location.search).get('webgl') === '1';
  const MSAA = quality().msaa;
  const renderer = new THREE.WebGPURenderer({ antialias: MSAA > 1, samples: MSAA, alpha: true, powerPreference: 'high-performance', forceWebGL });
  let opaque = false;
  const setOpaque = (on: boolean) => {
    const device = (renderer.backend as unknown as { device?: object }).device;
    type Ctx = { getConfiguration(): object | null; configure(c: object): void };
    const ctx = device && (renderer.domElement.getContext('webgpu') as unknown as Ctx | null);
    if (on === opaque) return;
    opaque = on;
    if (!ctx) return;
    const cfg = ctx.getConfiguration();
    if (cfg) ctx.configure({ ...cfg, alphaMode: on ? 'opaque' : 'premultiplied' });
  };
  const ready = renderer.init().catch(() => {
    container.innerHTML =
      '<p class="no-webgl">Lophidonia needs WebGPU or WebGL 2. Turn on hardware acceleration in your browser settings, or try another browser.</p>';
    throw new Error('no GPU backend');
  });
  // Dynamic resolution: start sharp, drop render scale when frames run long, climb back when there is headroom.
  // the top of the range is the quality setting's render scale; the floor is the screen's native
  // resolution (below it the picture goes soft), unless the render scale itself is set below native
  const dpr = Math.max(1, window.devicePixelRatio);
  let maxRatio = Math.max(0.5, dpr * quality().renderScale);
  let minRatio = Math.min(dpr, maxRatio);
  let ratio = Math.min(maxRatio, dpr);
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);
  const post: Post | null = usePost ? createPost(renderer, MSAA) : null;
  if (import.meta.env.DEV && post) Object.assign(window, { __post: post.settings });
  let envMap: THREE.Texture | null = null;
  void ready.then(() => {
    envMap = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    if (view && !view.scene.environment) view.scene.environment = envMap;
  });

  let view: GameView | null = null;
  const clock = new THREE.Timer();
  clock.connect(document);

  /**
   * three.js refreshes the world matrix of every object in the scene each frame, hidden ones included:
   * thousands of bones in parked wildlife, far prop cells, pooled effects. Walk only what will be drawn;
   * a hidden object catches up the frame it is shown (and getWorldPosition updates on demand meanwhile).
   */
  function updateVisible(o: THREE.Object3D, parentMoved: boolean) {
    if (o.matrixAutoUpdate) o.updateMatrix();
    if (o.matrixWorldNeedsUpdate || parentMoved) {
      if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
      else o.matrixWorld.copy(o.matrix);
      o.matrixWorldNeedsUpdate = false;
      parentMoved = true;
      // a skinned mesh bound in 'attached' mode keeps the inverse of its world matrix (three.js does this
      // in SkinnedMesh.updateMatrixWorld, which this walk replaces); without it the body is drawn offset
      const sk = o as THREE.SkinnedMesh;
      if (sk.isSkinnedMesh && sk.bindMode === 'attached') sk.bindMatrixInverse.copy(sk.matrixWorld).invert();
    }
    const kids = o.children;
    for (let i = 0; i < kids.length; i++) if (kids[i].visible) updateVisible(kids[i], parentMoved);
  }

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    post?.setSize(w, h, ratio);
    if (view) {
      view.camera.aspect = w / h;
      view.resize?.(w, h);
      view.camera.updateProjectionMatrix();
    }
  }
  window.addEventListener('resize', resize);

  // Frame pacing: median frame time per second. Holding the display rate (vsync) counts as headroom.
  // A climb that causes drops sets a ceiling so the scale does not oscillate.
  let samples: number[] = [];
  let calm = 0;
  let ceiling = maxRatio;
  onQualityChange((q) => {
    maxRatio = Math.max(0.5, dpr * q.renderScale);
    minRatio = Math.min(dpr, maxRatio);
    ceiling = maxRatio;
    ratio = Math.min(maxRatio, Math.max(minRatio, ratio));
    renderer.setPixelRatio(ratio);
    post?.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight, ratio);
  });
  let raisedAt = -100;
  let warmUntil = 0;
  let refresh = 1000 / 60;
  function adapt(raw: number, now: number) {
    if (now < warmUntil) return;
    samples.push(raw * 1000);
    if (samples.length < 45) return;
    samples.sort((a, b) => a - b);
    const ms = samples[Math.floor(samples.length * 0.5)];
    const slow = samples[Math.floor(samples.length * 0.9)];
    refresh = Math.min(refresh, samples[0] * 0.98 + refresh * 0.02);
    samples = [];
    let next = ratio;
    if (ms > Math.max(20, refresh * 1.25) || slow > 34 || (slow > refresh * 1.6 && ratio > minRatio)) {
      if (now - raisedAt < 2.5) ceiling = Math.max(minRatio, ratio - 0.1);
      next = Math.max(minRatio, ratio - (ms > 33 ? 0.2 : 0.1));
      calm = 0;
    } else if (ms < refresh * 1.12 && slow < refresh * 1.3 && ++calm >= 3 && ratio < ceiling - 0.01) {
      next = Math.min(ceiling, ratio + 0.1);
      raisedAt = now;
      calm = 0;
    }
    if (Math.abs(next - ratio) > 0.01) {
      ratio = next;
      renderer.setPixelRatio(ratio);
      post?.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight, ratio);
    }
  }

  void renderer.setAnimationLoop(() => {
    clock.update();
    const raw = clock.getDelta();
    const dt = Math.min(raw, 0.1);
    if (!view) return;
    if (!document.hidden && raw < 0.5) adapt(raw, clock.getElapsed());
    const t0 = performance.now();
    view.update(dt, clock.getElapsed());
    const t1 = performance.now();
    view.scene.matrixWorldAutoUpdate = false;
    view.scene.matrixAutoUpdate = false;
    updateVisible(view.scene, false);
    const t2 = performance.now();
    // the sky can arrive after prepare()
    if (!!view.scene.background !== opaque) setOpaque(!!view.scene.background);
    if (post) post.render(view.scene, view.camera);
    else renderer.render(view.scene, view.camera);
    if (import.meta.env.DEV) stats.push([t1 - t0, t2 - t1, performance.now() - t2, raw * 1000]);
  });
  const stats: number[][] = [];
  if (import.meta.env.DEV)
    Object.assign(window, {
      /** median ms of: game update, matrix walk, render submit, whole frame; plus draw calls and triangles */
      __frame: () => {
        const med = (i: number) => stats.map((s) => s[i]).sort((a, b) => a - b)[stats.length >> 1]?.toFixed(1);
        const out = { update: med(0), matrices: med(1), render: med(2), frame: med(3), calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles, ratio, backend: (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2' };
        stats.length = 0;
        return out;
      },
    });

  return {
    setView(v) {
      view?.dispose();
      view = v;
      warmUntil = clock.getElapsed() + 6;
      samples = [];
      if (!v.scene.environment && envMap) v.scene.environment = envMap;
      resize();
    },
    /** Compile every shader in the current view and draw a few frames, so nothing pops in later. */
    ready() {
      return view?.ready?.catch(() => {}) ?? Promise.resolve();
    },
    async prepare() {
      await ready;
      if (!view) return;
      const v = view;
      // a view with its own sky is opaque: otherwise pixels that keep some alpha (leaf edges when there
      // is no MSAA or post pass) let the page behind the canvas show through as a bright fringe
      setOpaque(!!v.scene.background);
      const hidden: THREE.Object3D[] = [];
      v.scene.traverse((o) => {
        if (!o.visible && !(o as THREE.Light).isLight) {
          hidden.push(o);
          o.visible = true;
        }
      });
      try {
        await renderer.compileAsync(v.scene, v.camera);
      } catch {
        renderer.compile(v.scene, v.camera);
      }
      renderer.render(v.scene, v.camera);
      for (const o of hidden) o.visible = false;
      for (let i = 0; i < 3; i++) {
        v.update(1 / 60, clock.getElapsed());
        renderer.render(v.scene, v.camera);
        await new Promise((r) => requestAnimationFrame(r));
      }
      warmUntil = clock.getElapsed() + 4;
      samples = [];
    },
  };
}
