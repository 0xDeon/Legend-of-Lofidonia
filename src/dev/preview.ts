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
const floor = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshStandardMaterial({ color: '#5a6280' }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
const grid = new THREE.GridHelper(20, 40, '#8890b0', '#6a7090');
grid.position.y = 0.002;
scene.add(grid);
const h = Number(q.get('h') ?? 1.8);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, h * 0.3, h * 2.6);
camera.lookAt(0, h * 0.45, 0);
const STY: Record<string, Record<string, string>> = { yeti_warrior: { idle: 'Mutant_Idle', walk: 'Mutant_Walk', run: 'Mutant_Run' }, frosty_yeti: { idle: 'Loco_IdleE', walk: 'Mutant_Walk', run: 'Loco_RunB' }, kelvin: { idle: 'Loco_IdleD', walk: 'Loco_WalkB', run: 'Loco_RunC' }, paladin: { idle: 'Loco_IdleB', walk: 'Loco_WalkA', run: 'Loco_RunA' }, goblin: { idle: 'Loco_IdleC', walk: 'Walk_Loop', run: 'Loco_RunD' } };
const species = { id: 'x', model: q.get('m') ?? 'chars/frosty_yeti', height: h, name: 'x', lore: '', theme: '#fff', stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' }, skins: [{ id: 'o', name: 'o', tint: '#ffffff', swatch: ['#ffffff', '#ffffff'] }], clips: STY[(q.get('m') ?? '').replace('chars/', '')] } as Species;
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
const feet = () => {
  c.root.updateMatrixWorld(true);
  const ys = ['foot_l', 'foot_r', 'ball_l', 'ball_r'].map((n) => c.root.getObjectByName(n)?.getWorldPosition(new THREE.Vector3()).y ?? 99);
  return Math.min(...ys);
};
(window as unknown as { footY: () => number }).footY = feet;
renderer.setAnimationLoop(() => {
  if (!t) c.update(clock.getDelta());
  renderer.render(scene, camera);
});
