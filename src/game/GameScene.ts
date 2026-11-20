import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import { HEROES } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { current, initialState } from '../picker/pickerState';

export function createGameView(sel: Selection): GameView {
  const { species, skin } = current(initialState(HEROES, sel), HEROES);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
  camera.position.set(0, 8, 8);
  camera.lookAt(0, 0.5, 0);

  scene.add(new THREE.HemisphereLight('#c9d4ff', '#5f8f5a', 1.4));
  const sun = new THREE.DirectionalLight('#fff1dc', 2.2);
  sun.position.set(-4, 8, 5);
  sun.castShadow = true;
  scene.add(sun);

  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(14, 48),
    new THREE.MeshStandardMaterial({ color: '#7cc576', roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  let hero: Character | null = null;
  let alive = true;
  createCharacter(species, skin).then((c) => {
    if (!alive) return c.dispose();
    hero = c;
    scene.add(c.root);
  });

  const overlay = document.createElement('div');
  overlay.className = 'game-stub';
  overlay.innerHTML = `<p>${species.name} sets out into Lophidonia</p><span>Movement and the hub arrive in the next milestone.</span>`;
  document.getElementById('ui')!.appendChild(overlay);

  return {
    scene,
    camera,
    update(dt) {
      hero?.update(dt);
    },
    dispose() {
      alive = false;
      hero?.dispose();
      overlay.remove();
    },
  };
}
