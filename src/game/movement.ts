export type Input = { forward: boolean; back: boolean; left: boolean; right: boolean; sprint: boolean; jump: boolean };
export type PlayerState = { x: number; y: number; z: number; vy: number; yaw: number; speed: number; grounded: boolean };

export const WALK_SPEED = 4.5;
export const RUN_SPEED = 9;
const JUMP_SPEED = 7.5;
const GRAVITY = 22;

/** Unit move direction on the XZ plane, relative to a camera looking along -Z at yaw 0. */
export function moveDirection(input: Input, cameraYaw: number): { x: number; z: number } {
  const f = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
  const r = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (f === 0 && r === 0) return { x: 0, z: 0 };
  const s = Math.sin(cameraYaw);
  const c = Math.cos(cameraYaw);
  const x = -s * f + c * r;
  const z = -c * f - s * r;
  const len = Math.hypot(x, z);
  return { x: x / len, z: z / len };
}

export function lerpAngle(a: number, b: number, t: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function stepPlayer(
  s: PlayerState,
  input: Input,
  cameraYaw: number,
  dt: number,
  heightAt: (x: number, z: number) => number,
  bound: number,
): PlayerState {
  const dir = moveDirection(input, cameraYaw);
  const moving = dir.x !== 0 || dir.z !== 0;
  const target = moving ? (input.sprint ? RUN_SPEED : WALK_SPEED) : 0;
  const speed = s.speed + (target - s.speed) * Math.min(1, dt * 10);
  const yaw = moving ? lerpAngle(s.yaw, Math.atan2(dir.x, dir.z), Math.min(1, dt * 12)) : s.yaw;
  const mx = moving ? dir.x : Math.sin(yaw);
  const mz = moving ? dir.z : Math.cos(yaw);
  const x = Math.max(-bound, Math.min(bound, s.x + mx * speed * dt));
  const z = Math.max(-bound, Math.min(bound, s.z + mz * speed * dt));
  const ground = heightAt(x, z);

  let { y, vy, grounded } = s;
  if (grounded && input.jump) {
    vy = JUMP_SPEED;
    grounded = false;
  }
  if (grounded) {
    y = ground;
    vy = 0;
  } else {
    vy -= GRAVITY * dt;
    y += vy * dt;
    if (y <= ground) {
      y = ground;
      vy = 0;
      grounded = true;
    }
  }
  return { x, y, z, vy, yaw, speed, grounded };
}
