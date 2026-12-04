import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Colliders } from './colliders';

type Trails = { nodes: Record<string, [number, number]>; trails: [number, number][][] };

const wood = new THREE.MeshStandardMaterial({ color: '#6b4b30', roughness: 0.95 });
const board = new THREE.MeshStandardMaterial({ color: '#8a6440', roughness: 0.9 });
const stone = new THREE.MeshStandardMaterial({ color: '#8b8781', roughness: 0.95, flatShading: true });

/** A finger board pointing along +x, its root at the origin. */
function fingerGeometry() {
  const s = new THREE.Shape();
  s.moveTo(0, -0.11);
  s.lineTo(0.78, -0.11);
  s.lineTo(0.95, 0);
  s.lineTo(0.78, 0.11);
  s.lineTo(0, 0.11);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: false });
  g.translate(0.08, 0, -0.02);
  return g;
}

/**
 * Wayfinding: a signpost at every trail junction with a finger board pointing down each trail that
 * leaves it, and cairns (stacked stones) every 35 m along trails across snow and sand, where the path
 * itself is hard to read.
 */
export async function placeSignposts(scene: THREE.Scene, colliders: Colliders, heightAt: (x: number, z: number) => number, isOpenGround: (x: number, z: number) => boolean) {
  const data = (await (await fetch('/world/gen/trails.json')).json()) as Trails;
  const finger = fingerGeometry();
  const group = new THREE.Group();

  // trail ends that start or finish near each junction
  for (const [name, [nx, nz]] of Object.entries(data.nodes)) {
    if (name === 'village') continue;
    const dirs: number[] = [];
    for (const t of data.trails)
      for (const end of [t, [...t].reverse()]) {
        if (Math.hypot(end[0][0] - nx, end[0][1] - nz) > 8) continue;
        // aim at a point a little way down the trail, so the board follows the path, not its first kink
        const ahead = end[Math.min(end.length - 1, 6)];
        dirs.push(Math.atan2(ahead[0] - nx, ahead[1] - nz));
      }
    // stand beside the junction, not in the middle of the path
    const px = nx + 2.4;
    const pz = nz + 1.2;
    const y = heightAt(px, pz);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 2.3, 6), wood);
    post.position.set(px, y + 1.1, pz);
    post.castShadow = true;
    group.add(post);
    dirs.forEach((a, i) => {
      const f = new THREE.Mesh(finger, board);
      f.position.set(px, y + 1.85 - i * 0.26, pz);
      // the finger points along +x; turn it to face the trail's direction
      f.rotation.y = a - Math.PI / 2;
      f.castShadow = true;
      group.add(f);
    });
    colliders.add(px, pz, 0.25);
  }

  // cairns where the ground gives no path to follow
  const rock = new THREE.DodecahedronGeometry(1, 0);
  const cairnParts: THREE.BufferGeometry[] = [];
  const sizes = [0.42, 0.34, 0.27, 0.2];
  for (const t of data.trails) {
    let walked = 0;
    for (let i = 1; i < t.length; i++) {
      walked += Math.hypot(t[i][0] - t[i - 1][0], t[i][1] - t[i - 1][1]);
      if (walked < 35) continue;
      walked = 0;
      const [cx, cz] = t[i];
      if (!isOpenGround(cx, cz)) continue;
      // beside the trail, perpendicular to its direction
      const dx = t[i][0] - t[i - 1][0];
      const dz = t[i][1] - t[i - 1][1];
      const l = Math.hypot(dx, dz) || 1;
      const x = cx + (-dz / l) * 2.1;
      const z = cz + (dx / l) * 2.1;
      let y = heightAt(x, z) - 0.1;
      sizes.forEach((r, k) => {
        const g = rock.clone();
        g.scale(r * (1.1 + ((k * 37 + i) % 5) * 0.06), r * 0.7, r);
        g.rotateY(i * 1.7 + k);
        g.translate(x + Math.sin(i + k) * 0.05, y + r * 0.6, z);
        y += r * 1.15;
        cairnParts.push(g);
      });
      colliders.add(x, z, 0.4);
    }
  }
  if (cairnParts.length) {
    const cairns = new THREE.Mesh(mergeGeometries(cairnParts), stone);
    cairns.castShadow = cairns.receiveShadow = true;
    group.add(cairns);
  }
  scene.add(group);
}
