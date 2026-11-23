import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createCharacter, type ClipKind } from '../characters/character';
import type { Species } from '../data/types';

// Dev-only: /preview.html?m=chars/frosty_yeti&clip=walk&h=1.9&yaw=0
const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#2a3050');
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(2, 4, 3);
scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#40384a', 0.8));
const h = Number(q.get('h') ?? 1.8);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, h * 0.55, h * 2.6);
camera.lookAt(0, h * 0.5, 0);
const species = { id: 'x', model: q.get('m') ?? 'chars/frosty_yeti', height: h, name: 'x', lore: '', theme: '#fff', stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' }, skins: [{ id: 'o', name: 'o', tint: '#ffffff', swatch: ['#ffffff', '#ffffff'] }] } as Species;
const c = await createCharacter(species, species.skins[0]);
c.root.rotation.y = Number(q.get('yaw') ?? 0);
scene.add(c.root);
c.play((q.get('clip') ?? 'idle') as ClipKind);
if (q.get('emote')) c.emote(q.get('emote')!);
if (q.get('weapon')) {
  const { WEAPON_INFO } = await import('../game/weapons');
  const { mounts } = await import('../game/weaponMounts');
  const w = q.get('weapon') as keyof typeof WEAPON_INFO;
  const where = q.get('where') === 'back' ? 'back' : 'held';
  c.setStance(WEAPON_INFO[w].stance);
  for (const part of WEAPON_INFO[w].parts) {
    const m = mounts(part.hand, part.headUp)[where];
    await c.mount(`/models/weapons/${part.model}.glb`, m.bone, part.length, m.dir, m.face, m.offset);
  }
  if (q.get('attack')) c.oneShot(WEAPON_INFO[w].attacks[Number(q.get('attack')) - 1]);
}
const clock = new THREE.Clock();
const t = Number(q.get('t') ?? 0);
if (t) c.update(t);
(window as unknown as { ready: boolean }).ready = true;
renderer.setAnimationLoop(() => {
  if (!t) c.update(clock.getDelta());
  renderer.render(scene, camera);
});
