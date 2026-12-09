import { RUN_SPEED, TURN_GROUND, WALK_SPEED, lerpAngle, moveAmount, moveDirection, stepPlayer, type Gait, type Input, type PlayerState } from './movement';

/** On horseback: a trot by default, a gallop when sprinting, and a wide turn. */
export const HORSE_GAIT: Gait = { walk: 5.5, run: 11, turn: 3.2 };

export type ActorInput = Input & { crouch: boolean; dive: boolean };
export type Mode = 'ground' | 'crouch' | 'slide' | 'roll' | 'swim' | 'climb';
/** `stamina` runs 0..1: climbing spends it, standing on the ground earns it back. */
export type ActorState = PlayerState & { mode: Mode; modeTime: number; sink: number; stamina: number };

export const SWIM_SPEED = 3.2;
export const SWIM_SPRINT = 5.2;
export const CROUCH_SPEED = 1.6;
const SWIM_START = 1.3; // water depth (m) at which feet leave the ground
const FLOAT = 1.25; // body centre sits this far under the surface while swimming
const LEAP_VY = 7.2; // jump at the surface: head, shoulders and chest come clear of the water
const ROLL_TIME = 0.65;
const ROLL_SPEED = 9.5;
const SLIDE_TIME = 0.9;
/** Climbing speed along the rock face, m/s. */
export const CLIMB_SPEED = 1.6;
/** Slope (rise per metre) too steep to walk up: pushing into it starts a climb (45 degrees). */
const CLIMB_START = 1.0;
/** Slope gentle enough to stand on again: the climb ends and you walk off the top (32 degrees). */
const CLIMB_END = 0.62;
/** Stamina spent per second on the rock: moving over it, and just hanging there. */
export const CLIMB_DRAIN = 1 / 14;
export const HANG_DRAIN = 1 / 30;
/** Stamina a kick off the rock costs, the least needed to grab rock at all, and the refill rate on the ground. */
const KICK_COST = 0.12;
const MIN_GRIP = 0.2;
const RECOVER = 1 / 3.5;

/** Uphill direction (unit, horizontal) and steepness (rise per metre) of the ground at a point. */
export function slopeHere(heightAt: (x: number, z: number) => number, x: number, z: number) {
  const e = 0.6;
  const gx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const gz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  const s = Math.hypot(gx, gz);
  return { ux: s > 1e-4 ? gx / s : 0, uz: s > 1e-4 ? gz / s : 1, s };
}

export function initActor(x: number, y: number, z: number): ActorState {
  return { x, y, z, vx: 0, vy: 0, vz: 0, yaw: Math.PI, speed: 0, grounded: true, airTime: 0, jumpBuffer: 0, mode: 'ground', modeTime: 0, sink: 0, stamina: 1 };
}

export function startRoll(s: ActorState): ActorState {
  if (s.mode === 'swim' || s.mode === 'roll' || s.mode === 'climb' || !s.grounded) return s;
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
  /** Riding: the horse's gait, and no climbing, rolling, sliding or swimming. */
  ride?: Gait,
  /** Share of full speed left at a point (deep snow, wading): see terrainDrag. */
  drag?: (x: number, z: number) => number,
): ActorState {
  const d = drag ? drag(s.x, s.z) : 1;
  if (ride) {
    const g = d < 1 ? { ...ride, walk: ride.walk * d, run: ride.run * d } : ride;
    const next = stepPlayer(s, input, cameraYaw, dt, heightAt, bound, g);
    return { ...next, mode: 'ground', modeTime: 0, sink: 0, stamina: Math.min(1, s.stamina + dt / 3.5) };
  }
  const n = moveActor(s, input, cameraYaw, dt, heightAt, bound, water, d < 1 ? { walk: WALK_SPEED * d, run: RUN_SPEED * d, turn: TURN_GROUND } : undefined);
  if (n.mode === 'climb' || !n.grounded || n.stamina >= 1) return n;
  return { ...n, stamina: Math.min(1, n.stamina + RECOVER * dt) };
}

