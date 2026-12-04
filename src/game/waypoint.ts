import * as THREE from 'three/webgpu';
import { pow, sin, uniform, uv, vec4 } from 'three/tsl';

export type Mark = { x: number; z: number; label: string; kind: 'quest' | 'custom' };

const COLORS = { quest: new THREE.Color('#ffc845'), custom: new THREE.Color('#7fc8ff') };
const CHEVRONS = 7;
const SPACING = 3.2;

/** Distance between points in the world, flat. */
export const flatDist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Where the ground guide points sit: every `spacing` m from the player toward the target, never past it. */
export function guidePoints(from: { x: number; z: number }, to: { x: number; z: number }, n: number, spacing: number, start: number) {
  const d = flatDist(from, to);
  const out: { x: number; z: number; yaw: number }[] = [];
  if (d < 1e-3) return out;
  const ux = (to.x - from.x) / d;
  const uz = (to.z - from.z) / d;
  const yaw = Math.atan2(ux, uz);
  for (let i = 0; i < n; i++) {
    const s = start + i * spacing;
    if (s > d - 2) break;
    out.push({ x: from.x + ux * s, z: from.z + uz * s, yaw });
  }
  return out;
}

/**
 * Guidance to a destination: a tall light pillar standing on it (seen from far off), glowing chevrons on the
 * ground ahead pointing the way, and a screen marker with the distance that rides the screen edge when the
 * destination is behind you. A custom waypoint (set on the map) takes over from the quest marker while set.
 */
