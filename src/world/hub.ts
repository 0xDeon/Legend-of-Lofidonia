import * as THREE from 'three/webgpu';
import { Colliders } from './colliders';
import { splitSails } from './windmill';
import { createCampfire } from './campfire';
import { loadPack } from './props';
import { HUB_HEIGHT, heightAt } from './terrain';

/** Something small standing in the world that a spell can smash, put back when the land mends. */
export type Prop = { obj: THREE.Object3D; x: number; z: number; r: number; kind: 'campfire'; settle(y: number): void };

/**
 * Frostfall Village: the crystal on its stone plinth, the campfire, and the farmhouses with turning
 * windmills round the plaza.
 */
export function buildHub(colliders: Colliders) {
  const g = new THREE.Group();
  const y = HUB_HEIGHT;

  // dressed stone: the rock set from the terrain, tiled about a metre a repeat
  const tex = new THREE.TextureLoader();
  const stoneMap = (file: string, srgb: boolean) => {
    const t = tex.load(`/world/tex/${file}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(5, 0.6);
    t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const stone = new THREE.MeshStandardMaterial({
    color: '#b8b0a4',
    map: stoneMap('rock_diff.jpg', true),
    normalMap: stoneMap('rock_nor_gl.jpg', false),
    roughnessMap: stoneMap('rock_rough.jpg', false),
    normalScale: new THREE.Vector2(1.4, 1.4),
  });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.6, 0.8, 12), stone);
  base.position.set(0, y + 0.4, -10);
  const step = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.6, 0.6, 12), stone);
  step.position.set(0, y + 1.1, -10);
  const crystal = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.9, 0),
    new THREE.MeshStandardMaterial({ color: '#bfe6ff', emissive: '#5ab8ff', emissiveIntensity: 2.2, roughness: 0.15, metalness: 0.1 }),
  );
  crystal.scale.set(0.8, 1.6, 0.8);
  crystal.position.set(0, y + 3.2, -10);
  const glow = new THREE.PointLight('#7cc4ff', 30, 18, 2);
  glow.position.set(0, y + 3.2, -10);
  for (const m of [base, step]) {
    m.castShadow = m.receiveShadow = true;
  }
  g.add(base, step, crystal, glow);
  colliders.add(0, -10, 2.6);

  const fire = createCampfire();
  fire.root.position.set(7, heightAt(7, 5), 5);
  g.add(fire.group);
  colliders.add(7, 5, 0.9);
  const props: Prop[] = [{ obj: fire.group, x: 7, z: 5, r: 1.2, kind: 'campfire', settle: (y) => (fire.root.position.y = y) }];

  // Farmhouses with windmills around the plaza, doors facing the crystal.
  const windmills: { sails: THREE.Mesh; speed: number }[] = [];
  const houses: THREE.Group[] = [];
  void loadPack('/world/env/house.glb', { '*': { solid: true } }).then((pack) => {
    const loaded = pack.get('house_0');
    if (!loaded) return;
    // cut the windmill sails out of the merged model so they can turn
    const sailParts: { geo: THREE.BufferGeometry; mat: THREE.Material; hub: THREE.Vector3 }[] = [];
    const parts = loaded.map((part) => {
      const split = splitSails(part.geo);
      if (!split) return part;
      sailParts.push({ geo: split.sails, mat: part.mat, hub: split.hub });
      return { geo: split.house, mat: part.mat };
    });
    for (const a of [0.9, 2.95, 5.0]) {
      const hx = Math.cos(a) * 20;
      const hz = Math.sin(a) * 20;
      const house = new THREE.Group();
      house.position.set(hx, heightAt(hx, hz) - 0.15, hz);
      house.lookAt(0, house.position.y, 0);
      // real proportions against 1.8 m people: doors over head height, the mill tower well above the roofs
      house.scale.setScalar(11.5);
      for (const part of parts) {
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = m.receiveShadow = true;
        house.add(m);
      }
      for (const s of sailParts) {
        const sails = new THREE.Mesh(s.geo, s.mat);
        sails.position.copy(s.hub);
        sails.rotation.z = a * 3;
        sails.castShadow = true;
        house.add(sails);
        windmills.push({ sails, speed: 0.5 + ((a * 7) % 1) * 0.3 });
      }
      g.add(house);
      houses.push(house);
      const side = new THREE.Vector3(Math.cos(a + Math.PI / 2), 0, Math.sin(a + Math.PI / 2));
      for (const k of [-4.8, -1.6, 1.6, 4.8]) colliders.add(hx + side.x * k, hz + side.z * k, 3);
    }
  });

  return {
    group: g,
    houses,
    props,
    update(t: number, dt: number, wind: THREE.Vector2, camera: THREE.PerspectiveCamera | undefined, night: number) {
      crystal.rotation.y = t * 0.8;
      for (const w of windmills) w.sails.rotation.z = -t * w.speed;
      crystal.position.y = y + 3.2 + Math.sin(t * 1.6) * 0.15;
      fire.update(t, dt, wind, camera, night);
    },
  };
}