function moveActor(
  s: ActorState,
  input: ActorInput,
  cameraYaw: number,
  dt: number,
  heightAt: (x: number, z: number) => number,
  bound: number,
  water: number,
  gait?: Gait,
): ActorState {
  const ground = heightAt(s.x, s.z);
  const depth = water - ground;
  const t = s.modeTime + dt;

  // --- swimming (a leap or a jump from the bank stays in the air until it comes down to the surface)
  const inAir = s.mode !== 'swim' && !s.grounded && s.y >= water - FLOAT;
  if (!inAir && (depth > SWIM_START || (s.mode === 'swim' && depth > SWIM_START * 0.8))) {
    const dir = moveDirection(input, cameraYaw);
    const max = (input.sprint ? SWIM_SPRINT : SWIM_SPEED) * moveAmount(input);
    const k = Math.min(1, dt * 3.5);
    const vx = s.vx + (dir.x * max - s.vx) * k;
    const vz = s.vz + (dir.z * max - s.vz) * k;
    const x = Math.max(-bound, Math.min(bound, s.x + vx * dt));
    const z = Math.max(-bound, Math.min(bound, s.z + vz * dt));
    const maxSink = Math.max(0, water - heightAt(x, z) - FLOAT - 0.5);
    const sink = input.dive ? Math.min(maxSink, s.sink + dt * 2.2) : Math.max(0, s.sink - dt * 1.6);
    const yaw = dir.x || dir.z ? lerpAngle(s.yaw, Math.atan2(dir.x, dir.z), Math.min(1, dt * 6)) : s.yaw;
    if (input.jump && !s.jumpHeld && sink < 0.2) {
      return {
        ...s, x, z, vx, vz, yaw, sink: 0, y: water - FLOAT, vy: LEAP_VY, speed: Math.hypot(vx, vz),
        grounded: false, airTime: 0, jumpBuffer: 0, mode: 'ground', modeTime: 0, jumpHeld: true,
      };
    }
    return {
      ...s, x, z, vx, vz, vy: 0, yaw, sink, y: water - FLOAT - sink, speed: Math.hypot(vx, vz),
      grounded: false, airTime: 0, jumpBuffer: 0, mode: 'swim', modeTime: s.mode === 'swim' ? t : 0, jumpHeld: input.jump,
    };
  }
  if (s.mode === 'swim') s = { ...s, mode: 'ground', modeTime: 0, y: ground, grounded: true, sink: 0 };

  // --- climbing: hands and feet on the rock, moving over its face
  if (s.mode === 'climb') {
    const g = slopeHere(heightAt, s.x, s.z);
    const jumped = input.jump && !s.jumpHeld;
    if (jumped && s.stamina >= KICK_COST) {
      // kick off the rock: up and back, then fall like any jump
      const stamina = s.stamina - KICK_COST;
      return { ...s, stamina, mode: 'ground', modeTime: 0, grounded: false, airTime: 0.2, vy: 5.5, vx: -g.ux * 3.5, vz: -g.uz * 3.5, jumpHeld: true };
    }
    if (s.stamina <= 0 && g.s >= CLIMB_END) {
      // grip gives out: the hands open and the body drops away from the face
      return { ...s, mode: 'ground', modeTime: 0, grounded: false, airTime: 0.2, vy: 0, vx: -g.ux * 1.2, vz: -g.uz * 1.2, speed: 0, jumpHeld: input.jump };
    }
    if (input.crouch || g.s < CLIMB_END) {
      // let go, or reached ground gentle enough to stand on (over the top: a little step forward)
      const top = g.s < CLIMB_END && !input.crouch;
      const x = top ? s.x + g.ux * 0.4 : s.x;
      const z = top ? s.z + g.uz * 0.4 : s.z;
      return { ...s, x, z, y: heightAt(x, z), mode: 'ground', modeTime: 0, grounded: true, vx: 0, vz: 0, vy: 0, speed: 0, jumpHeld: input.jump };
    }
    const dir = moveDirection(input, cameraYaw);
    // the input, read against the rock: up/down the fall line and sideways across it
    const up = dir.x * g.ux + dir.z * g.uz;
    const side = dir.x * -g.uz + dir.z * g.ux;
    // ground covered horizontally per metre climbed along the surface
    const flat = 1 / Math.sqrt(1 + g.s * g.s);
    // tired arms climb slower
    const tired = 0.55 + 0.45 * Math.min(1, s.stamina / 0.3);
    const v = CLIMB_SPEED * tired * Math.min(1, Math.hypot(up, side)) * moveAmount(input);
    const stamina = Math.max(0, s.stamina - (v > 0 ? CLIMB_DRAIN : HANG_DRAIN) * dt);
    const len = Math.hypot(up, side) || 1;
    const x = Math.max(-bound, Math.min(bound, s.x + ((g.ux * up * flat - g.uz * side) / len) * v * dt));
    const z = Math.max(-bound, Math.min(bound, s.z + ((g.uz * up * flat + g.ux * side) / len) * v * dt));
    return {
      ...s, x, z, stamina, y: heightAt(x, z), vx: 0, vy: 0, vz: 0, speed: up || side ? v : 0, yaw: Math.atan2(g.ux, g.uz),
      grounded: true, airTime: 0, mode: 'climb', modeTime: t, jumpHeld: input.jump,
    };
  }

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

  // --- walking into rock too steep to walk up starts a climb
  if (s.grounded && !input.crouch && s.mode === 'ground') {
    const dir = moveDirection(input, cameraYaw);
    if (dir.x || dir.z) {
      const rise = heightAt(s.x + dir.x * 0.6, s.z + dir.z * 0.6) - ground;
      const g = slopeHere(heightAt, s.x + dir.x * 0.6, s.z + dir.z * 0.6);
      if (rise / 0.6 > CLIMB_START && g.s > CLIMB_START && dir.x * g.ux + dir.z * g.uz > 0.5 && s.stamina >= MIN_GRIP)
        return { ...s, mode: 'climb', modeTime: 0, vx: 0, vz: 0, vy: 0, speed: 0, yaw: Math.atan2(g.ux, g.uz) };
    }
  }

  // --- walking, sprinting, jumping, crouching
  const next = stepPlayer(s, { ...input, sprint: input.sprint && !input.crouch }, cameraYaw, dt, heightAt, bound, gait);
  let { vx, vz } = next;
  const crouching = input.crouch && next.grounded;
  if (crouching && next.speed > CROUCH_SPEED) {
    const k = CROUCH_SPEED / next.speed;
    vx *= k;
    vz *= k;
  }
  return {
    ...next, vx, vz, speed: Math.hypot(vx, vz),
    mode: crouching ? 'crouch' : 'ground', modeTime: 0, sink: 0, stamina: s.stamina,
  };
}
