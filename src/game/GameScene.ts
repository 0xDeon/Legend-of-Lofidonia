import * as THREE from 'three/webgpu';
import { createCharacter, type Character } from '../characters/character';
import { PARTY_COMPANIONS as COMPANIONS, EMOTES, PLAYABLE_HEROES as HEROES, MAX_COMPANIONS } from '../data/roster';
import { saveSelection } from './selection';
import type { Selection } from '../data/types';
import type { GameView } from '../engine/sceneManager';
import { current, initialState } from '../picker/pickerState';
import { buildHub } from '../world/hub';
import { placeName } from '../world/valleyMap';
import { HUB_HEIGHT, WATER_LEVEL, ground, heightAt } from '../world/terrain';
import { VALLEY_BOUND, VALLEY_SPAWN, buildValleyWorld, pickMood } from '../realism/valley';
import { followTargets, MOUNTED_SPEED, MOUNTED_TELEPORT, stepFollower, type Follower } from './follow';
import { dragFactor, snowDepth, waterDepth } from './terrainDrag';
import { waterDepth as riverDepth } from '../realism/river';
import { createInput } from './input';
import { gamepad, padLabel, type PadKind } from './gamepad';
import { CLIMB_SPEED, CROUCH_SPEED, HORSE_GAIT, SWIM_SPEED, initActor, slopeHere, startRoll, stepActor, type ActorState } from './actor';
import { RUN_SPEED, WALK_SPEED } from './movement';
import { WEAPONS, WEAPON_INFO, nextWeapon, type Weapon } from './weapons';
import { ATTACK_SPEED, MOVESETS, blocks, chooseAttack, comboStep, type Move } from './moveset';
import { inArc, weaponHit } from './combat';
import { createRivals, onlookers, rayToRival, type Foes } from './rivals';
import { createEnemies, popNumber } from './enemies';
import { createMinimap } from './minimap';
import { createWaypoints, type Mark } from './waypoint';
import { createStory } from '../story/story';
import { owned } from '../economy/owned';
import { createStables, horseGait, makeHorse, seatRider, STABLES, unseatRider, type Horse, type HorseBody } from './stables';
import type { HorseRig } from './horseRig';
import { createGameAudio } from './gameAudio';
import { createHorseAudio } from './horseAudio';
import { audio } from '../engine/audio';
import { createCombatFx } from './combatFx';
import { createSpellFx } from './spellFx';
import { createCaster, type Caster } from './spellcast';
import { createSigils } from './sigils';
import { createDestruction } from './destruction';
import { SPELLS, SPELL_ORDER, cooldownShare, type SpellId } from './spells';
import { spellIcon } from './spellIcons';
import { quality } from '../engine/quality';
import { mounts } from './weaponMounts';
import { createThirdPersonCamera } from './thirdPersonCamera';
import { ARROW_DAMAGE, ARROW_SPEED, createBow, segmentNear } from './bow';
import { net, type SessionStart } from '../net/client';
import type { Relay } from '../net/protocol';
import { createRemotePlayers } from '../net/remotePlayers';
import { register as wearing, restoreLoadout } from '../characters/outfits/wardrobe';
import { createWardrobeMenu } from './wardrobeMenu';

/** Play area: the realism valley. */
const BOUND = VALLEY_BOUND;
/** Length of a game day (s), for the dev ?hour setting. */
const DAY_SECONDS = 720;
const PLAYER_RADIUS = 0.5;
const MAX_HP = 100;
const SPAWN = { x: 0, z: 6 };
/** Duels: how far from the middle players start (m), and how long they are safe on getting up (s). */
const ARENA_RING = 11;
const SAFE_SECONDS = 3;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Continuous gait blended by ground speed, strides scaled so feet don't slide. */
function animFor(c: Character, speed: number) {
  c.locomote(speed, WALK_SPEED, RUN_SPEED);
}

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** How a points toast names what was taken. */
const POINT_NAMES: Record<string, string> = { ghoul: 'Hexed Goblin', brute: 'Rust Golem', rabbit: 'hare', squirrel: 'squirrel', rat: 'rat', deer: 'elk' };

