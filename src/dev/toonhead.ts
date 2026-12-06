import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { applyToon } from '../characters/toon';

// Dev: /toonhead.html?yaw=0.6 — the cartoon Lofi head alone, as the game draws it.
const q = new URLSearchParams(location.search);
const renderer = new THREE.WebGPURenderer({ antialias: true });
await renderer.init();
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(2);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#7f9fd8');
scene.add(new THREE.HemisphereLight('#ffffff', '#8090b0', 1.6));
const sun = new THREE.DirectionalLight('#ffffff', 2.2);
sun.position.set(-1.5, 2, 3);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.01, 10);
const yaw = Number(q.get('yaw') ?? 0);
camera.position.set(Math.sin(yaw) * 1.4, 0.05, Math.cos(yaw) * 1.4);
camera.lookAt(0, 0, 0);
const g = await new GLTFLoader().loadAsync('/models/lofi_head.glb');
applyToon(g.scene, 0.005);
scene.add(g.scene);
renderer.render(scene, camera);
(window as unknown as { ready: boolean }).ready = true;
