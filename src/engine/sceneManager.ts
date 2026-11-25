import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface GameView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update(dt: number, t: number): void;
  resize?(width: number, height: number): void;
  dispose(): void;
}

export type App = { setView(v: GameView): void; prepare(): Promise<void> };

export function createApp(container: HTMLElement): App {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    container.innerHTML =
      '<p class="no-webgl">Lophidonia needs WebGL. Turn on hardware acceleration in your browser settings, or try another browser.</p>';
    return { setView: (v) => v.dispose(), prepare: async () => {} };
  }
  // Dynamic resolution: start sharp, drop render scale when frames run long, climb back when there is headroom.
  const maxRatio = Math.max(Math.min(Math.max(window.devicePixelRatio, 1) * 1.25, 2), Math.max(1, window.devicePixelRatio));
  // never render below the screen's native resolution (that is what made the picture look soft)
  const minRatio = Math.max(1, window.devicePixelRatio);
  let ratio = Math.min(maxRatio, Math.max(window.devicePixelRatio, 1));
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envMap = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;

  let view: GameView | null = null;
  const clock = new THREE.Clock();

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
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
    if (ms > Math.max(20, refresh * 1.25) || slow > 34) {
      if (now - raisedAt < 2.5) ceiling = Math.max(minRatio, ratio - 0.1);
      next = Math.max(minRatio, ratio - (ms > 33 ? 0.2 : 0.1));
      calm = 0;
    } else if (ms < refresh * 1.12 && ++calm >= 3 && ratio < ceiling - 0.01) {
      next = Math.min(ceiling, ratio + 0.1);
      raisedAt = now;
      calm = 0;
    }
    if (Math.abs(next - ratio) > 0.01) {
      ratio = next;
      renderer.setPixelRatio(ratio);
    }
  }

  renderer.setAnimationLoop(() => {
    const raw = clock.getDelta();
    const dt = Math.min(raw, 0.1);
    if (!view) return;
    if (!document.hidden && raw < 0.5) adapt(raw, clock.elapsedTime);
    view.update(dt, clock.elapsedTime);
    renderer.render(view.scene, view.camera);
  });

  return {
    setView(v) {
      view?.dispose();
      view = v;
      warmUntil = clock.elapsedTime + 6;
      samples = [];
      if (!v.scene.environment) v.scene.environment = envMap;
      resize();
    },
    /** Compile every shader in the current view and draw a few frames, so nothing pops in later. */
    async prepare() {
      if (!view) return;
      const v = view;
      try {
        await renderer.compileAsync(v.scene, v.camera);
      } catch {
        renderer.compile(v.scene, v.camera);
      }
      for (let i = 0; i < 3; i++) {
        v.update(1 / 60, clock.elapsedTime);
        renderer.render(v.scene, v.camera);
        await new Promise((r) => requestAnimationFrame(r));
      }
      warmUntil = clock.elapsedTime + 4;
      samples = [];
    },
  };
}
