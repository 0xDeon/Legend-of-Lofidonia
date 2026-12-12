import * as THREE from 'three/webgpu';

const SENS_LOCKED = 0.0024;
const SENS_DRAG = 0.005;
const PITCH_MIN = -0.35;
const PITCH_MAX = 1.2;
const BASE_FOV = 55;
const STICK_YAW = 3.2;
const STICK_PITCH = 2.0;
/** Hero height the framing is tuned for (Lofi); other heroes scale the boom and look height by theirs over this. */
export const FRAMED_HEIGHT = 1.95;

/**
 * Third-person orbit camera.
 * Click the world to capture the mouse (pointer lock); move the mouse to look. Without lock,
 * dragging with any button also rotates. Wheel zooms. The camera never dips under terrain.
 */
export function createThirdPersonCamera(camera: THREE.PerspectiveCamera, canvas: HTMLElement, groundAt: (x: number, z: number) => number, heroHeight = FRAMED_HEIGHT) {
  const k = heroHeight / FRAMED_HEIGHT;
  let yaw = 0;
  let pitch = 0.3;
  // framed for people about 1.8 m tall
  let dist = 5.2;
  let targetDist = 5.2;
  let dragging = false;
  let first = true;
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const smoothLook = new THREE.Vector3();

  const locked = () => document.pointerLockElement === canvas;
  const rotate = (dx: number, dy: number, sens: number) => {
    yaw -= dx * sens;
    pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch + dy * sens));
  };
  const onMove = (e: MouseEvent) => {
    if (locked()) rotate(e.movementX, e.movementY, SENS_LOCKED);
    else if (dragging) rotate(e.movementX, e.movementY, SENS_DRAG);
  };
  const onDown = (e: MouseEvent) => {
    dragging = true;
    if (!locked()) {
      const req = canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      req?.catch?.(() => {});
    }
    e.preventDefault();
  };
  const onUp = () => (dragging = false);
  const onWheel = (e: WheelEvent) => {
    targetDist = Math.min(12, Math.max(2.4, targetDist + Math.sign(e.deltaY) * 0.7));
    e.preventDefault();
  };
  const onContext = (e: Event) => e.preventDefault();
  const onLockChange = () => document.body.classList.toggle('is-mouse-locked', locked());

  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('contextmenu', onContext);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('mousemove', onMove);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  document.addEventListener('pointerlockchange', onLockChange);

  /** Shorten the boom if terrain sits between the target and the desired camera spot. */
  function clearDistance(from: THREE.Vector3, dirX: number, dirY: number, dirZ: number, max: number) {
    const steps = 12;
    for (let i = 1; i <= steps; i++) {
      const d = (max * i) / steps;
      const px = from.x + dirX * d;
      const py = from.y + dirY * d;
      const pz = from.z + dirZ * d;
      if (py < groundAt(px, pz) + 0.35) return Math.max(1.2, (max * (i - 1)) / steps);
    }
    return max;
  }

  let devCam: number[] | null = null;
  if (import.meta.env.DEV) {
    const q = new URLSearchParams(location.search);
    devCam = q.get('cam')?.split(',').map(Number) ?? null;
    if (q.get('yaw')) yaw = Number(q.get('yaw'));
    if (q.get('pitch')) pitch = Number(q.get('pitch'));
    if (q.get('dist')) dist = targetDist = Number(q.get('dist'));
  }
  let shakeAmt = 0;
  let aiming = false;
  let aimK = 0;
  return {
    get yaw() {
      return yaw;
    },
    /** Right stick, -1..1 per axis: turn at up to STICK_YAW / STICK_PITCH rad/s. */
    stick(x: number, y: number, dt: number) {
      yaw -= x * STICK_YAW * dt;
      pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, pitch + y * STICK_PITCH * dt));
    },
    /** Step the boom between near, middle and far. */
    cycleZoom() {
      targetDist = targetDist < 4 ? 5.2 : targetDist < 7.5 ? 8.5 : 3.2;
    },
    /** Aiming a bow: close in over the right shoulder. */
    setAim(on: boolean) {
      aiming = on;
    },
    /** Lock-on: swing the boom round toward yaw `want` (rad). */
    face(want: number, dt: number) {
      yaw += Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw)) * Math.min(1, dt * 5);
    },
    shake(amount: number) {
      shakeAmt = Math.max(shakeAmt, amount);
    },
    update(target: THREE.Vector3, dt: number, sprint01 = 0) {
      aimK += ((aiming ? 1 : 0) - aimK) * Math.min(1, dt * 9);
      // over the right shoulder: shift the look point right and a little up, and close in
      look.set(target.x + Math.cos(yaw) * 1.05 * k * aimK, target.y + (1.35 + 0.3 * aimK) * k, target.z - Math.sin(yaw) * 1.05 * k * aimK);
      if (first) smoothLook.copy(look);
      smoothLook.lerp(look, Math.min(1, dt * 14));

      dist += (targetDist + (2.7 - targetDist) * aimK - dist) * Math.min(1, dt * 8);
      const dx = Math.sin(yaw) * Math.cos(pitch);
      const dy = Math.sin(pitch);
      const dz = Math.cos(yaw) * Math.cos(pitch);
      const d = clearDistance(smoothLook, dx, dy, dz, dist * k);
      const want = new THREE.Vector3(smoothLook.x + dx * d, smoothLook.y + dy * d, smoothLook.z + dz * d);
      want.y = Math.max(want.y, groundAt(want.x, want.z) + 0.4);

      if (first) {
        pos.copy(want);
        first = false;
      } else pos.lerp(want, Math.min(1, dt * 18));
      camera.position.copy(pos);
      camera.lookAt(smoothLook);
      if (shakeAmt > 0.001) {
        camera.rotation.x += (Math.random() - 0.5) * shakeAmt * 0.06;
        camera.rotation.y += (Math.random() - 0.5) * shakeAmt * 0.06;
        shakeAmt *= Math.exp(-dt * 9);
      }

      if (devCam) {
        const [x, z, y, lx, lz, ly] = devCam;
        camera.position.set(x, groundAt(x, z) + y, z);
        camera.lookAt(lx, groundAt(lx, lz) + ly, lz);
      }
      const fov = BASE_FOV + Math.max(0, sprint01 - 0.6) * 18;
      if (Math.abs(camera.fov - fov) > 0.05) {
        camera.fov += (fov - camera.fov) * Math.min(1, dt * 5);
        camera.updateProjectionMatrix();
      }
    },
    dispose() {
      if (locked()) document.exitPointerLock();
      document.body.classList.remove('is-mouse-locked');
      canvas.removeEventListener('mousedown', onDown);
      canvas.removeEventListener('contextmenu', onContext);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('mousemove', onMove);
      canvas.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerlockchange', onLockChange);
    },
  };
}
