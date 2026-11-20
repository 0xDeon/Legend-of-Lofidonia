import { lerpAngle } from './movement';

export type Follower = { x: number; z: number; yaw: number; speed: number };

const BACK = 1.9;
const SIDE = 1.5;
const STOP = 0.4;
const TELEPORT = 25;

/** Slots behind the player, alternating left and right. Player faces (sin yaw, cos yaw). */
export function followTargets(p: { x: number; z: number }, yaw: number, n: number): { x: number; z: number }[] {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return Array.from({ length: n }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const back = BACK + Math.floor(i / 2) * 1.6;
    return { x: p.x - fx * back + rx * side * SIDE, z: p.z - fz * back + rz * side * SIDE };
  });
}

export function stepFollower(f: Follower, target: { x: number; z: number }, dt: number, maxSpeed: number): Follower {
  const dx = target.x - f.x;
  const dz = target.z - f.z;
  const d = Math.hypot(dx, dz);
  if (d > TELEPORT) return { x: target.x, z: target.z, yaw: f.yaw, speed: 0 };
  if (d < STOP) return { ...f, speed: f.speed * Math.max(0, 1 - dt * 8) };
  const desired = Math.min(maxSpeed, d * 2.5);
  const speed = f.speed + (desired - f.speed) * Math.min(1, dt * 6);
  const step = Math.min(speed * dt, d);
  return {
    x: f.x + (dx / d) * step,
    z: f.z + (dz / d) * step,
    yaw: lerpAngle(f.yaw, Math.atan2(dx, dz), Math.min(1, dt * 10)),
    speed,
  };
}
