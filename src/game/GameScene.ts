import * as THREE from 'three';
import { animateIdle, buildCharacter } from '../characters/buildCharacter';
import { ROSTER } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { current, initialState } from '../picker/pickerState';

export function createGameView(sel: Selection): GameView {
  const { species, skin } = current(initialState(ROSTER, sel), ROSTER);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 8, 8);
  camera.lookAt(0, 0, 0);

  scene.add(new THREE.HemisphereLight('#c9b8f0', '#9fcf9a', 1.4));
  const sun = new THREE.DirectionalLight('#ffd9bf', 2.2);
  sun.position.set(-4, 8, 5);
  sun.castShadow = true;
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(12, 48),
    new THREE.MeshStandardMaterial({ color: '#a9d6a0', roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const hero = buildCharacter(species, skin);
  scene.add(hero);

  const overlay = document.createElement('div');
  overlay.className = 'game-stub';
  overlay.innerHTML = `<p>${species.name} sets out into Lophidonia.</p><span>The journey continues in the next milestone.</span>`;
  document.getElementById('ui')!.appendChild(overlay);

  return {
    scene,
    camera,
    update(_dt, t) {
      animateIdle(hero, t);
    },
    dispose() {
      overlay.remove();
    },
  };
}
