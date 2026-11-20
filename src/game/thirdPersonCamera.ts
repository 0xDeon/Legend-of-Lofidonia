import * as THREE from 'three';

/** Orbit camera behind a target. Mouse look via pointer lock (click) or drag; wheel zooms. */
export function createThirdPersonCamera(camera: THREE.PerspectiveCamera, canvas: HTMLElement, groundAt: (x: number, z: number) => number) {
  let yaw = 0;
  let pitch = 0.32;
  let dist = 7.5;
  let dragging = false;
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  let first = true;

  const rotate = (dx: number, dy: number) => {
    yaw -= dx * 0.0032;
    pitch = Math.min(1.25, Math.max(-0.15, pitch + dy * 0.0028));
  };
  const onMove = (e: MouseEvent) => {
    if (document.pointerLockElement === canvas) rotate(e.movementX, e.movementY);
    else if (dragging) rotate(e.movementX, e.movementY);
  };
  const onDown = (e: MouseEvent) => {
    dragging = true;
    if (e.button === 0 && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {});
  };
  const onUp = () => (dragging = false);
  const onWheel = (e: WheelEvent) => {
    dist = Math.min(16, Math.max(3.5, dist + Math.sign(e.deltaY) * 0.8));
    e.preventDefault();
  };
  canvas.addEventListener('mousedown', onDown);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('mousemove', onMove);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  return {
    get yaw() {
      return yaw;
    },
    update(target: THREE.Vector3, dt: number) {
      look.set(target.x, target.y + 1.6, target.z);
      const want = new THREE.Vector3(
        look.x + Math.sin(yaw) * Math.cos(pitch) * dist,
        look.y + Math.sin(pitch) * dist,
        look.z + Math.cos(yaw) * Math.cos(pitch) * dist,
      );
      want.y = Math.max(want.y, groundAt(want.x, want.z) + 0.6);
      if (first) {
        pos.copy(want);
        first = false;
      } else pos.lerp(want, Math.min(1, dt * 10));
      camera.position.copy(pos);
      camera.lookAt(look);
    },
    dispose() {
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      canvas.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('wheel', onWheel);
    },
  };
}
