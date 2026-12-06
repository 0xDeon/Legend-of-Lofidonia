import { lerpAngle } from './movement';

export type Follower = { x: number; z: number; yaw: number; speed: number };

const STOP = 0.4;
const TELEPORT = 25;

/** Slot spacing: close behind on foot, a horse's length back and apart when mounted. */
const ON_FOOT = { back: 1.9, side: 1.5, row: 1.6 };
const MOUNTED = { back: 3.6, side: 2.2, row: 3.5 };
/** On horseback followers can keep up with a gallop, and only snap to their slot when far behind. */
export const MOUNTED_SPEED = 12;
export const MOUNTED_TELEPORT = 40;

/** Slots behind the player, alternating left and right. Player faces (sin yaw, cos yaw). */
export function followTargets(p: { x: number; z: number }, yaw: number, n: number, mounted = false): { x: number; z: number }[] {
  const s = mounted ? MOUNTED : ON_FOOT;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return Array.from({ length: n }, (_, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const back = s.back + Math.floor(i / 2) * s.row;
    return { x: p.x - fx * back + rx * side * s.side, z: p.z - fz * back + rz * side * s.side };
  });
}

export function stepFollower(f: Follower, target: { x: number; z: number }, dt: number, maxSpeed: number, teleport = TELEPORT): Follower {
  const dx = target.x - f.x;
  const dz = target.z - f.z;
  const d = Math.hypot(dx, dz);
  if (d > teleport) return { x: target.x, z: target.z, yaw: f.yaw, speed: 0 };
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
