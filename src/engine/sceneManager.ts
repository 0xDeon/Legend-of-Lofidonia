import * as THREE from 'three';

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
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    container.innerHTML =
      '<p class="no-webgl">Lophidonia needs WebGL. Turn on hardware acceleration in your browser settings, or try another browser.</p>';
    return { setView: (v) => v.dispose() };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  let view: GameView | null = null;
  const clock = new THREE.Clock();

  function resize() {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    if (view) {
      view.camera.aspect = w / h;
      view.camera.updateProjectionMatrix();
      view.resize?.(w, h);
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
      resize();
    },
  };
}
