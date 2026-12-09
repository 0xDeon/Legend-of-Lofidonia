// Dev page: one saddled horse from the side. ?speed=m/s drives the gait; ?rider=<model> seats a hero.
// window.__step(seconds) advances it by hand (for frame-by-frame captures).
import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { createCharacter } from '../characters/character';
import type { Species } from '../data/types';
import { makeHorse, seatRider } from '../game/stables';
import { HEROES } from '../data/roster';

const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(3, 6, 4);
scene.add(sun, new THREE.HemisphereLight('#cfd8ff', '#40384a', 0.8));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), new THREE.MeshStandardMaterial({ color: '#56603f' }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const view = Number(q.get('view') ?? 1.5708);
const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 100);
camera.position.set(Math.sin(view) * 7.5, 1.5, Math.cos(view) * 7.5);
camera.lookAt(0, 1.2, 0);

const { rig, body } = await makeHorse();
scene.add(rig.object);
rig.drive(Number(q.get('speed') ?? 0), Number(q.get('drag') ?? 1));
let rider: Awaited<ReturnType<typeof createCharacter>> | null = null;
const model = q.get('rider');
if (model) {
  // the roster's own hero when there is one (its clips and stance), else a bare stand-in
  const sp = HEROES.find((h) => h.model === model) ?? { id: 'x', name: 'x', model, height: Number(q.get('h') ?? 2.35), lore: '', theme: '#fff', stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' }, skins: [{ id: 'o', name: 'o', tint: '#ffffff', swatch: ['#fff', '#fff'] }] } as Species;
  rider = await createCharacter(sp, sp.skins[0]);
  scene.add(rider.root);
  Object.assign(window, { __rider: rider });
}
function step(dt: number) {
  rig.update(dt);
  body.update();
  if (rider) {
    seatRider(rider, body, 0, Number(q.get('speed') ?? 0), dt);
    rider.update(dt);
  }
  renderer.render(scene, camera);
}
Object.assign(window, { __step: step, ready: true });
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  if (!q.get('manual')) step(clock.getDelta());
});
