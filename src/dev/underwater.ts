import * as THREE from 'three/webgpu';
import { initQuality } from '../engine/quality';
import { carve, WATER_Y } from '../realism/river';
import { createUnderwater } from '../realism/underwater';

// Dev-only: /underwater.html?cam=x,y,z,lx,ly,lz&player=x,y,z&q=low — the river and lake carved into flat 4 m ground.
const q = new URLSearchParams(location.search);
await initQuality();
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const sky = new THREE.Color('#9cc0e0');
const deep = new THREE.Color('#0b3a3c');
const sun = new THREE.DirectionalLight('#fff0d6', 2.6);
sun.position.set(30, 60, 20);
scene.add(sun, new THREE.HemisphereLight('#bcd6ff', '#4a5a32', 0.9));

const heightAt = (x: number, z: number) => carve(x, z, 4);
// the valley's ground grid: 700 m, 2 m cells, centred on the origin
const W = 700;
const geo = new THREE.PlaneGeometry(W, W, 350, 350).rotateX(-Math.PI / 2);
const p = geo.attributes.position as THREE.BufferAttribute;
const colors = new Float32Array(p.count * 3);
const c = new THREE.Color();
for (let i = 0; i < p.count; i++) {
  const y = heightAt(p.getX(i), p.getZ(i));
  p.setY(i, y);
  c.set(y > 0.6 ? '#5d7a3a' : y > -0.2 ? '#6b5a3c' : '#3b3326').toArray(colors, i * 3);
}
geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
geo.computeVertexNormals();
scene.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })));
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(W, W).rotateX(-Math.PI / 2).translate(0, WATER_Y, 0),
  new THREE.MeshStandardMaterial({ color: '#1d4a4c', transparent: true, opacity: 0.45, roughness: 0.08, side: THREE.DoubleSide, depthWrite: false }),
);
water.renderOrder = 2;
scene.add(water);

const uw = createUnderwater({ heightAt, base: '/models/underwater' });
scene.add(uw.group);
const cv = (q.get('cam') ?? '52,-4,58,30,-8,70').split(',').map(Number);
const camera = new THREE.PerspectiveCamera(Number(q.get('fov') ?? 60), innerWidth / innerHeight, 0.05, 800);
camera.position.set(cv[0], cv[1], cv[2]);
camera.lookAt(cv[3], cv[4], cv[5]);
const pl = q.get('player')?.split(',').map(Number);
const player = pl ? new THREE.Vector3(pl[0], pl[1], pl[2]) : undefined;
const fogUnder = new THREE.FogExp2(deep, 0.045);
const clock = new THREE.Clock();
await uw.ready;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const under = camera.position.y < WATER_Y;
  scene.fog = under ? fogUnder : null;
  scene.background = under ? deep : sky;
  uw.update(clock.elapsedTime, dt, camera, player);
  renderer.render(scene, camera);
});
const w = window as unknown as { ready: boolean; __stats: () => unknown; __cam: (s: string) => void; __fish: (i: number) => number[] };
w.__fish = (i: number) => {
  const m = uw.group.children.find((o) => (o as THREE.Mesh).geometry?.attributes.fpos) as THREE.Mesh;
  const a = m.geometry.attributes.fpos as THREE.BufferAttribute;
  const k = i < 0 ? (m.geometry as THREE.InstancedBufferGeometry).instanceCount + i : i;
  return [a.getX(k), a.getY(k), a.getZ(k)];
};
w.__stats = () => ({ added: uw.stats, frame: { calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles } });
w.__cam = (s: string) => {
  const v = s.split(',').map(Number);
  camera.position.set(v[0], v[1], v[2]);
  camera.lookAt(v[3], v[4], v[5]);
};
(window as unknown as { __hide: (i: number) => void }).__hide = (i: number) => {
  uw.group.children.forEach((o, j) => (o.visible = j !== i));
};
w.ready = true;
