import * as THREE from 'three/webgpu';
import { createWildlife } from '../world/wildlife';

// Dev-only: /wildlife.html?cam=x,y,z,lx,ly,lz&night=0..1 — the wildlife on flat meadow around a few bushes and a tree.
const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const night = Number(q.get('night') ?? 0);
const scene = new THREE.Scene();
scene.background = new THREE.Color(night > 0.5 ? '#0d1424' : '#9cc0e0');
const sun = new THREE.DirectionalLight('#fff0d6', night > 0.5 ? 0.3 : 2.6);
sun.position.set(6, 10, 4);
sun.castShadow = true;
scene.add(sun, new THREE.HemisphereLight('#bcd6ff', '#4a5a32', night > 0.5 ? 0.15 : 0.9));
const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: '#5d7a3a', roughness: 1 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const bushMat = new THREE.MeshStandardMaterial({ color: '#3d5c26', roughness: 1 });
const wild = createWildlife({ heightAt: () => 0, meadow: () => 1, snow: () => 0, waterLevel: -1 });
const bushes = [-3, -1, 1.5, 3.5].map((x) => ({ x, z: 15 + Math.abs(x) * 0.3, r: 0.6 }));
for (const b of bushes) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(b.r, 12, 8), bushMat);
  m.position.set(b.x, b.r * 0.6, b.z);
  scene.add(m);
}
wild.addBushes(bushes);
const tree = { x: 1, z: 18, r: 0.25 };
const trunk = new THREE.Mesh(new THREE.CylinderGeometry(tree.r, tree.r * 1.2, 8, 10), new THREE.MeshStandardMaterial({ color: '#4a3324' }));
trunk.position.set(tree.x, 4, tree.z);
trunk.castShadow = true;
scene.add(trunk);
wild.addTrees([tree]);
scene.add(wild.group);
const c = (q.get('cam') ?? '0,1.1,11.5,0,0.25,15.5').split(',').map(Number);
const camera = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 40), innerWidth / innerHeight, 0.05, 500);
camera.position.set(c[0], c[1], c[2]);
camera.lookAt(c[3], c[4], c[5]);
const clock = new THREE.Clock();
const focus = new THREE.Vector3(0, 0, 0);
const wind = new THREE.Vector2(0.5, 0.3);
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  wild.update(clock.elapsedTime, dt, focus, { night, rain: 0, snow: 0 }, wind, camera);
  renderer.render(scene, camera);
});
(window as unknown as { ready: boolean }).ready = true;
