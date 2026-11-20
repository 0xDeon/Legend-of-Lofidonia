import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import { ROSTER } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { loadSelection } from '../game/selection';
import { current, initialState, nextSkin, nextSpecies, toSelection, type PickerState } from '../picker/pickerState';
import { createMenuUI, type Tab } from './menuUI';
import { buildStage } from './stage';

export function createMenuView(onStart: (sel: Selection) => void): GameView {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight('#8fa6ff', '#141a3f', 0.6));
  const key = new THREE.SpotLight('#dfe8ff', 55, 14, Math.PI / 8, 0.6, 1.4);
  key.position.set(0, 7.5, 1.2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#6f8fff', 1.8);
  rim.position.set(-2, 3, -5);
  const rim2 = new THREE.DirectionalLight('#b08bff', 1.0);
  rim2.position.set(3, 2, -4);
  const fill = new THREE.DirectionalLight('#c9d6ff', 0.5);
  fill.position.set(0, 2, 6);
  scene.add(rim, rim2, fill);

  const stage = buildStage(scene);
  const holder = new THREE.Group();
  scene.add(holder);

  const saved = loadSelection();
  let state: PickerState = initialState(ROSTER, saved);
  let character: Character | null = null;
  let token = 0;
  let popT = 1;
  let leaving = false;
  let dragYaw = 0;
  let panelShift = 0;
  let panelTarget = 0;
  let size = { w: 1, h: 1 };

  const ui = createMenuUI(document.getElementById('ui')!, ROSTER, saved !== null, {
    tab: setTab,
    species: (d) => {
      setTab('character');
      set(nextSpecies(state, ROSTER, d));
    },
    pickSpecies: (i) => set({ speciesIndex: i, skinIndex: 0 }),
    skin: (d) => set(nextSkin(state, ROSTER, d)),
    pickSkin: (i) => set({ speciesIndex: state.speciesIndex, skinIndex: i }),
    begin: () => start(toSelection(state, ROSTER)),
    continueGame: () => saved && start(saved),
  });

  function setTab(t: Tab) {
    ui.setTab(t);
    panelTarget = t === 'home' ? 0 : 1;
  }

  function start(sel: Selection) {
    if (leaving) return;
    leaving = true;
    character?.play('attack');
    setTimeout(() => onStart(sel), character ? 650 : 0);
  }

  async function set(next: PickerState, force = false) {
    if (!force && next.speciesIndex === state.speciesIndex && next.skinIndex === state.skinIndex) return;
    state = next;
    const { species, skin } = current(state, ROSTER);
    ui.render(species, skin, state.speciesIndex, state.skinIndex);
    const my = ++token;
    const c = await createCharacter(species, skin).catch(() => null);
    if (my !== token) {
      c?.dispose();
      return;
    }
    if (!c) return;
    character?.dispose();
    character = c;
    holder.add(c.root);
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

  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function frame() {
    const { w, h } = size;
    const wide = w / h > 1.1;
    if (wide) camera.setViewOffset(w, h, w * 0.14 * panelShift, h * 0.06, w, h);
    else camera.setViewOffset(w, h, 0, h * (0.04 + 0.16 * panelShift), w, h);
    camera.updateProjectionMatrix();
  }

  return {
    scene,
    camera,
    resize(w, h) {
      size = { w, h };
      const wide = w / h > 1.1;
      camera.position.set(0, 1.8, wide ? 8.2 : 11);
      camera.lookAt(0, 1.25, 0);
      frame();
    },
    update(dt, t) {
      stage.update(dt, t, still);
      const k = still ? 1 : Math.min(1, dt * 6);
      if (Math.abs(panelTarget - panelShift) > 0.001) {
        panelShift += (panelTarget - panelShift) * k;
        frame();
      }
      if (!character) return;
      character.update(dt);
      if (!dragging) dragYaw *= 0.94;
      holder.rotation.y = dragYaw;
      if (popT < 1) {
        popT = Math.min(1, popT + dt * 4);
        const e = 1 - Math.pow(1 - popT, 3);
        holder.scale.setScalar(still ? 1 : 0.85 + 0.15 * e);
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
        if (m.isMesh || (o as THREE.Points).isPoints) {
          m.geometry.dispose();
          (m.material as THREE.Material).dispose();
        }
      });
    },
  };
}
