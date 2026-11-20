import * as THREE from 'three';
import { animateIdle, buildCharacter, disposeCharacter } from '../characters/buildCharacter';
import { ROSTER } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { loadSelection } from '../game/selection';
import { current, initialState, nextSkin, nextSpecies, toSelection, type PickerState } from './pickerState';
import { createPickerUI } from './pickerUI';

const RPM = 0.35;

function buildRecord() {
  const g = new THREE.Group();
  const vinyl = new THREE.Mesh(
    new THREE.CylinderGeometry(1.5, 1.5, 0.07, 64),
    new THREE.MeshStandardMaterial({ color: '#2a2238', roughness: 0.35, metalness: 0.2 }),
  );
  vinyl.receiveShadow = true;
  vinyl.position.y = 0.035;
  g.add(vinyl);
  const grooveMat = new THREE.MeshBasicMaterial({ color: '#4a3f60', transparent: true, opacity: 0.55 });
  for (let r = 0.65; r < 1.45; r += 0.09) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + 0.008, 64), grooveMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.072;
    g.add(ring);
  }
  const labelMat = new THREE.MeshStandardMaterial({ color: '#ff9fb5', roughness: 0.9 });
  const label = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.075, 48), labelMat);
  label.position.y = 0.04;
  label.receiveShadow = true;
  g.add(label);
  const base = new THREE.Mesh(
    new THREE.CylinderGeometry(1.62, 1.7, 0.18, 64),
    new THREE.MeshStandardMaterial({ color: '#d9c4e8', roughness: 0.9 }),
  );
  base.position.y = -0.09;
  base.receiveShadow = true;
  return { record: g, base, labelMat };
}

function buildMotes(): THREE.Points {
  const n = 160;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 12;
    pos[i * 3 + 1] = Math.random() * 6;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 8 - 1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 32, 32);
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      color: '#ffe3c9',
      size: 0.09,
      map: new THREE.CanvasTexture(c),
      transparent: true,
      opacity: 0.75,
      depthWrite: false,
    }),
  );
}

export function createPickerView(onConfirm: (sel: Selection) => void): GameView {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight('#c9b8f0', '#f6c3a8', 1.6));
  const sun = new THREE.DirectionalLight('#ffd9bf', 2.4);
  sun.position.set(-3, 6, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 6;
  sun.shadow.camera.left = sun.shadow.camera.bottom = -3;
  sun.shadow.camera.right = sun.shadow.camera.top = 3;
  scene.add(sun);
  const rim = new THREE.DirectionalLight('#9fb4f0', 1.2);
  rim.position.set(3, 3, -4);
  scene.add(rim);

  const stage = new THREE.Group();
  scene.add(stage);
  const { record, base, labelMat } = buildRecord();
  stage.add(base, record);
  const turntable = new THREE.Group();
  turntable.position.y = 0.075;
  stage.add(turntable);

  const motes = buildMotes();
  scene.add(motes);

  let state: PickerState = initialState(ROSTER, loadSelection());
  let character: THREE.Group | null = null;
  let popT = 1;

  const ui = createPickerUI(document.getElementById('ui')!, ROSTER, {
    species: (d) => set(nextSpecies(state, ROSTER, d)),
    pickSpecies: (i) => set({ speciesIndex: i, skinIndex: 0 }),
    skin: (d) => set(nextSkin(state, ROSTER, d)),
    pickSkin: (i) => set({ speciesIndex: state.speciesIndex, skinIndex: i }),
    confirm: () => onConfirm(toSelection(state, ROSTER)),
  });

  function set(next: PickerState) {
    if (character && next.speciesIndex === state.speciesIndex && next.skinIndex === state.skinIndex) return;
    state = next;
    const { species, skin } = current(state, ROSTER);
    if (character) disposeCharacter(character);
    character = buildCharacter(species, skin);
    turntable.add(character);
    labelMat.color.set(skin.palette.accent);
    popT = 0;
    ui.render(species, skin, state.speciesIndex, state.skinIndex);
  }
  set(state);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let wide = true;

  return {
    scene,
    camera,
    resize(w, h) {
      wide = w / h > 1.1;
      stage.position.set(wide ? -1.5 : 0, 0, 0);
      camera.position.set(0, wide ? 2.3 : 2.6, wide ? 7.2 : 9.5);
      camera.lookAt(0, 0.6, 0);
      if (wide) camera.clearViewOffset();
      else camera.setViewOffset(w, h, 0, h * 0.2, w, h);
    },
    update(dt, t) {
      const spin = reduceMotion ? 0 : dt * RPM;
      record.rotation.y += spin;
      turntable.rotation.y += spin;
      if (character) {
        animateIdle(character, t);
        if (popT < 1) {
          popT = Math.min(1, popT + dt * 3.5);
          const e = 1 - Math.pow(1 - popT, 3);
          const s = 0.7 + 0.3 * e + Math.sin(e * Math.PI) * 0.08;
          character.scale.setScalar(reduceMotion ? 1 : s);
        }
      }
      if (!reduceMotion) {
        const p = motes.geometry.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < p.count; i++) {
          let y = p.getY(i) + dt * 0.12;
          if (y > 6) y = 0;
          p.setY(i, y);
          p.setX(i, p.getX(i) + Math.sin(t * 0.5 + i) * dt * 0.05);
        }
        p.needsUpdate = true;
      }
    },
    dispose() {
      ui.dispose();
      if (character) disposeCharacter(character);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
    },
  };
}