export function createGameView(sel: Selection, leaveGame: () => void, session?: SessionStart): GameView {
  // online: heading back to the menu leaves the session (the leader's leaving ends it for everyone)
  const onExit = () => {
    if (session) net.send({ t: 'session.end' });
    leaveGame();
  };
  // online: the host's game runs the enemies; expedition sessions score points
  const isHost = !session || session.host === net.state.user;
  const expedition = session?.mode === 'expedition';
  // duels: the same world without its camps, where the other players are who you fight
  const duel = session?.mode === 'pvp';
  const { species, skin } = current(initialState(HEROES, sel), HEROES);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1200);
  const valley = buildValleyWorld(scene, heightAt, buildHub, pickMood());
  const world = valley;
  const stables = createStables(scene, heightAt, world.colliders, owned.horses.slice(0, 10));
  const horseSounds = createHorseAudio(heightAt);
  /** The horse being ridden, if any. */
  let riding: Horse | null = null;
  /** The horse last ridden: the one that comes when you whistle. */
  let lastHorse: Horse | null = null;
  const canvas = document.querySelector('#app canvas') as HTMLCanvasElement;
  const cam = createThirdPersonCamera(camera, canvas, heightAt, species.height);
  // at golden hour the valley opens looking into the low sun, the meadow backlit; by day and by night
  // the light comes over the shoulder, so the trees and flowers ahead are lit
  if (!new URLSearchParams(location.search).has('yaw'))
    void valley.skyReady.then(() => {
      const into = Math.atan2(-valley.sunDir.x, -valley.sunDir.z);
      if (duel) cam.face(player.yaw + Math.PI, 1);
      else cam.face(valley.mood === 'golden' ? into : into + Math.PI, 1);
    });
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
    if (map.open) return;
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
  // Wardrobe (heroes dressed from an outfit kit): ~ (Backquote) opens it; ~ or Esc closes. The camera turns to face
  // the hero.
  let wardrobe: ReturnType<typeof createWardrobeMenu> | null = null;
  const leaveWardrobe: (() => void)[] = [];
  const onWardrobeKey = (e: KeyboardEvent) => {
    if (!wardrobe || map.open) return;
    if (e.code === 'Backquote') {
      wheel.hidden = true;
      wardrobe.toggle();
      if (wardrobe.open && document.pointerLockElement) document.exitPointerLock();
    } else if (e.code === 'Escape') wardrobe.close();
  };
  window.addEventListener('keydown', onWardrobeKey);

  let player: ActorState = initActor(VALLEY_SPAWN.x, heightAt(VALLEY_SPAWN.x, VALLEY_SPAWN.z), VALLEY_SPAWN.z);
  // Dev: ?spawn=x,z&hour=0..1 to inspect a biome or time of day.
  const devQ = import.meta.env.DEV ? new URLSearchParams(location.search) : null;
  const devSpawn = devQ?.get('spawn')?.split(',').map(Number);
  if (devSpawn?.length === 2) player = initActor(devSpawn[0], heightAt(devSpawn[0], devSpawn[1]), devSpawn[1]);
  /** A spot on a ring in the open meadow, facing the middle, so duellists start apart and in sight. */
  const arenaSpot = () => {
    const a = Math.random() * Math.PI * 2;
    const p = world.colliders.resolve(VALLEY_SPAWN.x + Math.sin(a) * ARENA_RING, VALLEY_SPAWN.z + Math.cos(a) * ARENA_RING, PLAYER_RADIUS);
    return { ...initActor(p.x, heightAt(p.x, p.z), p.z), yaw: Math.atan2(VALLEY_SPAWN.x - p.x, VALLEY_SPAWN.z - p.z) };
  };
  if (duel) player = arenaSpot();
  /** Duels: no blow lands before this, while the world loads and just after getting back up. */
  let safeUntil = 0;
  let kos = 0;
  const loaderEl = document.getElementById('loader');
  const devHour = devQ?.get('hour');
  // the day opens at golden hour, held there until the world has finished loading
  const OPEN_HOUR = 0.72;
  const hourAt = ((devHour ? Number(devHour) : OPEN_HOUR) - 0.33) * DAY_SECONDS;
  let timeShift = hourAt;
  let hourPinned = false;
  const devWx = devQ?.get('wx') as 'rain' | 'snow' | 'storm' | null | undefined;
  if (devWx) world.forceWeather(devWx);
  if (import.meta.env.DEV) Object.assign(window, { __env: world.env, __scene: scene, __ground: heightAt, __wildlife: world.wildlifeGroup });
  let weapon: Weapon = sel.weapon ?? 'fists';
  let combo = { step: -1, endsAt: -10 };
  let queued: { heavy: boolean; at: number } | null = null;
  let blockHeld = { mouse: false, key: false, pad: false };
  let padSprint = false;
  let blocking = false;
  let wasBlocking = false;
  // a block raised just before the blow lands is a parry
  let blockAt = -10;
  const PARRY_WINDOW = 0.25;
  // lock-on (Tab): the camera keeps this enemy framed and attacks go for it
  let lockId: number | null = null;
  let busyUntil = 0;
  let attackEnd = 0;
  let lastFight = -100;
  let now = 0;
  let hp = MAX_HP;
  let hurtAt = -100;
  let deadUntil = 0;
  let pending: { at: number; w: Weapon; move: Move }[] = [];
  let held: THREE.Object3D[] = [];
  let backed: THREE.Object3D[] = [];

  let bowHinted = false;
  /** The crosshair flashes when an arrow lands on something. */
  let hitTimer = 0;
  function hitMark() {
    const c = hud.querySelector('.hud-cursor');
    c?.classList.add('is-hit');
    clearTimeout(hitTimer);
    hitTimer = window.setTimeout(() => c?.classList.remove('is-hit'), 220);
  }
  async function equip(w: Weapon) {
    if (w !== weapon && w !== 'fists') sounds.draw();
    weapon = w;
    slotEls.forEach((b) => b.classList.toggle('is-on', b.dataset.weapon === w));
    if (w === 'bow' && !bowHinted) {
      bowHinted = true;
      toast(gamepad.kind ? 'Bow: hold LT to draw, RT to shoot' : 'Bow: hold right mouse or V to draw, click or F to shoot (click the game first to capture the mouse)');
    }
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

  /** Attack for the situation: combo on the ground, running attack when sprinting, air and slide attacks, heavy on E. */
  /** H: climb onto the nearest free horse, or get off the one you are on. */
  /** Share of full speed left in deep snow or wading through the marsh. */
  const dragAt = (x: number, z: number) => {
    const g = heightAt(x, z);
    return dragFactor(snowDepth(x, z, g), Math.max(waterDepth(x, z, g), riverDepth(g)));
  };
  /** Rings and splashes on the marsh, river or lake round anyone wading through it. */
  const wadeAt = (x: number, z: number, speed: number) => {
    const g = heightAt(x, z);
    if (waterDepth(x, z, g) > 0.05) valley.wade(x, z, speed);
    else if (riverDepth(g) > 0.05) valley.wade(x, z, speed, 0);
  };
  /** Prints in deep snow: a foot (or hoof) each stride, left and right in turn. */
  const strides = new Map<unknown, { x: number; z: number; side: number }>();
  const treadAt = (key: unknown, x: number, z: number, yaw: number, hoof: boolean) => {
    if (snowDepth(x, z, heightAt(x, z)) <= 0.05) return;
    const s = strides.get(key) ?? { x: x + 99, z, side: 1 };
    strides.set(key, s);
    if (Math.hypot(x - s.x, z - s.z) < (hoof ? 0.8 : 0.6)) return;
    s.x = x;
    s.z = z;
    s.side = -s.side;
    const off = (hoof ? 0.25 : 0.14) * s.side;
    valley.tread(x + Math.cos(yaw) * off, z - Math.sin(yaw) * off, hoof ? 0.35 : 0.25);
  };
  function toggleRide() {
    if (!hero || deadUntil) return;
    if (riding) {
      const side = player.yaw + Math.PI / 2;
      riding.ridden = false;
      riding = null;
      player = { ...player, x: player.x + Math.sin(side) * 1.6, z: player.z + Math.cos(side) * 1.6, vx: 0, vz: 0, speed: 0 };
      unseatRider(hero);
      return;
    }
    if (player.mode !== 'ground' || !player.grounded) return;
    const h = stables.nearestFree(player.x, player.z, 3.2);
    if (!h) return;
    h.ridden = true;
    riding = h;
    lastHorse = h;
    player = { ...player, x: h.x, z: h.z, yaw: h.yaw, vx: 0, vz: 0, speed: 0 };
    toast('Riding: W to trot, Shift to gallop, H to get off');
  }

  /** J, or hold d-pad down: whistle, and your horse runs over to stand beside you. */
  function whistle() {
    if (!hero || deadUntil || riding) return;
    horseSounds.whistle();
    const h = stables.call(player, lastHorse);
    if (!h) return;
    lastHorse = h;
    toast('You whistle for your horse');
  }

  function attack(heavy = false) {
    if (riding) return;
    if (weapon === 'bow' && !heavy) return shoot();
    if (!hero || deadUntil || player.mode === 'swim' || player.mode === 'roll' || player.mode === 'climb') return;
    if (now < busyUntil) {
      queued = { heavy, at: now }; // buffer the press; it fires when the swing allows a follow-up
      return;
    }
    const air = !player.grounded && player.airTime > 0.1;
    const sprint = player.grounded && player.speed > RUN_SPEED * 0.8 && player.mode === 'ground';
    const slide = player.mode === 'slide';
    const set = MOVESETS[weapon];
    const next = comboStep(combo, now, 0, set.combo.length);
    const move = chooseAttack(weapon, { air, sprint, slide, heavy }, next.step);
    const d = hero.oneShot(move.clip, move.rate * ATTACK_SPEED);
    if (!d) return;
    if (move === set.combo[next.step % set.combo.length]) combo = { step: next.step, endsAt: now + d };
    else combo = { step: -1, endsAt: now };
    // the next swing, a roll or a step can cut in as soon as this one has landed
    busyUntil = now + d * Math.min(0.6, move.hitAt + 0.1);
    attackEnd = now + d;
    queued = null;
    pending.push({ at: now + d * move.hitAt, w: weapon, move });
    safeUntil = Math.min(safeUntil, now);
    fx.swing(held[0] ?? null, now + d * Math.max(0, move.hitAt - 0.22), now + d * (move.hitAt + 0.12), heavy || weapon === 'great');
    sounds.swing(heavy || weapon === 'great' || weapon === 'axe');
    lastFight = now;
    const reach = weaponHit(weapon).range + move.reach + 2.5;
    const locked = lockId !== null ? foes.find(lockId) : null;
    const target = (locked && Math.hypot(locked.x - player.x, locked.z - player.z) < reach ? locked : null) ?? foes.nearest(player.x, player.z, reach) ?? world.hunt.nearest(player.x, player.z, reach);
    const yaw = target ? Math.atan2(target.x - player.x, target.z - player.z) : Math.atan2(-Math.sin(cam.yaw), -Math.cos(cam.yaw));
    // running and slide attacks keep some momentum; air attacks keep falling
    const keep = sprint || slide ? 0.55 : air ? 1 : 0;
    player = { ...player, yaw, vx: player.vx * keep, vz: player.vz * keep, mode: slide ? 'ground' : player.mode };
  }

  /** Loose an arrow if drawn far enough; otherwise snap into a quick draw that looses by itself. */
  function shoot() {
    if (!hero || deadUntil || !canAim()) return;
    if (now - lastShot < 0.35) return;
    if (draw >= 0.35) loose();
    else if (!quickShotAt) quickShotAt = now + 0.45;
  }

  function canAim() {
    return player.grounded && (player.mode === 'ground' || player.mode === 'crouch');
  }

  /** Where the crosshair points: march along the camera ray to the ground, up to 200 m, or the animal in the way. */
  function aimTarget(out: THREE.Vector3) {
    camera.getWorldDirection(aimDir);
    out.copy(camera.position);
    let d = 0;
    while (d < 260) {
      d += 1.5;
      out.addScaledVector(aimDir, 1.5);
      if (out.y < heightAt(out.x, out.z)) break;
    }
    // game under the crosshair: aim at it, not at the ground beyond (the arrow would be lobbed over)
    let prey = world.hunt.ray(camera.position, aimDir, d);
    if (duel && remotes) prey = rayToRival(camera.position, aimDir, Math.min(prey, d), remotes.rivals(), heightAt);
    if (prey < d) out.copy(camera.position).addScaledVector(aimDir, prey + 0.1);
    return out;
  }

  function loose() {
    if (!hero) return;
    const nock = hero.root.getObjectByName('hand_r')!.getWorldPosition(new THREE.Vector3());
    const target = aimTarget(new THREE.Vector3());
    const power = Math.max(0.35, draw);
    const speed = ARROW_SPEED[0] + (ARROW_SPEED[1] - ARROW_SPEED[0]) * power;
    // aim a little high to make up for the drop over the distance
    const dist = nock.distanceTo(target);
    const fall = 0.5 * 9.8 * (dist / speed) ** 2;
    const dir = target.clone().setY(target.y + fall).sub(nock).normalize();
    bow.fire(nock.addScaledVector(dir, 0.35), dir, speed, ARROW_DAMAGE * (0.4 + 0.6 * power));
    if (duel) {
      safeUntil = Math.min(safeUntil, now);
      net.send({ t: 'relay', data: { k: 'arrow', p: trio(nock), d: trio(dir), v: speed } });
    }
    if (import.meta.env.DEV) (window as unknown as { __shots: number }).__shots = ((window as unknown as { __shots?: number }).__shots ?? 0) + 1;
    cam.shake(0.18 + 0.2 * power);
    draw = 0;
    lastShot = now;
    quickShotAt = 0;
  }

  function roll() {
    if (!hero || deadUntil) return;
    const r = startRoll(player);
    if (r.mode !== 'roll' || player.mode === 'roll') return;
    const running = player.speed > RUN_SPEED * 0.75;
    player = r;
    queued = null;
    busyUntil = 0;
    attackEnd = 0;
    pending = [];
    hero.oneShot(running ? 'Move_RunRoll' : 'Move_Roll', running ? 2.4 : 1.5);
    sounds.update(player, world.env, 0, now, !!riding);
  }

  const onAction = (e: KeyboardEvent) => {
    if (!wheel.hidden || map.open) return;
    // story: T talks; while a conversation is open, T or Space moves it on
    if ((e.code === 'KeyT' || (e.code === 'Space' && story?.talking)) && story?.talk(player)) {
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyH') {
      toggleRide();
      return;
    }
    if (e.code === 'KeyJ') {
      whistle();
      return;
    }
    const spell = SPELL_ORDER.find((id) => SPELLS[id].key === e.code);
    if (spell) {
      if (!e.repeat) caster.press(spell);
      return;
    }
    const slot = /^Digit([1-5])$/.exec(e.code);
    if (e.code === 'KeyF') attack();
    else if (e.code === 'KeyE') attack(true);
    else if (e.code === 'KeyV') blockHeld.key = true;
    else if (e.code === 'KeyQ') void equip(nextWeapon(weapon));
    else if (slot && WEAPONS[Number(slot[1]) - 1] !== weapon) void equip(WEAPONS[Number(slot[1]) - 1]);
    else if (e.code === 'KeyR') roll();
    else if (e.code === 'Tab') {
      e.preventDefault();
      lockId = lockId === null ? (foes.nearest(player.x, player.z, 22)?.id ?? null) : null;
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    if (e.code === 'KeyV') blockHeld.key = false;
    const spell = SPELL_ORDER.find((id) => SPELLS[id].key === e.code);
    if (spell) caster.release(spell);
  };
  const onMouse = (e: MouseEvent) => {
    if (document.pointerLockElement !== canvas) return;
    if (e.button === 0 && story?.talking) story.talk(player);
    else if (e.button === 0) attack();
    if (e.button === 2) blockHeld.mouse = true;
  };
  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 2) blockHeld.mouse = false;
  };
  // Controller spells: hold RB and press a button
  const PAD_SPELLS: Partial<Record<Parameters<typeof gamepad.held>[0], SpellId>> = { rt: 'fire', west: 'sever', east: 'shear', north: 'eclipse', left: 'explosion', up: 'singularity', down: 'tornado', right: 'thunder', l3: 'ascend' };
  const padHolds = new Map<SpellId, Parameters<typeof gamepad.held>[0]>();
  let rbSpell = false;
  let rbWas = false;
  let padKindShown: PadKind | null | undefined;
  // Controller: the emote wheel takes the d-pad while it is open, otherwise buttons map to actions.
  let whistleHeldAt = 0;
  let wheelPick = 0;
  const wheelButtons = () => [...wheel.querySelectorAll<HTMLButtonElement>('button[data-emote]')];
  const markWheel = () => wheelButtons().forEach((b, i) => b.classList.toggle('is-pad', i === wheelPick));
  const shiftWeapon = (step: number) => void equip(WEAPONS[(WEAPONS.indexOf(weapon) + step + WEAPONS.length) % WEAPONS.length]);
  const toggleMap = () => {
    if (!map.open) {
      wheel.hidden = true;
      wardrobe?.close();
    }
    map.toggle(gamepad.kind ? `${padLabel(gamepad.kind, 'east')} or ${padLabel(gamepad.kind, 'select')}` : 'M or Esc');
    if (map.open && document.pointerLockElement) document.exitPointerLock();
  };
  const onMapKey = (e: KeyboardEvent) => {
    if (e.code === 'KeyM' && !e.shiftKey) toggleMap();
    else if (e.code === 'Escape' && map.open) map.close();
  };
  window.addEventListener('keydown', onMapKey);
  const offPad = gamepad.onPress((b) => {
    if (map.open) {
      if (b === 'east' || b === 'select') map.close();
      return;
    }
    // a conversation takes A and d-pad down; otherwise d-pad down is the context button: talk, or get on / off a horse
    if (story?.talking && (b === 'south' || b === 'down')) {
      story.talk(player);
      return;
    }
    if (b === 'select') return toggleMap();
    if (b === 'down' && wheel.hidden && !gamepad.held('rb')) {
      if (story?.talk(player)) return;
      const was = riding;
      toggleRide();
      // nothing to talk to or ride: holding the button on whistles for the horse
      if (riding === was) whistleHeldAt = now;
      return;
    }
    if (!wheel.hidden) {
      const step = ({ left: -1, right: 1, up: -4, down: 4 } as Record<string, number>)[b];
      if (step) {
        wheelPick = clamp(wheelPick + step, 0, order.length - 1);
        markWheel();
      } else if (b === 'south') playEmote(order[wheelPick]);
      else if (b === 'east') wheel.hidden = true;
      return;
    }
    if (b === 'rb') {
      rbSpell = false;
      return;
    }
    if (gamepad.held('rb')) {
      const id = PAD_SPELLS[b];
      if (id) {
        rbSpell = true;
        caster.press(id);
        if (SPELLS[id].hold || SPELLS[id].aim) padHolds.set(id, b);
      }
      return;
    }
    if (b === 'west' || b === 'rt') attack();
    else if (b === 'north') attack(true);
    else if (b === 'east') roll();
    else if (b === 'right') shiftWeapon(1);
    else if (b === 'left') shiftWeapon(-1);
    else if (b === 'l3') padSprint = !padSprint;
    else if (b === 'r3') cam.cycleZoom();
    else if (b === 'up') {
      wheel.hidden = false;
      wheelPick = 0;
      markWheel();
      if (document.pointerLockElement) document.exitPointerLock();
    } else if (b === 'start') onExit();
  });
  window.addEventListener('keydown', onAction);
  window.addEventListener('keyup', onKeyUp);
  canvas.addEventListener('mousedown', onMouse);
  window.addEventListener('mouseup', onMouseUp);
  let hero: Character | null = null;
  const bow = createBow(scene);
  const aimDir = new THREE.Vector3();
  const aimPoint = new THREE.Vector3();
  const aimSent = new THREE.Vector3();
  const canBeHit = () => !deadUntil && player.mode !== 'roll' && now >= safeUntil;
  const bowFacing = new THREE.Vector3();
  let draw = 0;
  let aiming = false;
  let quickShotAt = 0;
  let lastShot = -10;
  const climbUp = new THREE.Vector3();
  const climbNormal = new THREE.Vector3();
  let climbPhase = 0;
  let alive = true;

  const party = sel.companions
    .map((id) => COMPANIONS.find((c) => c.id === id))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const startSlots = followTargets(player, player.yaw, party.length);
  /** A companion following the player, with their own horse while the player rides. */
  type Companion = { state: Follower; char: Character | null; horse: { rig: HorseRig; body: HorseBody } | 'loading' | null };
  const followers: Companion[] = party.map((_, i) => ({
    state: { x: startSlots[i].x, z: startSlots[i].z, yaw: player.yaw, speed: 0 },
    char: null,
    horse: null,
  }));
  /** Off their horse: back on foot, and the horse goes. */
  function dismountCompanion(f: Companion) {
    if (f.horse && f.horse !== 'loading') {
      f.horse.rig.object.removeFromParent();
      if (f.char) unseatRider(f.char);
    }
    f.horse = null;
  }
  /** Each companion with a horse under them while the player rides, on foot otherwise. */
  function stepCompanion(f: Companion, slot: { x: number; z: number }, dt: number) {
    if (riding && !f.horse) {
      f.horse = 'loading';
      void makeHorse().then((h) => {
        if (!alive || f.horse !== 'loading') return;
        f.horse = h;
        scene.add(h.rig.object);
      });
    } else if (!riding && f.horse) dismountCompanion(f);
    const horse = f.horse && f.horse !== 'loading' ? f.horse : null;
    const fd = dragAt(f.state.x, f.state.z);
    f.state = horse ? stepFollower(f.state, slot, dt, MOUNTED_SPEED * fd, MOUNTED_TELEPORT) : stepFollower(f.state, slot, dt, RUN_SPEED * 1.15 * fd);
    const r = horse ? 0.9 : 0.4;
    const c0 = world.colliders.resolve(f.state.x, f.state.z, r);
    const p = stables.pushOut(c0.x, c0.z, r);
    f.state = { ...f.state, x: p.x, z: p.z };
    wadeAt(f.state.x, f.state.z, f.state.speed);
    treadAt(f, f.state.x, f.state.z, f.state.yaw, !!horse);
    if (!f.char) return;
    const ground = heightAt(f.state.x, f.state.z);
    if (horse) {
      horse.rig.object.position.set(f.state.x, ground, f.state.z);
      horse.rig.object.rotation.y = f.state.yaw;
      horseGait(horse.rig, f.state.speed, dragAt(f.state.x, f.state.z));
      horse.rig.update(dt);
      horse.body.update();
      seatRider(f.char, horse.body, f.state.yaw, f.state.speed, dt);
    } else {
      f.char.root.position.set(f.state.x, ground, f.state.z);
      f.char.drive({ speed: f.state.speed, turn: dt > 0 ? wrapAngle(f.state.yaw - f.char.root.rotation.y) / dt : 0 });
      f.char.root.rotation.y = f.state.yaw;
      animFor(f.char, f.state.speed);
    }
    f.char.update(dt);
  }
  /** A story companion joins: they appear beside you and stay in your saved party (the oldest makes room). */
  function joinCompanion(id: string) {
    const sp = COMPANIONS.find((c) => c.id === id);
    if (!sp || party.some((p) => p.id === id)) return;
    if (party.length >= MAX_COMPANIONS) {
      party.shift();
      const old = followers.shift();
      if (old) dismountCompanion(old);
      old?.char?.dispose();
      old?.char?.root.removeFromParent();
    }
    party.push(sp);
    const f: Companion = { state: { x: player.x - 1.5, z: player.z - 1.5, yaw: player.yaw, speed: 0 }, char: null, horse: null };
    followers.push(f);
    void createCharacter(sp, sp.skins[0]).then((c) => {
      if (!alive) return c.dispose();
      f.char = c;
      if (c.outfit) leaveWardrobe.push(wearing(sp.id, c.outfit));
      scene.add(c.root);
    });
    saveSelection({ ...sel, companions: party.map((p) => p.id) });
  }

  createCharacter(species, skin).then((c) => {
    if (!alive) return c.dispose();
    hero = c;
    if (session) {
      // other players see our attacks, rolls, hits and emotes
      const shot = c.oneShot.bind(c);
      c.oneShot = (name, rate, lock, hold) => {
        net.send({ t: 'relay', data: { k: 'act', name, rate } });
        return shot(name, rate, lock, hold);
      };
    }
    if (import.meta.env.DEV) {
      const log: string[] = ((window as unknown as { __moves: string[] }).__moves = []);
      const one = c.oneShot.bind(c);
      c.oneShot = (n, r, l) => (log.push(n), one(n, r, l));
      (window as unknown as { __blocking: () => boolean }).__blocking = () => blocking;
      (window as unknown as { __speed: () => string }).__speed = () => `${player.speed.toFixed(2)} ${player.mode} ${player.grounded}`;
      // ?outfits: the outfit panel for a hero built from an outfit kit
      if (c.outfit && devQ?.has('outfits')) {
        (window as unknown as { __outfit: unknown }).__outfit = c.outfit;
        void import('../dev/outfitPanel').then((p) => p.createOutfitPanel(c.outfit!));
      }
    }
    if (c.outfit) {
      const outfit = c.outfit;
      // dressed in the kit's default first (its height sets the hero's scale), then in what was saved
      void restoreLoadout(species.id, outfit).finally(() => alive && leaveWardrobe.push(wearing(species.id, outfit, true)));
      if (outfit.pieces.length > 1) wardrobe = createWardrobeMenu(hud, outfit, '~ or Esc closes');
    }
    scene.add(c.root);
    void equip(weapon);
  });
  party.forEach((sp, i) =>
    createCharacter(sp, sp.skins[0]).then((c) => {
      if (!alive) return c.dispose();
      followers[i].char = c;
      if (c.outfit) leaveWardrobe.push(wearing(sp.id, c.outfit));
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
    <div class="hud-loadout">
      <div class="hud-hp"><span class="hud-hp-label">${species.name}</span><div class="hud-hp-bar"><i></i><b></b></div><strong class="hud-hp-num">${MAX_HP}</strong><div class="hud-stamina is-full"><b></b></div></div>
      <div class="hud-slots">${WEAPONS.map(
        (w, i) => `<div class="hud-slot" data-weapon="${w}"><kbd>${i + 1}</kbd><img src="/icons/${w}.svg" alt="" /><span>${WEAPON_INFO[w].label}</span></div>`,
      ).join('')}<div class="hud-slot hud-slot-key"><kbd>Q</kbd><span>Swap</span></div></div>
    </div>
    <div class="hud-vignette"></div>
    <div class="hud-underwater" aria-hidden="true"></div>
    <div class="hud-points"${expedition ? '' : ' hidden'}><span>Expedition</span><strong>${net.state.points}</strong><em>pts</em></div>
    <div class="hud-score"${duel ? '' : ' hidden'}></div>
    <div class="hud-game" hidden><span class="hud-game-label">Game</span><strong class="hud-game-count">0</strong></div>
    <div class="hud-toast" aria-live="polite"></div>
    <div class="hud-dead" hidden><strong>Defeated</strong><span>${duel ? 'Back on your feet in a moment' : 'Returning to Frostfall Village'}</span></div>
    <p class="hud-hint"></p>
    <div class="hud-cursor" aria-hidden="true"></div>
  `;
  document.getElementById('ui')!.appendChild(hud);
  hud.appendChild(wheel);
  const regionEl = hud.querySelector('.hud-region-name') as HTMLElement;
  const slotEls = [...hud.querySelectorAll<HTMLElement>('.hud-slot[data-weapon]')];
  slotEls.forEach((b) => b.classList.toggle('is-on', b.dataset.weapon === weapon));
  const hpBar = hud.querySelector('.hud-hp-bar b') as HTMLElement;
  const hpLag = hud.querySelector('.hud-hp-bar i') as HTMLElement;
  const hpNum = hud.querySelector('.hud-hp-num') as HTMLElement;
  const staminaEl = hud.querySelector('.hud-stamina') as HTMLElement;
  const staminaBar = staminaEl.querySelector('b') as HTMLElement;
  const vignette = hud.querySelector('.hud-vignette') as HTMLElement;
  const deadEl = hud.querySelector('.hud-dead') as HTMLElement;
  const gameEl = hud.querySelector('.hud-game') as HTMLElement;
  const gameCount = hud.querySelector('.hud-game-count') as HTMLElement;
  const toastEl = hud.querySelector('.hud-toast') as HTMLElement;
  const pointsEl = hud.querySelector('.hud-points strong') as HTMLElement;
  const underwaterEl = hud.querySelector('.hud-underwater') as HTMLElement;
  let swimHinted = false;
  const bag = new Map<string, number>();
  let toastTimer = 0;
  const remotes = session && net.state.user ? createRemotePlayers(scene, document.getElementById('ui')!, session, net.state.user) : null;
  let sendT = 0;
  let foeT = 0;
  /** expedition: animals you bring down score for the party */
  const scoreGame = (kinds: string[]) => {
    if (expedition) for (const kind of kinds) net.send({ t: 'score', why: 'game', kind });
  };
  type Blow = { x: number; z: number; id?: number; heavy?: boolean; by?: string; knock?: number; up?: number };
  const hurtQueue: (Blow & { dmg: number })[] = [];
  const scoreEl = hud.querySelector('.hud-score') as HTMLElement;
  const trio = (p: THREE.Vector3) => p.toArray().map((n) => Math.round(n * 1000) / 1000) as [number, number, number];
  let scoreShown = '';
  /** Duels: the room code and everyone's knockouts, most first. */
  function showScore() {
    const rows = [{ user: net.state.user ?? '', kos }, ...(remotes?.scores() ?? [])].sort((a, b) => b.kos - a.kos);
    const next = JSON.stringify([rows, net.state.party?.code]);
    if (next === scoreShown) return;
    scoreShown = next;
    scoreEl.replaceChildren(
      ...rows.map((r) => {
        const el = document.createElement('div');
        el.classList.toggle('is-me', r.user === net.state.user);
        const n = document.createElement('strong');
        n.textContent = `${r.kos}`;
        el.append(r.user, n);
        return el;
      }),
    );
    if (net.state.party?.code) {
      const el = document.createElement('span');
      el.textContent = `Room ${net.state.party.code}`;
      scoreEl.append(el);
    }
  }
  // hit-stop: for a split second after a blow lands, the fighters all but freeze, so the hit has weight
  let stopUntil = 0;
  const hitStop = (secs: number) => (stopUntil = Math.max(stopUntil, now + secs));
  // slow motion: big spells slow the fight around them for a moment
  let slowUntil = 0;
  let slowScale = 1;
  const slow = (scale: number, secs: number) => {
    slowScale = now < slowUntil ? Math.min(slowScale, scale) : scale;
    slowUntil = Math.max(slowUntil, now + secs);
  };
  const timeScale = () => (now < stopUntil ? 0.05 : now < slowUntil ? slowScale : 1);
  if (import.meta.env.DEV)
    Object.assign(window, {
      __foes: () => enemies.snapshot(),
      __strikeFoe: (id: number, dmg: number) => enemies.hit((e) => e.id === id, dmg, 1, player, camera, true),
      __teleport: (x: number, z: number) => (player = initActor(x, heightAt(x, z), z)),
      __story: () => story?.progress,
      __talk: () => story?.talk(player),
      __ride: () => (toggleRide(), riding !== null),
      __whistle: () => whistle(),
      __followers: () => followers.map((f) => ({ x: f.state.x, z: f.state.z, speed: f.state.speed, mounted: !!f.horse && f.horse !== 'loading' })),
      __pos: () => [player.x, player.z, player.speed],
      __stables: stables,
      __hunt: world.hunt,
      __camera: camera,
      __equip: (w: Weapon) => equip(w),
      __valley: valley,
      /** Swing the camera round behind the player to look at x, z. */
      __lookAt: (x: number, z: number) => cam.face(Math.atan2(player.x - x, player.z - z), 1),
      /** Put the crosshair on world point x, y, z (as a player would) and loose at `power` draw. */
      __shootAt: (x: number, y: number, z: number, power = 1) => {
        camera.lookAt(x, y, z);
        camera.updateMatrixWorld();
        draw = power;
        loose();
        return aimTarget(new THREE.Vector3()).toArray();
      },
    });
  let huntHinted = (() => {
    try {
      return localStorage.getItem('lophidonia.huntHint') === '1';
    } catch {
      return false;
    }
  })();
  const offNet = session
    ? net.on((m) => {
        if (m.t === 'relay') {
          const d = m.data;
          if (d.k === 'foes' && !isHost) enemies.apply(d.list);
          else if (d.k === 'hit' && isHost) enemies.hit((e) => e.id === d.id, d.dmg, d.knock, { x: d.fx, z: d.fz }, camera, true);
          else if (d.k === 'hurt' && d.user === net.state.user) hurtQueue.push({ dmg: d.dmg, x: d.fx, z: d.fz, heavy: d.heavy, ...(duel && { by: m.from, knock: d.knock, up: d.up }) });
          else if (d.k === 'shove') {
            if (duel && d.user === net.state.user && canBeHit()) {
              const to = world.colliders.resolve(player.x + clamp(d.x, -3, 3), player.z + clamp(d.z, -3, 3), PLAYER_RADIUS);
              player = { ...player, x: to.x, z: to.z, y: player.grounded ? heightAt(to.x, to.z) : player.y };
            }
          } else if (d.k === 'cast') replayCast(m.from, d);
          else if (d.k === 'arrow') bow.fire(new THREE.Vector3(...d.p), new THREE.Vector3(...d.d), d.v, 0);
          else if (d.k === 'ko') {
            if (d.by === net.state.user) kos++;
            toast(d.by === net.state.user ? `You knocked out ${m.from}` : `${d.by ?? 'The wild'} knocked out ${m.from}`);
          }
          else if (d.k === 'story') story?.follow(d.step);
          else if (d.k === 'wild' && !isHost) world.hunt.apply(d.list, now);
          else if (d.k === 'whit' && isHost) scoreGame(world.hunt.hitAt(d.i, d.dmg, now, { x: d.fx, z: d.fz }).killed);
          else if (d.k === 'wgather' && isHost) world.hunt.gatheredAt(d.i, now);
          else remotes?.receive(m.from, d);
        } else if (m.t === 'points' && m.gained > 0) {
          pointsEl.textContent = `${m.total}`;
          toast(`+${m.gained} ${POINT_NAMES[m.why] ?? m.why}`);
        }
        else if (m.t === 'peer.joined') {
          remotes?.add(m.member);
          toast(`${m.member.user} joined the duel`);
        } else if (m.t === 'peer.left') {
          remotes?.leave(m.user);
          ghosts.get(m.user)?.caster.dispose();
          ghosts.delete(m.user);
          toast(`${m.user} left the party`);
        } else if (m.t === 'session.end') {
          toast('The party leader ended the session');
          setTimeout(leaveGame, 1200);
        }
      })
    : () => {};
  const toast = (text: string) => {
    toastEl.textContent = text;
    toastEl.classList.remove('is-on');
    void toastEl.offsetWidth;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastEl.classList.remove('is-on'), 2200);
  };
  const sounds = createGameAudio(species.voice ?? 'm');
  const fx = createCombatFx(scene);
  // combo meter: hits landed without a break, ranked D to S
  const rankEl = document.createElement('div');
  rankEl.className = 'combo-rank';
  rankEl.hidden = true;
  rankEl.innerHTML = '<b></b><i><u></u></i><span></span>';
  hud.appendChild(rankEl);
  const lockEl = document.createElement('div');
  lockEl.className = 'lock-mark';
  lockEl.hidden = true;
  hud.appendChild(lockEl);
  let hits = 0;
  let lastHitAt = -10;
  const COMBO_HOLD = 4;
  const landed = (n: number) => {
    if (!n) return;
    hits += n;
    lastHitAt = now;
    const rank = hits >= 15 ? 'S' : hits >= 10 ? 'A' : hits >= 6 ? 'B' : hits >= 3 ? 'C' : 'D';
    rankEl.querySelector('b')!.textContent = rank;
    rankEl.querySelector('span')!.textContent = `${hits} HITS`;
    rankEl.dataset.rank = rank;
    rankEl.hidden = hits < 2;
    rankEl.classList.remove('is-pop');
    void rankEl.offsetWidth;
    rankEl.classList.add('is-pop');
  };
  const enemies = createEnemies(
    scene,
    hud,
    { hit: sounds.hit, windup: sounds.enemyWindup, impact: (at, ground, dmg) => fx.hit(at, ground, Math.min(2, 0.5 + dmg / 20)) },
    session
      ? {
          follower: !isHost,
          onRemoteHit: (id, dmg, knock, from) => net.send({ t: 'relay', data: { k: 'hit', id, dmg, knock, fx: from.x, fz: from.z } }),
          onKill: (kind) => expedition && net.send({ t: 'score', why: 'kill', kind }),
        }
      : undefined,
    !duel,
  );
  const rivals = duel
    ? createRivals(() => remotes!.rivals(), {
        send: (data) => net.send({ t: 'relay', data }),
        landed: (r, dmg, from, view) => {
          remotes!.body(r.user)?.char.flash();
          const g = heightAt(r.x, r.z);
          const d = Math.hypot(from.x - r.x, from.z - r.z) || 1;
          fx.hit(new THREE.Vector3(r.x + ((from.x - r.x) / d) * 0.3, g + 1.2, r.z + ((from.z - r.z) / d) * 0.3), new THREE.Vector3(r.x, g, r.z), Math.min(2, 0.5 + dmg / 20));
          sounds.hit('ghoul', new THREE.Vector3(r.x, g + 1, r.z), false);
          popNumber(hud, new THREE.Vector3(r.x, g + 2, r.z), view, `${Math.max(1, Math.round(dmg))}`, '');
        },
      })
    : null;
  /** What this player's blows can land on. */
  const foes: Foes = rivals ?? enemies;
  const spellFx = createSpellFx(scene, heightAt, !quality().post);
  const wreck = createDestruction({
    scene,
    world: valley,
    ground: ground(),
    heightAt,
    colliders: world.colliders,
    fx: spellFx,
    low: !quality().post,
    thud: (amount, at) => cam.shake(amount * Math.max(0, 1 - Math.hypot(at.x - player.x, at.z - player.z) / 45)),
  });
  // the crystal's plinth stands where it is, whatever comes down round it
  ground().protect(0, -10, 4.5);
  const offTorn = ground().onChange((b) => {
    valley.deformed(b);
    wreck.physics.wakeNear((b.x0 + b.x1) / 2, (b.z0 + b.z1) / 2, Math.max(b.x1 - b.x0, b.z1 - b.z0) / 2 + 2);
  });
  const sigils = createSigils(scene, !quality().post);
  const offMend = ground().onHeal((b, k) => valley.unscar(b, k));
  let mendClock = 0;
  const caster = createCaster({
    scene,
    fx: spellFx,
    wreck,
    sigils,
    screen: hud,
    camera,
    ground: heightAt,
    hero: () => hero,
    player: () => player,
    face: (yaw) => (player = { ...player, yaw }),
    aimPoint: (out) => {
      const dev = import.meta.env.DEV ? (window as unknown as { __aimAt?: { x: number; z: number } | null }).__aimAt : null;
      return dev ? out.set(dev.x, heightAt(dev.x, dev.z), dev.z) : aimTarget(out);
    },
    canCast: () => !!hero && !deadUntil && !riding && !map.open && player.mode !== 'swim' && player.mode !== 'climb' && player.mode !== 'roll',
    enemies: rivals?.spells ?? enemies,
    cast: (act, id) => {
      if (!duel) return;
      safeUntil = Math.min(safeUntil, now);
      net.send({ t: 'relay', data: { k: 'cast', act, id: id ?? '', aim: trio(aimTarget(new THREE.Vector3())) } });
    },
    hunt: (test, dmg, from) => {
      const r = world.hunt.hit(test, dmg, now, from);
      scoreGame(r.killed);
      return r.struck > 0;
    },
    shake: (n) => cam.shake(n),
    hitStop,
    slow,
    landed: (n) => {
      landed(n);
      if (n) lastFight = now;
    },
    toast: (text) => toast(text),
  });
  // duels: each rival's spells are cast again here from where they stand, for show; only their own game deals the damage
  const ghosts = new Map<string, { caster: Caster; aim: THREE.Vector3 }>();
  function replayCast(user: string, d: Extract<Relay, { k: 'cast' }>) {
    if (!duel || !remotes?.body(user)) return;
    let g = ghosts.get(user);
    if (!g) {
      const aim = new THREE.Vector3();
      const stand = () => remotes.body(user);
      const last = { x: 0, y: 0, z: 0, yaw: 0 };
      const at = () => {
        const b = stand();
        return b ? Object.assign(last, { x: b.pos.x, y: b.pos.y, z: b.pos.z, yaw: b.yaw }) : last;
      };
      const caster = createCaster({
        scene,
        fx: spellFx,
        wreck,
        sigils,
        screen: hud,
        camera,
        ground: heightAt,
        // their swings and casts already arrive as moves of their own
        hero: () => {
          const c = stand()?.char;
          return c ? Object.assign(Object.create(c) as Character, { oneShot: () => 0 }) : null;
        },
        player: at,
        face: () => {},
        aimPoint: (out) => out.copy(aim),
        canCast: () => true,
        enemies: onlookers(() => [
          ...remotes.rivals().filter((r) => r.user !== user),
          { user: net.state.user ?? '', x: player.x, z: player.z, yaw: player.yaw, hp, open: canBeHit() },
        ]),
        hunt: () => false,
        shake: () => {},
        hitStop: () => {},
        slow: () => {},
        landed: () => {},
        toast: () => {},
        onlooker: { at: () => player, quake: (n) => cam.shake(n) },
      });
      g = { caster, aim };
      caster.update(0, now);
      ghosts.set(user, g);
    }
    g.aim.set(...d.aim);
    if (d.act === 'cancel') g.caster.cancel();
    else if (SPELL_ORDER.some((id) => id === d.id)) g.caster[d.act](d.id as SpellId);
    remotes.pose(user, g.caster.override());
  }
  const spellBar = document.createElement('div');
  spellBar.className = 'spell-bar';
  spellBar.innerHTML = SPELL_ORDER.map(
    (id) => `<div class="spell-slot" data-spell="${id}" style="--c:${SPELLS[id].colour}" title="${SPELLS[id].name}: ${SPELLS[id].description}"><kbd>${SPELLS[id].label}</kbd>${spellIcon(id)}<span>${SPELLS[id].name}</span><i></i></div>`,
  ).join('');
  hud.appendChild(spellBar);
  const spellSlots = SPELL_ORDER.map((id) => ({ id, el: spellBar.querySelector<HTMLElement>(`[data-spell="${id}"]`)!, key: spellBar.querySelector<HTMLElement>(`[data-spell="${id}"] kbd`)! }));
  const map = createMinimap(hud, [{ name: 'Stables', x: STABLES.x, z: STABLES.z }]);
  const ridePrompt = document.createElement('div');
  ridePrompt.className = 'story-prompt';
  ridePrompt.hidden = true;
  ridePrompt.innerHTML = '<kbd>H</kbd> Ride horse';
  hud.appendChild(ridePrompt);
  const waypoints = createWaypoints(scene, hud, heightAt);
  map.onPick((x, z) => {
    waypoints.toggleCustom(x, z);
    toast(waypoints.custom ? 'Waypoint set: follow the light' : 'Waypoint cleared');
  });
  waypoints.onArrive((m) => {
    if (m.kind === 'custom') toast('You have reached your waypoint');
  });
  // the story runs offline and in online story sessions (the leader's game drives it)
  const story =
    !session || session.mode === 'story'
      ? createStory({
          scene,
          ui: hud,
          heightAt,
          resolve: (x, z, r) => world.colliders.resolve(x, z, r),
          enemies,
          waypoints,
          toast,
          join: (id) => joinCompanion(id),
          role: !session ? 'solo' : isHost ? 'host' : 'guest',
          broadcast: (step) => net.send({ t: 'relay', data: { k: 'story', step } }),
        })
      : null;
  let storySync = 0;
  // online: the host's game runs the animals; everyone else mirrors them and sends their blows and catches
  if (session && !isHost)
    world.hunt.setFollower({
      hit: (i, dmg, from) => net.send({ t: 'relay', data: { k: 'whit', i, dmg, fx: from.x, fz: from.z } }),
      gather: (i) => net.send({ t: 'relay', data: { k: 'wgather', i } }),
    });
  let lagHp = MAX_HP;
  let frame = 0;
  const hint = hud.querySelector('.hud-hint') as HTMLElement;
  const KEYS_HINT =
    `Click to steer the camera. WASD move, Shift sprint, Space jump (or kick off a rock face), walk into steep rock to climb it (C lets go), C crouch / slide / dive (crouch to sneak up on game; walk over a kill to gather it), R roll (sprint + R dives), click or F attack (combo; sprint, jump or slide for special attacks), E heavy attack, hold right mouse or V to block, 1-5 or Q weapon (5 is the bow: hold right mouse or V to aim, click to shoot), Spells: hold the key to place the circle where you look, let go to drop it there. Z fire (hold longer for a bigger firestorm), G sever (hold: up to ten cuts gather, let go to throw however many are there), Y crimson domain, U eclipse (hold, let go), I explosion, O singularity, P tornado (follows your aim), N thunder, K ascend. B emotes, M map (click it to set a waypoint), T talk, H get on or off a horse, J whistle for your horse.${species.outfit ? ' ~ wardrobe.' : ''} Esc frees the mouse.`;
  const padHint = (k: PadKind) => {
    const l = (b: Parameters<typeof padLabel>[1]) => padLabel(k, b);
    return `Left stick move, right stick camera (${l('r3')} zoom), ${l('l3')} sprint, ${l('south')} jump, ${l('lb')} crouch / slide / dive (lets go of rock), ${l('east')} roll, ${l('west')} or ${l('rt')} attack, ${l('north')} heavy attack, hold ${l('lt')} to block or aim the bow, ${l('rb')} or d-pad left/right weapon (hold ${l('rb')} for spells: ${l('rt')} fire, ${l('west')} sever, ${l('east')} crimson domain, ${l('north')} eclipse, d-pad left explosion, d-pad up singularity, d-pad down tornado, d-pad right thunder; hold to aim, let go to cast, ${l('l3')} ascend), d-pad up emotes, d-pad down talk / get on or off a horse (hold it to whistle for your horse), ${l('select')} map, ${l('start')} menu.`;
  };
  let hideHint = 0;
  const showHint = (k: PadKind | null) => {
    hint.textContent = k ? padHint(k) : KEYS_HINT;
    hint.classList.remove('is-hidden');
    clearTimeout(hideHint);
    hideHint = window.setTimeout(() => hint.classList.add('is-hidden'), 12000);
  };
  showHint(gamepad.kind);
  const offKind = gamepad.onKind((k) => {
    showHint(k);
    toast(k ? `${k === 'playstation' ? 'PlayStation' : k === 'xbox' ? 'Xbox' : 'Controller'} controller connected` : 'Controller disconnected');
    if (!k) padSprint = false;
  });
  hud.querySelector('.hud-menu')!.addEventListener('click', () => onExit());
  let region = '';

  const focus = new THREE.Vector3();
  /** Swimming along the surface the body lies flat, so it rides higher than when treading water. */
  let swimLift = 0;
  let prevYaw = 0;
  let prevSpeed = 0;
  let wasAir = false;
  let airPeak = 0;

  return {
    scene,
    camera,
    // the loading screen stays up until the sky (and so the light) is in
    ready: valley.skyReady,
    update(dt, t) {
      now = t;
      if (duel && loaderEl && !loaderEl.hidden) safeUntil = t + SAFE_SECONDS;
      if (remotes) {
        // tell the party where we are ~15 times a second
        sendT -= dt;
        if (sendT <= 0) {
          sendT = 1 / 15;
          const r = (v: number) => Math.round(v * 100) / 100;
          net.send({ t: 'relay', data: { k: 'state', s: { x: r(player.x), y: r(player.y), z: r(player.z), yaw: r(player.yaw), speed: r(player.speed), mode: player.mode, grounded: player.grounded, hp: Math.ceil(hp), ride: riding ? 1 : 0, w: weapon, guard: blocking ? 1 : 0, ...(duel && { safe: t < safeUntil ? (1 as const) : (0 as const), kos, aim: trio(aimTarget(aimSent)) }) } } });
        }
        remotes.update(dt, camera);
        if (duel && frame % 10 === 0) showScore();
      }
      const busy = t < busyUntil || deadUntil > 0 || map.open;
      const stick = gamepad.move;
      if (!stick.x && !stick.y) padSprint = false;
      const padCrouch = gamepad.held('lb');
      const ctl = {
        ...input.state,
        sprint: input.state.sprint || padSprint,
        jump: input.state.jump || gamepad.held('south'),
        crouch: input.state.crouch || padCrouch,
        dive: input.state.dive || padCrouch,
        moveX: stick.x,
        moveY: -stick.y,
      };
      blockHeld.pad = gamepad.held('lt');
      for (const [id, b] of padHolds)
        if (!gamepad.held(b) || !gamepad.held('rb')) {
          padHolds.delete(id);
          caster.release(id);
        }
      const rbNow = gamepad.held('rb');
      if (rbWas && !rbNow && !rbSpell) shiftWeapon(1);
      rbWas = rbNow;
      if (!map.open) cam.stick(gamepad.look.x, gamepad.look.y, dt);
      const move = busy ? { ...ctl, forward: false, back: false, left: false, right: false, jump: false, moveX: 0, moveY: 0 } : ctl;
      aiming = weapon === 'bow' && !!hero && !deadUntil && canAim() && (blockHeld.mouse || blockHeld.key || blockHeld.pad || quickShotAt > 0);
      blocking = weapon !== 'bow' && !!hero && (blockHeld.mouse || blockHeld.key || blockHeld.pad) && !deadUntil && player.grounded && (player.mode === 'ground' || player.mode === 'crouch') && t >= busyUntil;
      if (blocking && !wasBlocking) blockAt = t;
      wasBlocking = blocking;
      player = stepActor(player, blocking || aiming ? { ...move, sprint: false, jump: false } : move, cam.yaw, dt, heightAt, BOUND, WATER_LEVEL, riding ? HORSE_GAIT : undefined, dragAt);
      const fast = caster.mods().speed;
      if (fast > 1 && !riding && player.mode === 'ground') player = { ...player, x: player.x + player.vx * dt * (fast - 1), z: player.z + player.vz * dt * (fast - 1) };
      if (riding && WATER_LEVEL - heightAt(player.x, player.z) > 1.1) {
        toggleRide();
        toast('Too deep to ride: you slide off into the water');
      }
      cam.setAim(aiming);
      document.body.classList.toggle('is-aiming', aiming);
      if (aiming) {
        // bow drawn: walk slowly, always facing where the crosshair points
        aimTarget(aimPoint);
        const k = Math.min(1, 2 / Math.max(0.001, player.speed));
        player = { ...player, vx: player.vx * k, vz: player.vz * k, speed: Math.min(player.speed, 2), yaw: Math.atan2(aimPoint.x - player.x, aimPoint.z - player.z) };
        draw = Math.min(1, draw + dt / 0.7);
        if (quickShotAt && t >= quickShotAt) loose();
      } else {
        draw = 0;
        quickShotAt = 0;
      }
      if (blocking) {
        // guard up: slow strafe, always facing where the camera looks
        const k = Math.min(1, 1.6 / Math.max(0.001, player.speed));
        player = { ...player, vx: player.vx * k, vz: player.vz * k, speed: Math.min(player.speed, 1.6), yaw: Math.atan2(-Math.sin(cam.yaw), -Math.cos(cam.yaw)) };
        lastFight = t;
      }
      if (hero && t >= busyUntil && t < attackEnd && (move.forward || move.back || move.left || move.right || move.moveX || move.moveY) && !queued) {
        hero.release();
        attackEnd = 0;
      }
      if (queued && t >= busyUntil) {
        const q = queued;
        queued = null;
        if (t - q.at < 1) attack(q.heavy);
      }
      const solid = world.colliders.resolve(player.x, player.z, riding ? 0.9 : PLAYER_RADIUS);
      // standing horses are solid too
      const pushed = riding ? solid : stables.pushOut(solid.x, solid.z, PLAYER_RADIUS);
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
        const liftTo = player.mode === 'swim' && player.speed > 0.5 ? 0.5 * Math.max(0, 1 - player.sink / 0.6) : 0;
        swimLift += (liftTo - swimLift) * Math.min(1, dt * 4);
        hero.root.position.y += swimLift;
        hero.root.rotation.order = 'YXZ';
        hero.root.rotation.y = player.yaw;
        if (player.mode === 'climb') {
          // lie along the rock face, body held a hand's width off it, hands and feet gripping it
          const g = slopeHere(heightAt, player.x, player.z);
          const angle = Math.atan(g.s);
          const lean = (Math.PI / 2 - angle) * 0.85;
          climbUp.set(g.ux * Math.cos(angle), Math.sin(angle), g.uz * Math.cos(angle));
          climbNormal.set(-g.ux * Math.sin(angle), Math.cos(angle), -g.uz * Math.sin(angle));
          hero.root.rotation.x += (lean - hero.root.rotation.x) * Math.min(1, dt * 10);
          hero.root.position.addScaledVector(climbNormal, 0.32).addScaledVector(climbUp, -0.15);
          climbPhase = (climbPhase + (player.speed / CLIMB_SPEED) * dt * 0.85) % 1;
          hero.setClimb({ up: climbUp, normal: climbNormal, phase: climbPhase, effort: 0.35 + 0.65 * Math.min(1, player.speed / CLIMB_SPEED) });
        } else {
          hero.root.rotation.x *= Math.max(0, 1 - dt * 10);
          hero.setClimb(null);
        }
        // combat stance (guarded idle/run) only around a fight; otherwise normal locomotion with free arm swing
        const fighting = weapon !== 'bow' && t - lastFight < 5;
        hero.setStance(fighting && player.mode !== 'swim' ? WEAPON_INFO[weapon].stance : null);
        hero.setOverride(blocking ? MOVESETS[weapon].block.idle : caster.override());
        const drawn = t - lastFight < 6;
        held.forEach((o) => (o.visible = drawn && player.mode !== 'swim'));
        for (const side of ['l', 'r'] as const)
          hero.setGrip(side, drawn && player.mode !== 'swim' && WEAPON_INFO[weapon].parts.some((p) => p.hand === side));
        backed.forEach((o) => (o.visible = !drawn || player.mode === 'swim'));
        hero.setGrounding(player.mode !== 'swim' && player.mode !== 'climb' && (player.grounded || player.airTime < 0.15));
        if (player.mode === 'climb') hero.play('idle', 1);
        else if (player.mode === 'swim') hero.play(player.speed > 0.5 ? 'swim' : 'swimIdle', clamp(player.speed / SWIM_SPEED, 0.7, 1.4));
        else if (player.mode === 'crouch' || player.mode === 'slide')
          hero.play(player.speed > 0.3 && player.mode === 'crouch' ? 'crawl' : 'crouch', clamp(player.speed / CROUCH_SPEED, 0.6, 1.3));
        else if (player.mode === 'roll') void 0;
        else if (!player.grounded && player.airTime > 0.12) hero.play('fall', 1);
        else if (!(hero.emoting && player.speed < 0.5)) animFor(hero, player.speed);
        // in the saddle: hips on the seat, feet in the stirrups, moving with the horse
        if (riding) seatRider(hero, riding.body, player.yaw, player.speed, dt);
        // landing: a short settle on top of whatever the legs are doing
        // (in the saddle the horse does the jumping; the rider stays seated)
        const air = !player.grounded && player.mode !== 'swim' && !riding;
        // the take-off matches the pace: a standing jump only from a standstill, or the body glides through the air
        if (air && !wasAir && player.vy > 2) hero.jump(player.speed > RUN_SPEED * 0.75 ? 'Move_RunJump2' : player.speed > 1.2 ? 'Move_RunJump' : undefined);
        if (air) airPeak = Math.max(airPeak, player.airTime);
        if (wasAir && !air && airPeak > 0.3 && !hero.locked) {
          if (airPeak > 1.0 && ctl.sprint && player.speed > 2) {
            // land running: tuck into a roll and keep the momentum
            const r = startRoll(player);
            if (r.mode === 'roll') {
              player = r;
              hero.oneShot('Move_FallRoll', 1.5);
            }
          } else if (airPeak > 1.1) {
            hero.oneShot('Move_HardLand', 1.8);
            busyUntil = t + 0.55;
          }
          // a standing landing over moving legs slides the feet: on the move, the stride just carries on
          else if (player.speed < 1.2) hero.oneShot(airPeak > 0.8 ? 'Move_Land' : 'Jump_Land', 1.35, false);
        }
        if (!air) airPeak = 0;
        wasAir = air;
        const camFacing = cam.yaw + Math.PI;
        const rel = wrapAngle(camFacing - player.yaw);
        hero.drive({
          speed: player.speed,
          turn: dt > 0 ? wrapAngle(player.yaw - prevYaw) / dt : 0,
          accel: dt > 0 ? (player.speed - prevSpeed) / dt : 0,
          look: Math.abs(rel) < 1.7 ? rel * 0.6 : 0,
          airborne: air,
        });
        prevYaw = player.yaw;
        prevSpeed = player.speed;
        if (aiming) {
          // archer's stance: the aim rig turns the body side-on, bow shoulder toward the mark
          camera.getWorldDirection(aimDir);
          hero.setAim({ dir: aimDir, draw });
        } else hero.setAim(null);
        hero.update(dt * timeScale());
        if (weapon === 'bow' && player.mode !== 'swim') {
          hero.root.updateMatrixWorld(true);
          const held = hero.bowPose();
          if (held) bow.hold(held, t - lastShot > 0.25);
          else {
            bowFacing.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
            const back = hero.root.getObjectByName('spine_03')!.getWorldPosition(new THREE.Vector3()).addScaledVector(bowFacing, -0.24);
            bow.sling(back, bowFacing);
          }
        } else bow.hide();
      }

      for (const h of pending.filter((p) => t >= p.at)) {
        const w = weaponHit(h.w);
        const from = { x: player.x, z: player.z, yaw: player.yaw };
        const dmg = w.damage * h.move.dmg * caster.mods().damage;
        caster.shatter((e) => inArc(from, e, w.range + h.move.reach, h.move.arc), from);
        const struck = foes.hit((e) => inArc(from, e, w.range + h.move.reach, h.move.arc), dmg, w.knock * Math.max(1, h.move.dmg), from, camera);
        landed(struck);
        if (struck) {
          cam.shake(0.5 + dmg / 40);
          hitStop(Math.min(0.14, 0.05 + dmg / 300));
          // a low thud under the weapon's own sound
          audio.play('land', { volume: Math.min(1, 0.4 + dmg / 40), rate: 0.7 });
        }
        // hunting: the same blow lands on any animal in the arc
        const prey = world.hunt.hit((a) => inArc(from, a, w.range + h.move.reach + 0.4, h.move.arc), dmg, t, from);
        scoreGame(prey.killed);
        if (prey.struck) {
          audio.play('punch', { volume: 0.6 });
          cam.shake(0.3);
        }
      }
      pending = pending.filter((p) => t < p.at);

      if (deadUntil && t > deadUntil) {
        deadUntil = 0;
        hp = MAX_HP;
        player = duel ? arenaSpot() : initActor(SPAWN.x, HUB_HEIGHT, SPAWN.z);
        if (duel) {
          safeUntil = t + SAFE_SECONDS;
          cam.face(player.yaw + Math.PI, 1);
        }
        deadEl.hidden = true;
        hero?.setStance(null);
        hero?.release();
      }
      bow.update(t, dt, heightAt, (a, b, dmg) => {
        // a rival's arrow: their game says whether it struck, here it only stops at the body
        if (!dmg) {
          const s = segmentNear(a, b, player);
          return s.dist < 0.6 && s.y > player.y - 0.1 && s.y < player.y + 2.3;
        }
        const shot = world.hunt.shoot(a, b, dmg, t);
        scoreGame(shot.killed);
        const struck = shot.struck;
        if (struck) {
          hitMark();
          return true;
        }
        const foe = !!foes.hit((e) => {
          const s = segmentNear(a, b, e);
          const g = heightAt(e.x, e.z);
          return s.dist < 0.6 && s.y > g - 0.1 && s.y < g + 2.3;
        }, dmg, 2, { x: a.x, z: a.z }, camera);
        if (foe) {
          hitMark();
          landed(1);
        }
        return foe;
      }, (x, y, z) => {
        // trees and other solid things: the arrow sticks in them
        if (y > heightAt(x, z) + 6) return false;
        const r = world.colliders.resolve(x, z, 0.05);
        return r.x !== x || r.z !== z;
      });
      enemies.update(dt * timeScale(), t, focus, camera, (dmg, from, user) => {
        if (user) net.send({ t: 'relay', data: { k: 'hurt', user, dmg, fx: from.x, fz: from.z, heavy: from.heavy } });
        else takeHit(dmg, from);
      }, remotes?.targets() ?? []);
      if (session && isHost) world.hunt.setPlayers(remotes?.targets() ?? []);
      if (session && isHost) {
        foeT -= dt;
        if (foeT <= 0) {
          foeT = 0.1;
          net.send({ t: 'relay', data: { k: 'foes', list: enemies.snapshot() } });
          net.send({ t: 'relay', data: { k: 'wild', list: world.hunt.snapshot() } });
        }
      }
      /** A blow arrives; true if it got through. */
      function takeHit(dmg: number, from: Blow) {
        if (!canBeHit()) return false;
        const slip = caster.dodge(from);
        if (slip) {
          const to = world.colliders.resolve(player.x + slip.x, player.z + slip.z, PLAYER_RADIUS);
          player = { ...player, x: to.x, z: to.z, y: heightAt(to.x, to.z) };
          return false;
        }
        // a heavy (red) swing goes through a block: only a roll avoids it
        if (blocking && !from.heavy && blocks(player, from)) {
          // blocked: no damage, the attacker reels back; raised just in time, a parry: it reels much longer
          const parry = t - blockAt < PARRY_WINDOW;
          hero?.oneShot(MOVESETS[weapon].block.hit, 1.4, false);
          audio.play(weapon === 'fists' ? 'punch' : 'clang', { volume: parry ? 1 : 0.9, rate: parry ? 1.35 : 1 });
          cam.shake(parry ? 0.6 : 0.35);
          if (parry) {
            const g = heightAt(player.x, player.z);
            fx.hit(new THREE.Vector3((player.x + from.x) / 2, g + 1.3, (player.z + from.z) / 2), null, 1.8, 0x9ad4ff);
            hitStop(0.2);
            landed(1);
          }
          if (from.id !== undefined) enemies.stagger({ id: from.id }, parry ? 2.2 : 0.9);
          const dx = player.x - from.x;
          const dz = player.z - from.z;
          const d = Math.hypot(dx, dz) || 1;
          player = { ...player, x: player.x + (dx / d) * 0.35, z: player.z + (dz / d) * 0.35 };
          return false;
        }
        hp = Math.max(0, hp - dmg);
        hurtAt = t;
        hits = 0;
        rankEl.hidden = true;
        hero?.flash();
        cam.shake(from.heavy ? 1.6 : 1);
        hitStop(from.heavy ? 0.16 : 0.09);
        if (from.heavy) audio.play('land', { volume: 1, rate: 0.6 });
        if (hp === 0) {
          caster.cancel();
          if (duel && riding) toggleRide(); // before deadUntil, which blocks dismounting
          deadUntil = t + 3.5;
          pending = [];
          deadEl.hidden = false;
          if (duel) {
            deadEl.querySelector('span')!.textContent = from.by ? `Knocked out by ${from.by}` : 'Back on your feet in a moment';
            net.send({ t: 'relay', data: { k: 'ko', by: from.by ?? null } });
          }
          hero?.oneShot('Death01', 1, true, true);
          sounds.hurt(true);
        } else {
          sounds.hurt(false);
          if (hero && !hero.locked) hero.oneShot('Fight_Hit', 1.4);
        }
        return true;
      }
      /** Duels: the push of a blow, away from where it came from and up. */
      function throwBack(h: Blow) {
        if (deadUntil || riding || (player.mode !== 'ground' && player.mode !== 'crouch')) return;
        const dx = player.x - h.x;
        const dz = player.z - h.z;
        const d = Math.hypot(dx, dz) || 1;
        const push = Math.min(14, (h.knock ?? 0) * 1.6);
        player = { ...player, vx: player.vx + (dx / d) * push, vz: player.vz + (dz / d) * push };
        if (h.up && player.grounded) player = { ...player, vy: Math.min(9, h.up * 0.6), grounded: false, airTime: 0.2, mode: 'ground' };
      }
      for (const h of hurtQueue.splice(0)) if (h.dmg ? takeHit(clamp(h.dmg, 0, MAX_HP), h) : canBeHit()) throwBack(h);
      rivals?.flush(dt);
      if (!deadUntil && t - hurtAt > 6 && hp < MAX_HP) hp = Math.min(MAX_HP, hp + dt * 5);
      lagHp = t - hurtAt > 0.6 ? Math.max(hp, lagHp - dt * 40) : lagHp;
      hpBar.style.width = `${hp}%`;
      hpLag.style.width = `${lagHp}%`;
      hpNum.textContent = `${Math.ceil(hp)}`;
      hpBar.classList.toggle('is-low', hp < 30);
      staminaBar.style.width = `${player.stamina * 100}%`;
      staminaEl.classList.toggle('is-full', player.stamina >= 1 && player.mode !== 'climb');
      staminaEl.classList.toggle('is-low', player.stamina < 0.25);
      vignette.style.opacity = `${Math.max(0, 1 - (t - hurtAt) * 2) * 0.9 + (hp < 30 ? 0.25 + Math.sin(t * 5) * 0.1 : 0)}`;

      const slots = followTargets(player, player.yaw, followers.length, !!riding);
      followers.forEach((f, i) => stepCompanion(f, slots[i], dt));
      if (whistleHeldAt && !gamepad.held('down')) whistleHeldAt = 0;
      else if (whistleHeldAt && t - whistleHeldAt >= 0.6) {
        whistleHeldAt = 0;
        whistle();
      }

      if (riding) focus.y += 1.1; // sit higher: look over the horse's head
      // lock-on: drop a dead or distant target, otherwise turn the camera to frame it past the hero
      const lockT = lockId !== null ? foes.find(lockId) : null;
      if (lockId !== null && (!lockT || Math.hypot(lockT.x - player.x, lockT.z - player.z) > 30)) lockId = null;
      // the wardrobe shows the hero from the front
      if (wardrobe?.open) cam.face(player.yaw, dt);
      if (lockT && lockId !== null) {
        cam.face(Math.atan2(player.x - lockT.x, player.z - lockT.z), dt);
        const p = new THREE.Vector3(lockT.x, heightAt(lockT.x, lockT.z) + 1.1, lockT.z).project(camera);
        lockEl.hidden = p.z > 1;
        lockEl.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`;
        lockEl.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
      } else lockEl.hidden = true;
      if (hits && t - lastHitAt > COMBO_HOLD) {
        hits = 0;
        rankEl.hidden = true;
      }
      if (hits) rankEl.querySelector('u')!.style.width = `${100 * Math.max(0, 1 - (t - lastHitAt) / COMBO_HOLD)}%`;
      fx.update(dt, t);
      caster.update(dt, t);
      for (const [user, g] of ghosts) {
        const aim = remotes?.body(user)?.state.aim;
        if (aim) g.aim.set(...aim);
        g.caster.update(dt, t);
      }
      wreck.update(dt * Math.max(0.3, timeScale()), t);
      mendClock += dt;
      if (mendClock >= 0.5) {
        ground().heal(t, mendClock);
        mendClock = 0;
      }
      spellFx.update(dt * Math.max(0.25, timeScale()), t, camera);
      sigils.update(dt, t);
      const cds = caster.cooldowns();
      const forms = caster.forms();
      for (const sl of spellSlots) {
        const share = cooldownShare(cds, sl.id, t);
        sl.el.style.setProperty('--cd', `${share}`);
        sl.el.classList.toggle('is-ready', share === 0);
        const charge = caster.holding(sl.id);
        sl.el.classList.toggle('is-charging', charge >= 0);
        if (charge >= 0) sl.el.style.setProperty('--charge', `${charge}`);
        const until = sl.id === 'ascend' || sl.id === 'stillmind' ? forms[sl.id] ?? 0 : 0;
        sl.el.classList.toggle('is-active', until > t);
      }
      if (gamepad.kind !== padKindShown) {
        padKindShown = gamepad.kind;
        const padKeys = Object.entries(PAD_SPELLS) as [Parameters<typeof gamepad.held>[0], SpellId][];
        for (const sl of spellSlots) {
          const b = padKeys.find(([, id]) => id === sl.id)?.[0];
          sl.key.textContent = padKindShown && b ? `${padLabel(padKindShown, 'rb')}+${padLabel(padKindShown, b)}` : SPELLS[sl.id].label;
        }
      }
      const spellAim = caster.aimInfo();
      document.body.classList.toggle('is-spell-aim', !!spellAim);
      document.body.classList.toggle('is-spell-far', !!spellAim?.far);
      if (spellAim) document.body.style.setProperty('--spell-aim', spellAim.colour);
      // aiming a spell: over the shoulder, like the bow, so the hero is not in front of the target
      if (spellAim) cam.setAim(true);
      cam.update(focus, dt, player.speed / RUN_SPEED);
      audio.listen(camera, focus);
      sounds.update(player, world.env, dt, t, !!riding);
      // sneaking (crouched, slow) lets you get close to game
      world.setSneaking(player.mode === 'crouch' && player.speed < 2.6);
      // the first time game is close, say how to hunt it
      if (!huntHinted && world.hunt.nearest(player.x, player.z, 14)) {
        huntHinted = true;
        try {
          localStorage.setItem('lophidonia.huntHint', '1');
        } catch {}
        toast('Game nearby: crouch (C) to sneak close, or use the bow (5). Animals freeze for a moment before they run.');
      }
      if (!hourPinned) {
        timeShift = hourAt - t;
        hourPinned = !!(window as unknown as { __ready?: boolean }).__ready;
      }
      if (import.meta.env.DEV) (window as unknown as { __t: number }).__t = t + timeShift;
      world.update(t + timeShift, focus, dt, camera);
      wadeAt(player.x, player.z, Math.abs(player.speed));
      treadAt('player', player.x, player.z, player.yaw, !!riding);
      underwaterEl.classList.toggle('is-on', world.underwater);
      if (player.mode === 'swim' && !swimHinted) {
        swimHinted = true;
        toast('Swimming: hold C to dive under, let go to float back up. Shift swims faster.');
      }
      for (const name of world.hunt.gather(player.x, player.z, t)) {
        bag.set(name, (bag.get(name) ?? 0) + 1);
        net.send({ t: 'gather', kind: name });
        const total = [...bag.values()].reduce((a, b) => a + b, 0);
        gameEl.hidden = false;
        gameCount.textContent = `${total}`;
        gameEl.title = [...bag].map(([n, c]) => `${n} ${c}`).join(', ');
        toast(`Gathered: ${name}`);
        audio.play('cloth', { volume: 0.8 });
      }

      const name = placeName(player.x, player.z);
      if (frame++ % 3 === 0)
        map.update(
        player.x,
        player.z,
        player.yaw,
        cam.yaw,
        [
          ...enemies.slots.filter((e) => !e.enemy.dead).map((e) => ({ x: e.enemy.x, z: e.enemy.z, kind: 'enemy' as const })),
          ...followers.map((f) => ({ x: f.state.x, z: f.state.z, kind: 'ally' as const })),
          ...(remotes?.targets() ?? []).map((o) => ({ x: o.x, z: o.z, kind: duel ? ('enemy' as const) : ('ally' as const) })),
        ],
        name,
        [waypoints.quest, waypoints.custom].filter((m): m is Mark => m !== null),
      );
      waypoints.update(t, player, camera);
      stables.update(dt, t, riding ? { horse: riding, x: player.x, z: player.z, yaw: player.yaw, speed: player.speed, y: player.y, vy: player.vy, grounded: player.grounded, drag: dragAt(player.x, player.z) } : null, player);
      horseSounds.update(stables.horses, dt, t);
      ridePrompt.hidden = !!riding || !hero || !stables.nearestFree(player.x, player.z, 3.2);
      // prompts name the button for whatever the player is holding
      const actKey = gamepad.kind ? padLabel(gamepad.kind, 'down') : null;
      if (!ridePrompt.hidden) ridePrompt.innerHTML = `<kbd>${actKey ?? 'H'}</kbd> Ride horse`;
      story?.setTalkKey(actKey ?? 'T');
      story?.update(t, dt, player);
      if (story && session && isHost && (storySync -= dt) <= 0) {
        // keep the party on the same objective, including anyone who loaded in late
        storySync = 3;
        net.send({ t: 'relay', data: { k: 'story', step: story.progress } });
      }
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
      story?.dispose();
      stables.dispose();
      ridePrompt.remove();
      waypoints.dispose();
      offNet();
      remotes?.dispose();
      clearTimeout(hideHint);
      offPad();
      offKind();
      leaveWardrobe.forEach((f) => f());
      wardrobe?.dispose();
      window.removeEventListener('keydown', onWardrobeKey);
      hero?.dispose();
      followers.forEach((f) => {
        dismountCompanion(f);
        f.char?.dispose();
      });
      cam.dispose();
      input.dispose();
      window.removeEventListener('keydown', onEmoteKey);
      window.removeEventListener('keydown', onMapKey);
      window.removeEventListener('keydown', onAction);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('mousedown', onMouse);
      window.removeEventListener('mouseup', onMouseUp);
      enemies.dispose();
      fx.dispose();
      caster.dispose();
      ghosts.forEach((g) => g.caster.dispose());
      offTorn();
      offMend();
      wreck.dispose();
      spellFx.dispose();
      sigils.dispose();
      map.dispose();
      sounds.dispose();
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
