import * as THREE from 'three';
import { createCharacter, type Character } from '../characters/character';
import { COMPANIONS, EMOTES, HEROES } from '../data/roster';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { current, initialState } from '../picker/pickerState';
import { buildWorld, regionName } from '../world/buildWorld';
import { HUB_HEIGHT, WATER_LEVEL, WORLD_HALF, heightAt } from '../world/terrain';
import { followTargets, stepFollower, type Follower } from './follow';
import { createInput } from './input';
import { CROUCH_SPEED, SWIM_SPEED, initActor, startRoll, stepActor, type ActorState } from './actor';
import { RUN_SPEED, WALK_SPEED } from './movement';
import { WEAPON_INFO, comboNext, nextWeapon, type Weapon } from './weapons';
import { mounts } from './weaponMounts';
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

  let player: ActorState = initActor(0, HUB_HEIGHT, 6);
  let weapon: Weapon = sel.weapon ?? 'fists';
  let combo = { step: -1, lastAt: -10 };
  let busyUntil = 0;
  let lastFight = -100;
  let now = 0;
  let held: THREE.Object3D[] = [];
  let backed: THREE.Object3D[] = [];

  async function equip(w: Weapon) {
    weapon = w;
    weaponEl.textContent = WEAPON_INFO[w].label;
    if (!hero) return;
    hero.unmountAll();
    held = [];
    backed = [];
    for (const part of WEAPON_INFO[w].parts) {
      const m = mounts(part.hand, part.headUp);
      const url = `/models/weapons/${part.model}.glb`;
      const [a, b] = await Promise.all([
        hero.mount(url, m.held.bone, part.length, m.held.dir, m.held.face, m.held.offset),
        hero.mount(url, m.back.bone, part.length, m.back.dir, m.back.face, m.back.offset),
      ]);
      if (a) held.push(a);
      if (b) backed.push(b);
    }
  }

  function attack() {
    if (!hero || hero.locked || player.mode === 'swim' || player.mode === 'roll' || !player.grounded) return;
    const info = WEAPON_INFO[weapon];
    combo = comboNext(combo, now, info.attacks.length);
    const d = hero.oneShot(info.attacks[combo.step], 1.25);
    if (!d) return;
    busyUntil = now + d * 0.8;
    lastFight = now;
    player = { ...player, yaw: Math.atan2(-Math.sin(cam.yaw), -Math.cos(cam.yaw)), vx: 0, vz: 0 };
  }

  const onAction = (e: KeyboardEvent) => {
    if (!wheel.hidden) return;
    if (e.code === 'KeyF') attack();
    else if (e.code === 'KeyQ') void equip(nextWeapon(weapon));
    else if (e.code === 'KeyR' && hero && !hero.locked) {
      const r = startRoll(player);
      if (r.mode === 'roll' && player.mode !== 'roll') {
        player = r;
        hero.oneShot('Move_Roll', 1.5);
      }
    }
  };
  const onMouse = (e: MouseEvent) => {
    if (e.button === 0 && document.pointerLockElement === canvas) attack();
  };
  window.addEventListener('keydown', onAction);
  canvas.addEventListener('mousedown', onMouse);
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
    void equip(weapon);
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
    <div class="hud-weapon"><span>Weapon</span><strong class="hud-weapon-name"></strong><kbd>Q</kbd></div>
    <p class="hud-hint">Click to steer the camera. WASD move, Shift sprint, Space jump, C crouch / slide / dive, R roll, click or F attack, Q weapon, B emotes. Esc frees the mouse.</p>
    <div class="hud-cursor" aria-hidden="true"></div>
  `;
  document.getElementById('ui')!.appendChild(hud);
  hud.appendChild(wheel);
  const regionEl = hud.querySelector('.hud-region-name') as HTMLElement;
  const weaponEl = hud.querySelector('.hud-weapon-name') as HTMLElement;
  weaponEl.textContent = WEAPON_INFO[weapon].label;
  const hint = hud.querySelector('.hud-hint') as HTMLElement;
  hud.querySelector('.hud-menu')!.addEventListener('click', () => onExit());
  const hideHint = setTimeout(() => hint.classList.add('is-hidden'), 12000);
  let region = '';

  const focus = new THREE.Vector3();

  return {
    scene,
    camera,
    update(dt, t) {
      now = t;
      const busy = t < busyUntil;
      const move = busy ? { ...input.state, forward: false, back: false, left: false, right: false, jump: false } : input.state;
      player = stepActor(player, move, cam.yaw, dt, heightAt, BOUND, WATER_LEVEL);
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
        const fighting = weapon !== 'fists' || t - lastFight < 5;
        hero.setStance(fighting && player.mode !== 'swim' ? WEAPON_INFO[weapon].stance : null);
        const drawn = t - lastFight < 6;
        held.forEach((o) => (o.visible = drawn && player.mode !== 'swim'));
        backed.forEach((o) => (o.visible = !drawn || player.mode === 'swim'));
        hero.setGrounding(player.mode !== 'swim' && (player.grounded || player.airTime < 0.15));
        if (player.mode === 'swim') hero.play(player.speed > 0.5 ? 'swim' : 'swimIdle', clamp(player.speed / SWIM_SPEED, 0.7, 1.4));
        else if (player.mode === 'crouch' || player.mode === 'slide')
          hero.play(player.speed > 0.3 && player.mode === 'crouch' ? 'crawl' : 'crouch', clamp(player.speed / CROUCH_SPEED, 0.6, 1.3));
        else if (player.mode === 'roll') void 0;
        else if (!player.grounded && player.airTime > 0.25) hero.play('fall');
        else if (!(hero.emoting && player.speed < 0.5)) animFor(hero, player.speed, true);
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
      window.removeEventListener('keydown', onAction);
      canvas.removeEventListener('mousedown', onMouse);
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