export function createWaypoints(scene: THREE.Scene, ui: HTMLElement, heightAt: (x: number, z: number) => number) {
  let quest: Mark | null = null;
  let custom: Mark | null = null;
  const active = () => custom ?? quest;

  // pillar: an open tube, brightest at the ground and fading upward, drawn additively
  const pillarU = { color: uniform(new THREE.Color()), time: uniform(0), fade: uniform(1) };
  const pillarMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
  {
    const y = uv().y;
    const up = pow(y.oneMinus(), 1.6);
    const band = sin(y.mul(40.0).sub(pillarU.time.mul(3.0))).mul(0.25).add(0.75);
    pillarMat.colorNode = vec4(pillarU.color.mul(up).mul(band).mul(1.4).mul(pillarU.fade), 1.0);
  }
  const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 140, 20, 1, true), pillarMat);
  pillar.geometry.translate(0, 70, 0);
  pillar.frustumCulled = false;
  pillar.visible = false;
  pillar.renderOrder = 5;
  scene.add(pillar);

  // ground chevrons
  const chevShape = new THREE.Shape();
  chevShape.moveTo(-0.55, -0.25);
  chevShape.lineTo(0, 0.3);
  chevShape.lineTo(0.55, -0.25);
  chevShape.lineTo(0.55, 0.05);
  chevShape.lineTo(0, 0.6);
  chevShape.lineTo(-0.55, 0.05);
  chevShape.closePath();
  const chevGeo = new THREE.ShapeGeometry(chevShape);
  chevGeo.rotateX(-Math.PI / 2); // lie flat, pointing along +z
  chevGeo.scale(1, 1, -1);
  const chevrons = Array.from({ length: CHEVRONS }, () => {
    const m = new THREE.Mesh(chevGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: '#ffffff' }));
    m.visible = false;
    m.renderOrder = 4;
    scene.add(m);
    return m;
  });

  // screen marker
  const el = document.createElement('div');
  el.className = 'waypoint-mark';
  el.hidden = true;
  el.innerHTML = '<i></i><span class="waypoint-label"></span><strong class="waypoint-dist"></strong>';
  ui.appendChild(el);
  const labelEl = el.querySelector('.waypoint-label') as HTMLElement;
  const distEl = el.querySelector('.waypoint-dist') as HTMLElement;

  const v = new THREE.Vector3();
  let onArrive: ((m: Mark) => void) | null = null;

  return {
    get quest() {
      return quest;
    },
    get custom() {
      return custom;
    },
    get active() {
      return active();
    },
    /** The story's current objective (null for none). */
    setQuest(m: Omit<Mark, 'kind'> | null) {
      quest = m ? { ...m, kind: 'quest' } : null;
    },
    /** A destination the player picked on the map; picking it again clears it. */
    toggleCustom(x: number, z: number) {
      if (custom && flatDist(custom, { x, z }) < 12) custom = null;
      else custom = { x, z, label: 'Waypoint', kind: 'custom' };
    },
    clearCustom() {
      custom = null;
    },
    /** Called when the player reaches the active destination. */
    onArrive(fn: (m: Mark) => void) {
      onArrive = fn;
    },
    update(t: number, player: { x: number; z: number }, camera: THREE.Camera) {
      const m = active();
      if (!m) {
        pillar.visible = false;
        chevrons.forEach((c) => (c.visible = false));
        el.hidden = true;
        return;
      }
      const d = flatDist(player, m);
      if (d < (m.kind === 'custom' ? 8 : 6)) {
        if (m.kind === 'custom') custom = null;
        onArrive?.(m);
        return;
      }
      const color = COLORS[m.kind];
      // pillar on the target: fades out as you close in, so it doesn't wall off the view when you arrive
      pillar.visible = true;
      pillar.position.set(m.x, heightAt(m.x, m.z) - 1, m.z);
      pillarU.color.value.copy(color);
      pillarU.time.value = t;
      pillarU.fade.value = THREE.MathUtils.smoothstep(d, 10, 40);
      // chevrons ahead on the ground, a pulse running along them toward the target
      const pts = guidePoints(player, m, CHEVRONS, SPACING, 3);
      chevrons.forEach((c, i) => {
        const p = pts[i];
        c.visible = !!p;
        if (!p) return;
        c.position.set(p.x, heightAt(p.x, p.z) + 0.08, p.z);
        c.rotation.y = p.yaw;
        const pulse = 0.5 + 0.5 * Math.sin(t * 5 - i * 0.9);
        const mat = c.material as THREE.MeshBasicMaterial;
        mat.color.copy(color);
        mat.opacity = (0.35 + 0.55 * pulse) * (1 - i / (CHEVRONS + 2));
      });
      // screen marker: on the target when in front, pinned to the screen edge otherwise
      v.set(m.x, heightAt(m.x, m.z) + 3, m.z).project(camera);
      let sx = v.x;
      let sy = v.y;
      const behind = v.z > 1;
      if (behind) {
        sx = -sx;
        sy = -sy;
      }
      const edge = behind || Math.abs(sx) > 0.92 || Math.abs(sy) > 0.85;
      if (edge) {
        const k = Math.max(Math.abs(sx) / 0.92, Math.abs(sy) / 0.85, 1e-3);
        sx /= k;
        sy /= k;
        if (behind && Math.abs(sy) < 0.85) sy = -0.85;
      }
      el.hidden = false;
      el.classList.toggle('is-quest', m.kind === 'quest');
      el.classList.toggle('is-edge', edge);
      el.style.left = `${(sx * 0.5 + 0.5) * 100}%`;
      el.style.top = `${(-sy * 0.5 + 0.5) * 100}%`;
      (el.querySelector('i') as HTMLElement).style.transform = edge ? `rotate(${Math.atan2(sx, sy)}rad)` : '';
      if (labelEl.textContent !== m.label) labelEl.textContent = m.label;
      distEl.textContent = d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d)} m`;
    },
    dispose() {
      pillar.removeFromParent();
      pillar.geometry.dispose();
      pillarMat.dispose();
      chevrons.forEach((c) => {
        c.removeFromParent();
        (c.material as THREE.Material).dispose();
      });
      chevGeo.dispose();
      el.remove();
    },
  };
}
