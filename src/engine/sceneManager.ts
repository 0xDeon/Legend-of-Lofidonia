import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface GameView {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  update(dt: number, t: number): void;
  resize?(width: number, height: number): void;
  dispose(): void;
}

export function createApp(container: HTMLElement): { setView(v: GameView): void } {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    container.innerHTML =
      '<p class="no-webgl">Lophidonia needs WebGL. Turn on hardware acceleration in your browser settings, or try another browser.</p>';
    return { setView: (v) => v.dispose() };
  }
  // Supersample on low-DPI screens so 1080p monitors render at ~1440p+ internally.
  renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio, 1) * 1.5, 2.5));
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

  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    if (!view) return;
    view.update(dt, clock.elapsedTime);
    renderer.render(view.scene, view.camera);
  });

  return {
    setView(v) {
      view?.dispose();
      view = v;
      if (!v.scene.environment) v.scene.environment = envMap;
      resize();
    },
  };
}
