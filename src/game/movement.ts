/** moveX/moveY: analog stick, -1..1 (right, forward), added to the keys. */
export type Input = { forward: boolean; back: boolean; left: boolean; right: boolean; sprint: boolean; jump: boolean; moveX?: number; moveY?: number };
export type PlayerState = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  speed: number;
  grounded: boolean;
  airTime: number;
  jumpBuffer: number;
  jumpHeld?: boolean;
};

/** Normal pace (a jog) and sprint, m/s: what the run clips show at hero size, so they play near 1x. */
/** Moving at other than foot pace: normal and sprint speed (m/s) and how fast the heading turns. */
export type Gait = { walk: number; run: number; turn: number };

export const WALK_SPEED = 3.5;
export const RUN_SPEED = 6;
const JUMP_SPEED = 7.5;
const GRAVITY = 22;
const ACCEL_GROUND = 10;
const DECEL_GROUND = 8;
const ACCEL_AIR = 2;
export const TURN_GROUND = 12;
const TURN_AIR = 4;
const COYOTE = 0.12;
const BUFFER = 0.12;
const MAX_CLIMB = 1.0; // rise per metre (45 degrees)
const SNAP_DOWN = 0.35;

/** Unit move direction on the XZ plane, relative to a camera looking along -Z at yaw 0. */
const axes = (input: Input) => ({
  f: (input.forward ? 1 : 0) - (input.back ? 1 : 0) + (input.moveY ?? 0),
  r: (input.right ? 1 : 0) - (input.left ? 1 : 0) + (input.moveX ?? 0),
});

/** How far the player is pushing, 0..1: keys are always full, a stick can be partway. */
export function moveAmount(input: Input): number {
  const { f, r } = axes(input);
  return Math.min(1, Math.hypot(f, r));
}

export function moveDirection(input: Input, cameraYaw: number): { x: number; z: number } {
  const { f, r } = axes(input);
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
  /** Speeds and turn rate other than on foot (riding). */
  gait?: Gait,
): PlayerState {
  const dir = moveDirection(input, cameraYaw);
  const moving = dir.x !== 0 || dir.z !== 0;
  const max = input.sprint ? (gait?.run ?? RUN_SPEED) : (gait?.walk ?? WALK_SPEED);

  let { x, y, z, vx, vy, vz, yaw, grounded, airTime, jumpBuffer } = s;

  // slope-aware target velocity: uphill is slower
  let target = moving ? max * moveAmount(input) : 0;
  if (moving && grounded) {
    const rise = heightAt(x + dir.x * 0.5, z + dir.z * 0.5) - heightAt(x, z);
    target *= Math.max(0.55, 1 - Math.max(0, rise / 0.5) * 0.6);
  }
  const k = grounded ? (moving ? ACCEL_GROUND : DECEL_GROUND) : ACCEL_AIR;
  const blend = Math.min(1, dt * k);
  if (grounded || moving) {
    vx += (dir.x * target - vx) * blend;
    vz += (dir.z * target - vz) * blend;
  }
  if (moving) yaw = lerpAngle(yaw, Math.atan2(dir.x, dir.z), Math.min(1, dt * (grounded ? (gait?.turn ?? TURN_GROUND) : TURN_AIR)));

  // horizontal move with steep-slope blocking
  let nx = Math.max(-bound, Math.min(bound, x + vx * dt));
  let nz = Math.max(-bound, Math.min(bound, z + vz * dt));
  const stepLen = Math.hypot(nx - x, nz - z);
  if (grounded && stepLen > 1e-6) {
    const rise = heightAt(nx, nz) - heightAt(x, z);
    if (rise / stepLen > MAX_CLIMB) {
      nx = x;
      nz = z;
      vx = 0;
      vz = 0;
    }
  }
  x = nx;
  z = nz;
  const ground = heightAt(x, z);

  // jump with buffer (pressed slightly early) and coyote time (slightly late)
  const pressed = input.jump && !s.jumpHeld;
  jumpBuffer = pressed ? BUFFER : Math.max(0, jumpBuffer - dt);
  const canJump = grounded || airTime < COYOTE;
  if (jumpBuffer > 0 && canJump) {
    vy = JUMP_SPEED;
    grounded = false;
    airTime = COYOTE;
    jumpBuffer = 0;
  }

  if (grounded) {
    if (ground >= y - SNAP_DOWN) {
      y = ground;
      vy = 0;
    } else {
      grounded = false;
      airTime = 0;
    }
  }
  if (!grounded) {
    airTime += dt;
    vy -= GRAVITY * dt;
    y += vy * dt;
    if (y <= ground) {
      y = ground;
      vy = 0;
      grounded = true;
      airTime = 0;
      if (jumpBuffer > 0) {
        vy = JUMP_SPEED;
        grounded = false;
        airTime = COYOTE;
        jumpBuffer = 0;
      }
    }
  }

  return { x, y, z, vx, vy, vz, yaw, speed: Math.hypot(vx, vz), grounded, airTime, jumpBuffer, jumpHeld: input.jump };
}
