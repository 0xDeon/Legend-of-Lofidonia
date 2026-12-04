import * as THREE from 'three/webgpu';
import { audio } from '../engine/audio';

const SOUND_SPEED = 343;

type Seg = [THREE.Vector3, THREE.Vector3, number];

/** A jagged bolt from the cloud base to the ground, with forks that thin out and die. */
function boltSegments(top: THREE.Vector3, ground: number): Seg[] {
  const segs: Seg[] = [];
  const walk = (from: THREE.Vector3, steps: number, width: number, drift: THREE.Vector3, fork: boolean) => {
    let p = from.clone();
    const drop = (from.y - ground) / steps;
    for (let i = 0; i < steps; i++) {
      const q = p.clone();
      q.y -= drop * (0.7 + Math.random() * 0.6);
      q.x += (Math.random() - 0.5) * drop * 1.1 + drift.x * drop;
      q.z += (Math.random() - 0.5) * drop * 1.1 + drift.z * drop;
      if (q.y < ground) q.y = ground;
      segs.push([p, q, width]);
      if (fork && Math.random() < 0.22 && i < steps - 3) {
        const d = new THREE.Vector3((Math.random() - 0.5) * 1.6, 0, (Math.random() - 0.5) * 1.6);
        walk(q, Math.floor(3 + Math.random() * 6), width * 0.45, d, false);
      }
      p = q;
      if (p.y <= ground) break;
    }
  };
  walk(top, 22, 1, new THREE.Vector3(), true);
  return segs;
}

/**
 * Lightning: each strike draws a forked bolt somewhere around the player that flickers for a moment,
 * lights the sky and the land, then sends its thunder after the delay the distance gives it
 * (sound travels about a kilometre in three seconds): a close strike cracks almost at once, a far one
 * rumbles in a while later.
 */
export function createLightning() {
  const mat = new THREE.MeshBasicMaterial({ color: '#dfe8ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const glowMat = new THREE.MeshBasicMaterial({ color: '#8ea8ff', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const group = new THREE.Group();
  let bolt: THREE.Group | null = null;
  let age = 99;
  let flicker: number[] = [];
  const cam = new THREE.Vector3();

  /** Thickness grows with distance so a bolt reads the same width on screen, near or far. */
  function build(segs: Seg[], thick: number) {
    const g = new THREE.Group();
    const up = new THREE.Vector3(0, 1, 0);
    const q = new THREE.Quaternion();
    const core = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    for (const [a, b, w] of segs) {
      const len = a.distanceTo(b);
      const dir = b.clone().sub(a).normalize();
      q.setFromUnitVectors(up, dir);
      for (const [m, r] of [[mat, thick * w], [glowMat, thick * 3.5 * w]] as const) {
        const s = new THREE.Mesh(core, m);
        s.position.copy(a).add(b).multiplyScalar(0.5);
        s.quaternion.copy(q);
        s.scale.set(r, len, r);
        s.renderOrder = 5;
        s.frustumCulled = false;
        g.add(s);
      }
    }
    return g;
  }

  return {
    group,
    /** Strike somewhere around `focus`. Returns how bright the flash should be (close is brighter). */
    strike(focus: THREE.Vector3, groundAt: (x: number, z: number) => number, camera: THREE.Camera) {
      // most strikes land in the half of the sky you are looking at
      const look = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2).negate();
      const ahead = Math.atan2(look.z, look.x);
      const a = Math.random() < 0.7 ? ahead + (Math.random() - 0.5) * 1.6 : Math.random() * Math.PI * 2;
      const dist = 120 + Math.pow(Math.random(), 1.4) * 900;
      const x = focus.x + Math.cos(a) * dist;
      const z = focus.z + Math.sin(a) * dist;
      const ground = groundAt(x, z);
      if (bolt) {
        group.remove(bolt);
        bolt.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      }
      // bolts past the world edge are only seen as sky flashes
      if (dist < 600) {
        bolt = build(boltSegments(new THREE.Vector3(x, ground + 170 + Math.random() * 60, z), ground), dist * 0.0028);
        group.add(bolt);
      } else bolt = null;
      age = 0;
      // a stroke usually flickers two to four times
      flicker = Array.from({ length: 2 + Math.floor(Math.random() * 3) }, (_, i) => i * (0.1 + Math.random() * 0.1));
      camera.getWorldPosition(cam);
      const toStrike = new THREE.Vector3(x - cam.x, 0, z - cam.z).normalize();
      const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
      const near = 1 - Math.min(1, (dist - 120) / 800);
      audio.thunder(near, toStrike.dot(right), dist / SOUND_SPEED);
      return 0.45 + near * 0.55;
    },
    /** 0..1 brightness of the bolt this frame. */
    update(dt: number) {
      // sample before advancing, so even a slow frame shows the first stroke at full strength
      let on = 0;
      for (const f of flicker) on = Math.max(on, Math.max(0, 1 - Math.abs(age - f) / 0.09));
      age += dt;
      const fade = Math.max(0, 1 - age / 0.6);
      const k = Math.max(on, fade * 0.25);
      mat.opacity = k;
      glowMat.opacity = k * 0.22;
      if (bolt) bolt.visible = k > 0.01;
      return on;
    },
  };
}
