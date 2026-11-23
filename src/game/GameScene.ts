import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import { COMPANIONS, EMOTES, HEROES } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { current, initialState } from '../picker/pickerState';
import { buildWorld, regionName } from '../world/buildWorld';
import { HUB_HEIGHT, WORLD_HALF, heightAt } from '../world/terrain';
import { followTargets, stepFollower, type Follower } from './follow';
import { createInput } from './input';
import { RUN_SPEED, WALK_SPEED, stepPlayer, type PlayerState } from './movement';
import { createThirdPersonCamera } from './thirdPersonCamera';

const BOUND = WORLD_HALF - 6;
const PLAYER_RADIUS = 0.5;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Pick a clip and scale its playback to ground speed so feet don't slide. */
function animFor(c: Character, speed: number, grounded = true) {
  if (!grounded) c.play('idle', 0.4);
  else if (speed > (WALK_SPEED + RUN_SPEED) / 2) c.play('run', clamp(speed / RUN_SPEED, 0.7, 1.4));
  else if (speed > 0.4) c.play('walk', clamp(speed / WALK_SPEED, 0.5, 1.5));
  else c.play('idle');
}

export function createGameView(sel: Selection, onExit: () => void): GameView {
  const { species, skin } = current(initialState(HEROES, sel), HEROES);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1200);
  const world = buildWorld(scene);
  const canvas = document.querySelector('#app canvas') as HTMLCanvasElement;
  const cam = createThirdPersonCamera(camera, canvas, heightAt);
  const input = createInput();
  // Emote wheel: B opens it; click or press 1-9/0 to play; B or Esc closes. Moving cancels an emote.
  const wheel = document.createElement('div');
  wheel.className = 'emote-wheel';
  const order = species.emote ? [species.emote, ...EMOTES.filter((x) => x !== species.emote)] : EMOTES;
  wheel.innerHTML = `<p>Emotes</p><div>${order
    .map((e, i) => `<button type="button" data-emote="${e}"><kbd>${i < 10 ? (i + 1) % 10 : ''}</kbd>${e.replace(/([a-z])([A-Z])/g, '$1 $2')}</button>`)
    .join('')}</div>`;
  wheel.hidden = true;
  const playEmote = (name: string) => {
    wheel.hidden = true;
    if (hero && player.grounded) hero.emote(name);
  };
  wheel.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-emote]');
    if (b) playEmote(b.dataset.emote!);
  });
  const onEmoteKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyB') {
      wheel.hidden = !wheel.hidden;
      if (!wheel.hidden && document.pointerLockElement) document.exitPointerLock();
      return;
    }
    if (wheel.hidden) return;
    if (e.code === 'Escape') wheel.hidden = true;
    const m = /^Digit(\d)$/.exec(e.code);
    if (m) {
      const i = (Number(m[1]) + 9) % 10;
      if (order[i]) playEmote(order[i]);
    }
  };
  window.addEventListener('keydown', onEmoteKey);

  let player: PlayerState = { x: 0, y: HUB_HEIGHT, z: 6, vx: 0, vy: 0, vz: 0, yaw: Math.PI, speed: 0, grounded: true, airTime: 0, jumpBuffer: 0 };
  let hero: Character | null = null;
  let alive = true;

  const party = sel.companions
    .map((id) => COMPANIONS.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const startSlots = followTargets(player, player.yaw, party.length);
  const followers: { state: Follower; char: Character | null }[] = party.map((_, i) => ({
    state: { x: startSlots[i].x, z: startSlots[i].z, yaw: player.yaw, speed: 0 },
    char: null,
  }));

  createCharacter(species, skin).then((c) => {
    if (!alive) return c.dispose();
    hero = c;
    scene.add(c.root);
  });
  party.forEach((sp, i) =>
    createCharacter(sp, sp.skins[0]).then((c) => {
      if (!alive) return c.dispose();
      followers[i].char = c;
      scene.add(c.root);
    }),
  );

  const hud = document.createElement('div');
  hud.className = 'hud';
  hud.innerHTML = `
    <div class="hud-region"><span class="hud-region-name"></span><span class="hud-hero">${species.name}${
      party.length ? ` with ${party.map((p) => p.name).join(' and ')}` : ''
    }</span></div>
    <button class="hud-menu" type="button">Menu</button>
    <p class="hud-hint">Click the world to steer the camera with your mouse. WASD to move, Shift to sprint, Space to jump, B for the emote wheel, scroll to zoom. Esc frees the mouse.</p>
    <div class="hud-cursor" aria-hidden="true"></div>
  `;
  document.getElementById('ui')!.appendChild(hud);
  hud.appendChild(wheel);
  const regionEl = hud.querySelector('.hud-region-name') as HTMLElement;
  const hint = hud.querySelector('.hud-hint') as HTMLElement;
  hud.querySelector('.hud-menu')!.addEventListener('click', () => onExit());
  const hideHint = setTimeout(() => hint.classList.add('is-hidden'), 12000);
  let region = '';

  const focus = new THREE.Vector3();

  return {
    scene,
    camera,
    update(dt, t) {
      player = stepPlayer(player, input.state, cam.yaw, dt, heightAt, BOUND);
      const pushed = world.colliders.resolve(player.x, player.z, PLAYER_RADIUS);
      if (pushed.x !== player.x || pushed.z !== player.z) {
        // slide along obstacles: drop the velocity component pointing into them
        const nx = pushed.x - player.x;
        const nz = pushed.z - player.z;
        const n = Math.hypot(nx, nz) || 1;
        const into = Math.min(0, (player.vx * nx + player.vz * nz) / n);
        player = {
          ...player,
          x: pushed.x,
          z: pushed.z,
          vx: player.vx - (into * nx) / n,
          vz: player.vz - (into * nz) / n,
          y: player.grounded ? heightAt(pushed.x, pushed.z) : player.y,
        };
      }
      focus.set(player.x, player.y, player.z);

      if (hero) {
        hero.root.position.copy(focus);
        hero.root.rotation.y = player.yaw;
        if (!(hero.emoting && player.speed < 0.5)) animFor(hero, player.speed, player.grounded || player.airTime < 0.15);
        hero.update(dt);
      }

      const slots = followTargets(player, player.yaw, followers.length);
      followers.forEach((f, i) => {
        f.state = stepFollower(f.state, slots[i], dt, RUN_SPEED * 1.15);
        const p = world.colliders.resolve(f.state.x, f.state.z, 0.4);
        f.state = { ...f.state, x: p.x, z: p.z };
        if (!f.char) return;
        f.char.root.position.set(f.state.x, heightAt(f.state.x, f.state.z), f.state.z);
        f.char.root.rotation.y = f.state.yaw;
        animFor(f.char, f.state.speed);
        f.char.update(dt);
      });

      cam.update(focus, dt, player.speed / RUN_SPEED);
      world.update(t, focus);

      const name = regionName(player.x, player.z);
      if (name !== region) {
        region = name;
        regionEl.textContent = name;
        regionEl.classList.remove('is-new');
        void regionEl.offsetWidth;
        regionEl.classList.add('is-new');
      }
    },
    dispose() {
      alive = false;
      clearTimeout(hideHint);
      hero?.dispose();
      followers.forEach((f) => f.char?.dispose());
      cam.dispose();
      input.dispose();
      window.removeEventListener('keydown', onEmoteKey);
      hud.remove();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        (Array.isArray(m.material) ? m.material : [m.material]).forEach((x) => x.dispose());
      });
    },
  };
}
