import * as THREE from 'three/webgpu';

/** A bush or tree trunk wildlife can hide in or climb: centre and radius in metres. */
export type Spot = { x: number; z: number; r: number };

export type WildWorld = {
  heightAt(x: number, z: number): number;
  /** 0..1 how much grass grows here (open meadow). */
  meadow(x: number, z: number): number;
  /** 0..1 snow biome. */
  snow(x: number, z: number): number;
  waterLevel: number;
};

export type WildFrame = {
  t: number;
  dt: number;
  /** Player position. */
  focus: THREE.Vector3;
  /** Player ground speed, m/s: running scares animals from further away. */
  threat: number;
  /** 0 night .. 1 day. */
  day: number;
  rain: number;
  wind: THREE.Vector2;
  /** Player is crouched and moving slowly: animals only notice from close by. */
  sneaking: boolean;
  /** Horizontal direction the camera looks (unit xz), so animals appear out of sight. */
  view: THREE.Vector2;
};

/** Bucketed spot lookup so "nearest bush" stays cheap with thousands of bushes. */
export class SpotIndex {
  private cells = new Map<string, Spot[]>();
  constructor(private size = 16) {}
  get count() {
    let n = 0;
    for (const c of this.cells.values()) n += c.length;
    return n;
  }
  add(s: Spot) {
    const k = `${Math.floor(s.x / this.size)},${Math.floor(s.z / this.size)}`;
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = []));
    c.push(s);
  }
  within(x: number, z: number, r: number, out: Spot[] = []): Spot[] {
    const n = Math.ceil(r / this.size);
    const ci = Math.floor(x / this.size);
    const cj = Math.floor(z / this.size);
    for (let i = ci - n; i <= ci + n; i++)
      for (let j = cj - n; j <= cj + n; j++) {
        const c = this.cells.get(`${i},${j}`);
        if (c) for (const s of c) if (Math.hypot(s.x - x, s.z - z) <= r) out.push(s);
      }
    return out;
  }
  /** Nearest spot within r, optionally only those `ok` accepts. */
  nearest(x: number, z: number, r: number, ok?: (s: Spot) => boolean): Spot | null {
    let best: Spot | null = null;
    let bd = Infinity;
    for (const s of this.within(x, z, r)) {
      if (ok && !ok(s)) continue;
      const d = Math.hypot(s.x - x, s.z - z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    return best;
  }
  /** Random spot in the ring [r0, r1] around (x, z). */
  ring(x: number, z: number, r0: number, r1: number, ok?: (s: Spot) => boolean): Spot | null {
    const all = this.within(x, z, r1).filter((s) => Math.hypot(s.x - x, s.z - z) >= r0 && (!ok || ok(s)));
    return all.length ? all[Math.floor(Math.random() * all.length)] : null;
  }
}

/** Random point in the ring [r0, r1] that `ok` accepts, or null after a few tries. */
export function ringPoint(cx: number, cz: number, r0: number, r1: number, ok: (x: number, z: number) => boolean, tries = 12) {
  for (let i = 0; i < tries; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = r0 + Math.random() * (r1 - r0);
    const x = cx + Math.cos(a) * r;
    const z = cz + Math.sin(a) * r;
    if (ok(x, z)) return { x, z };
  }
  return null;
}

export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const rand = (a: number, b: number) => a + Math.random() * (b - a);
