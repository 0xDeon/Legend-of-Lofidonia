import * as THREE from 'three';
import { makeAnimal, type AnimalRig } from '../world/wildlife/models';

/** Where the stables stand: Frostfall Meadows, just outside the village, gate facing it. */
export const STABLES = { x: 4, z: 46 };
/** Height of the saddle above the ground. */
export const SEAT_HEIGHT = 1.32;

export type Horse = { rig: AnimalRig; x: number; z: number; yaw: number; home: { x: number; z: number }; ridden: boolean; next: number };

const wood = new THREE.MeshStandardMaterial({ color: '#7a5634', roughness: 0.9 });
const darkWood = new THREE.MeshStandardMaterial({ color: '#4f3720', roughness: 0.9 });
const roofMat = new THREE.MeshStandardMaterial({ color: '#6e2f22', roughness: 0.8 });
const leather = new THREE.MeshStandardMaterial({ color: '#5a3518', roughness: 0.7 });
const cloth = new THREE.MeshStandardMaterial({ color: '#9c2a24', roughness: 0.85 });

/** A riding horse: the elk's body and gaits with the antlers off, a saddle and blanket on its back. */
export async function makeHorse(): Promise<AnimalRig> {
  const rig = await makeAnimal('horse');
  // only the antler meshes: a parent node of the whole model shares their name
  rig.object.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && /chifre/i.test(o.name)) o.visible = false;
  });
  const saddle = new THREE.Group();
  const blanket = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.03, 0.72), cloth);
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.5), leather);
  seat.position.y = 0.07;
  const cantle = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.14, 0.06), leather);
  cantle.position.set(0, 0.15, -0.24);
  const horn = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.14, 8), leather);
  horn.position.set(0, 0.18, 0.24);
  saddle.add(blanket, seat, cantle, horn);
  saddle.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  // in world units on the horse's root: undo the model's scale
  saddle.scale.setScalar(1 / rig.object.scale.x);
  saddle.position.set(0, (SEAT_HEIGHT - 0.1) / rig.object.scale.x, 0.02 / rig.object.scale.x);
  rig.object.add(saddle);
  return rig;
}

/** Walk, trot or gallop for a ground speed, played at a rate that matches it. */
export function horseGait(rig: AnimalRig, speed: number) {
  if (speed < 0.3) rig.play('idle');
  else if (speed < 3.2) rig.play('walk', Math.max(0.6, speed / 1.7));
  else if (speed < 8) rig.play('trot', speed / 5.5);
  else rig.play('run', speed / 11);
}

