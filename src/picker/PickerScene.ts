import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import { ROSTER } from '../data/roster';
import type { Selection } from '../data/types';
import { noOutline, type GameView } from '../engine/sceneManager';
import { loadSelection } from '../game/selection';
import { current, initialState, nextSkin, nextSpecies, toSelection, type PickerState } from './pickerState';
import { createPickerUI } from './pickerUI';

function buildStage() {
  const g = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(1.7, 64),
    noOutline(new THREE.MeshStandardMaterial({ color: '#2a3a9a', roughness: 0.6 })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  g.add(floor);
  const glowMat = noOutline(new THREE.MeshBasicMaterial({ color: '#8b6cff' })) as THREE.MeshBasicMaterial;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.7, 0.03, 8, 96), glowMat);
  rim.rotation.x = -Math.PI / 2;
  g.add(rim);
  const inner = new THREE.Mesh(
    new THREE.RingGeometry(1.15, 1.17, 96),
    noOutline(new THREE.MeshBasicMaterial({ color: '#6f9bea', transparent: true, opacity: 0.5 })),
  );
  inner.rotation.x = -Math.PI / 2;
  inner.position.y = 0.005;
  g.add(inner);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.9, 1.7, 5, 48, 1, true),
    noOutline(
      new THREE.MeshBasicMaterial({
        color: '#9fb4ff',
        transparent: true,
        opacity: 0.07,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
  );
  beam.position.y = 2.5;
  g.add(beam);
  return { stage: g, glowMat };
}

export function createPickerView(onConfirm: (sel: Selection) => void): GameView {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight('#c9d4ff', '#2a2350', 1.3));
  const key = new THREE.SpotLight('#ffffff', 60, 12, Math.PI / 6, 0.5, 1.5);
  key.position.set(0.6, 6, 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#a88bff', 1.6);
  rim.position.set(-3, 3, -4);
  scene.add(rim);
  const fill = new THREE.DirectionalLight('#9fd0ff', 0.6);
  fill.position.set(3, 2, 4);
  scene.add(fill);

  const { stage, glowMat } = buildStage();
  scene.add(stage);
  const holder = new THREE.Group();
  scene.add(holder);

  let state: PickerState = initialState(ROSTER, loadSelection());
  let character: Character | null = null;
  let token = 0;
  let popT = 1;
  let confirming = false;
  let dragYaw = 0;

  const ui = createPickerUI(document.getElementById('ui')!, ROSTER, {
    species: (d) => set(nextSpecies(state, ROSTER, d)),
    pickSpecies: (i) => set({ speciesIndex: i, skinIndex: 0 }),
    skin: (d) => set(nextSkin(state, ROSTER, d)),
    pickSkin: (i) => set({ speciesIndex: state.speciesIndex, skinIndex: i }),
    confirm,
  });

  function confirm() {
    if (confirming) return;
    confirming = true;
    character?.play('attack');
    setTimeout(() => onConfirm(toSelection(state, ROSTER)), character ? 650 : 0);
  }

  async function set(next: PickerState, force = false) {
    if (!force && next.speciesIndex === state.speciesIndex && next.skinIndex === state.skinIndex) return;
    state = next;
    const { species, skin } = current(state, ROSTER);
    ui.render(species, skin, state.speciesIndex, state.skinIndex);
    glowMat.color.set(species.theme);
    const my = ++token;
    ui.setBusy(true);
    const c = await createCharacter(species, skin).catch(() => null);
    if (my !== token) {
      c?.dispose();
      return;
    }
    ui.setBusy(false);
    if (!c) return;
    character?.dispose();
    character = c;
    holder.add(c.root);
    ui.setPlaceholder(c.isPlaceholder);
    popT = 0;
  }
  set(state, true);

  const canvas = document.querySelector('#app canvas') as HTMLCanvasElement | null;
  let dragging = false;
  let lastX = 0;
  const down = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
  };
  const move = (e: PointerEvent) => {
    if (!dragging) return;
    dragYaw += (e.clientX - lastX) * 0.01;
    lastX = e.clientX;
  };
  const up = () => (dragging = false);
  canvas?.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  return {
    scene,
    camera,
    resize(w, h) {
      const wide = w / h > 1.1;
      camera.position.set(0, 1.5, wide ? 8.8 : 10.5);
      camera.lookAt(0, 1.0, 0);
      if (wide) camera.setViewOffset(w, h, w * 0.2, h * 0.17, w, h);
      else camera.setViewOffset(w, h, 0, h * 0.06, w, h);
    },
    update(dt, t) {
      if (!character) return;
      character.update(dt);
      if (!dragging) dragYaw *= 0.94;
      holder.rotation.y = (reduceMotion ? 0 : Math.sin(t * 0.4) * 0.35) + dragYaw;
      if (popT < 1) {
        popT = Math.min(1, popT + dt * 4);
        const e = 1 - Math.pow(1 - popT, 3);
        holder.scale.setScalar(reduceMotion ? 1 : 0.8 + 0.2 * e + Math.sin(e * Math.PI) * 0.05);
      }
    },
    dispose() {
      token++;
      ui.dispose();
      character?.dispose();
      canvas?.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
    },
  };
}
