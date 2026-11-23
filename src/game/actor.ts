import { RUN_SPEED, WALK_SPEED, lerpAngle, moveDirection, stepPlayer, type Input, type PlayerState } from './movement';

export type ActorInput = Input & { crouch: boolean; dive: boolean };
export type Mode = 'ground' | 'crouch' | 'slide' | 'roll' | 'swim';
export type ActorState = PlayerState & { mode: Mode; modeTime: number; sink: number };

export const SWIM_SPEED = 3.2;
export const SWIM_SPRINT = 5.2;
export const CROUCH_SPEED = 2.4;
const SWIM_START = 1.3; // water depth (m) at which feet leave the ground
const FLOAT = 1.25; // body centre sits this far under the surface while swimming
const ROLL_TIME = 0.65;
const ROLL_SPEED = 9.5;
const SLIDE_TIME = 0.9;

export function initActor(x: number, y: number, z: number): ActorState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, yaw: Math.PI, speed: 0, grounded: true, airTime: 0, jumpBuffer: 0, mode: 'ground', modeTime: 0, sink: 0 };
}

export function startRoll(s: ActorState): ActorState {
  if (s.mode === 'swim' || s.mode === 'roll' || !s.grounded) return s;
  return { ...s, mode: 'roll', modeTime: 0 };
}

export function stepActor(
  s: ActorState,
  input: ActorInput,
  cameraYaw: number,
  dt: number,
  heightAt: (x: number, z: number) => number,
  bound: number,
  water: number,
): ActorState {
  const ground = heightAt(s.x, s.z);
  const depth = water - ground;
  const t = s.modeTime + dt;

  // --- swimming
  if (depth > SWIM_START || (s.mode === 'swim' && depth > SWIM_START * 0.8)) {
    const dir = moveDirection(input, cameraYaw);
    const max = input.sprint ? SWIM_SPRINT : SWIM_SPEED;
    const k = Math.min(1, dt * 3.5);
    const vx = s.vx + (dir.x * max - s.vx) * k;
    const vz = s.vz + (dir.z * max - s.vz) * k;
    const x = Math.max(-bound, Math.min(bound, s.x + vx * dt));
    const z = Math.max(-bound, Math.min(bound, s.z + vz * dt));
    const maxSink = Math.max(0, water - heightAt(x, z) - FLOAT - 0.5);
    const sink = input.dive ? Math.min(maxSink, s.sink + dt * 2.2) : Math.max(0, s.sink - dt * 1.6);
    const yaw = dir.x || dir.z ? lerpAngle(s.yaw, Math.atan2(dir.x, dir.z), Math.min(1, dt * 6)) : s.yaw;
    return {
      ...s, x, z, vx, vz, vy: 0, yaw, sink, y: water - FLOAT - sink, speed: Math.hypot(vx, vz),
      grounded: false, airTime: 0, jumpBuffer: 0, mode: 'swim', modeTime: s.mode === 'swim' ? t : 0, jumpHeld: input.jump,
    };
  }
  if (s.mode === 'swim') s = { ...s, mode: 'ground', modeTime: 0, y: ground, grounded: true, sink: 0 };

  // --- roll: committed burst along facing
  if (s.mode === 'roll') {
    const f = 1 - t / ROLL_TIME;
    const sp = ROLL_SPEED * (0.45 + 0.55 * Math.max(0, f));
    const vx = Math.sin(s.yaw) * sp;
    const vz = Math.cos(s.yaw) * sp;
    const x = Math.max(-bound, Math.min(bound, s.x + vx * dt));
    const z = Math.max(-bound, Math.min(bound, s.z + vz * dt));
    const done = t >= ROLL_TIME;
    return { ...s, x, z, vx, vz, y: heightAt(x, z), speed: sp, mode: done ? 'ground' : 'roll', modeTime: done ? 0 : t, grounded: true };
  }

  // --- slide: keep momentum with low friction
  const fast = s.speed > (WALK_SPEED + RUN_SPEED) / 2;
  if (s.mode !== 'slide' && input.crouch && s.grounded && fast) s = { ...s, mode: 'slide', modeTime: 0 };
  if (s.mode === 'slide') {
    const decay = Math.max(0, 1 - dt * 1.4);
    const vx = s.vx * decay;
    const vz = s.vz * decay;
    const x = Math.max(-bound, Math.min(bound, s.x + vx * dt));
    const z = Math.max(-bound, Math.min(bound, s.z + vz * dt));
    const speed = Math.hypot(vx, vz);
    const done = t >= SLIDE_TIME || speed < CROUCH_SPEED;
    return {
      ...s, x, z, vx, vz, y: heightAt(x, z), speed,
      mode: done ? (input.crouch ? 'crouch' : 'ground') : 'slide', modeTime: done ? 0 : t,
    };
  }

  // --- walking, sprinting, jumping, crouching
  const next = stepPlayer(s, { ...input, sprint: input.sprint && !input.crouch }, cameraYaw, dt, heightAt, bound);
  let { vx, vz } = next;
  const crouching = input.crouch && next.grounded;
  if (crouching && next.speed > CROUCH_SPEED) {
    const k = CROUCH_SPEED / next.speed;
    vx *= k;
    vz *= k;
  }
  return {
    ...next, vx, vz, speed: Math.hypot(vx, vz),
    mode: crouching ? 'crouch' : 'ground', modeTime: 0, sink: 0,
  };
}