/** The stables: a paddock with a stall shed and three saddled horses to ride. */
export function createStables(scene: THREE.Scene, heightAt: (x: number, z: number) => number, colliders: { add(x: number, z: number, r: number): void }) {
  const group = new THREE.Group();
  scene.add(group);
  const { x: cx, z: cz } = STABLES;
  const ground = (x: number, z: number) => heightAt(x, z);
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    m.castShadow = m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // paddock fence: posts and two rails, a gate gap toward the village (-z)
  const R = 11;
  const N = 22;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2;
    const b = ((i + 1) / N) * Math.PI * 2;
    const gate = (a0: number) => Math.abs(Math.atan2(Math.sin(a0 + Math.PI / 2), Math.cos(a0 + Math.PI / 2))) < 0.3;
    const px = cx + Math.cos(a) * R;
    const pz = cz + Math.sin(a) * R;
    box(0.16, 1.4, 0.16, darkWood, px, ground(px, pz) + 0.6, pz);
    colliders.add(px, pz, 0.25);
    if (gate(a) || gate(b)) continue;
    const qx = cx + Math.cos(b) * R;
    const qz = cz + Math.sin(b) * R;
    const len = Math.hypot(qx - px, qz - pz);
    const yaw = Math.atan2(qx - px, qz - pz);
    for (const h of [0.55, 1.05]) box(0.08, 0.1, len, wood, (px + qx) / 2, (ground(px, pz) + ground(qx, qz)) / 2 + h, (pz + qz) / 2, yaw);
    // rails are solid too
    for (let k = 1; k < 3; k++) colliders.add(px + ((qx - px) * k) / 3, pz + ((qz - pz) * k) / 3, 0.3);
  }

  // stall shed along the back (+z) of the paddock: back wall, dividers, a sloping roof
  const sz = cz + 6.5;
  const sy = ground(cx, sz);
  box(10, 2.6, 0.2, wood, cx, sy + 1.3, sz + 1.6);
  for (const dx of [-5, -1.7, 1.7, 5]) box(0.15, 1.5, 3.2, darkWood, cx + dx, sy + 0.75, sz);
  for (const dx of [-5, 5]) box(0.2, 2.6, 0.2, darkWood, cx + dx, sy + 1.3, sz - 1.6);
  const roof = box(10.8, 0.15, 4, roofMat, cx, sy + 2.75, sz);
  roof.rotation.x = -0.18;
  colliders.add(cx - 3.3, sz + 1.6, 1.8);
  colliders.add(cx, sz + 1.6, 1.8);
  colliders.add(cx + 3.3, sz + 1.6, 1.8);
  // a water trough and a hay bale
  box(1.8, 0.45, 0.6, darkWood, cx - 6, ground(cx - 6, cz - 2) + 0.23, cz - 2);
  const hay = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.9, 14), new THREE.MeshStandardMaterial({ color: '#c9a54a', roughness: 1 }));
  hay.rotation.z = Math.PI / 2;
  hay.position.set(cx + 6, ground(cx + 6, cz - 1) + 0.55, cz - 1);
  hay.castShadow = true;
  group.add(hay);

  const horses: Horse[] = [];
  let alive = true;
  [
    { x: cx - 3.4, z: sz - 0.4, yaw: Math.PI },
    { x: cx, z: sz - 0.4, yaw: Math.PI },
    { x: cx + 3.4, z: cz - 1, yaw: 0.6 },
  ].forEach((p) =>
    void makeHorse().then((rig) => {
      if (!alive) return;
      scene.add(rig.object);
      horses.push({ rig, x: p.x, z: p.z, yaw: p.yaw, home: { x: p.x, z: p.z }, ridden: false, next: 0 });
    }),
  );

  return {
    horses,
    /** The closest horse nobody is riding, within `r` metres. */
    nearestFree(x: number, z: number, r: number): Horse | null {
      let best: Horse | null = null;
      let bd = r;
      for (const h of horses) {
        const d = Math.hypot(h.x - x, h.z - z);
        if (!h.ridden && d < bd) {
          bd = d;
          best = h;
        }
      }
      return best;
    },
    /** Where the rider sits on `h`: the saddle in the world, and the horse's heading. */
    seat(h: Horse) {
      return { x: h.x, y: ground(h.x, h.z) + SEAT_HEIGHT, z: h.z, yaw: h.yaw };
    },
    /** `rider`: the horse being ridden, moved to where the player is. */
    update(dt: number, t: number, rider: { horse: Horse; x: number; z: number; yaw: number; speed: number } | null) {
      for (const h of horses) {
        if (rider && rider.horse === h) {
          h.x = rider.x;
          h.z = rider.z;
          h.yaw = rider.yaw;
          horseGait(h.rig, rider.speed);
        } else if (t > h.next) {
          // free horses stand, graze, shift their weight
          h.next = t + 6 + Math.random() * 8;
          h.rig.play(Math.random() < 0.5 ? 'eat' : 'idle');
        }
        h.rig.object.position.set(h.x, ground(h.x, h.z), h.z);
        h.rig.object.rotation.y = h.yaw;
        h.rig.update(dt);
      }
    },
    dispose() {
      alive = false;
      group.removeFromParent();
      group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      for (const h of horses) h.rig.object.removeFromParent();
    },
  };
}
