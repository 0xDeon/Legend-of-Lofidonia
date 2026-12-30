import * as THREE from 'three/webgpu';
import { createCharacter, type Character } from '../characters/character';
import { HEROES } from '../data/roster';
import { CROUCH_SPEED, SWIM_SPEED } from '../game/actor';
import { RUN_SPEED, WALK_SPEED, lerpAngle } from '../game/movement';
import { MOVESETS } from '../game/moveset';
import type { Rival } from '../game/rivals';
import { mounts } from '../game/weaponMounts';
import { WEAPON_INFO, type Weapon } from '../game/weapons';
import { horseGait, makeHorse, seatRider, unseatRider, type HorseBody } from '../game/stables';
import type { HorseRig } from '../game/horseRig';
import type { SessionStart } from './client';
import type { Member, PlayerState, Relay } from './protocol';

type Remote = {
  user: string;
  char: Character | null;
  /** latest reported state, and where the avatar is drawn (eased toward it) */
  target: PlayerState | null;
  pos: THREE.Vector3;
  yaw: number;
  tag: HTMLElement;
  gone: boolean;
  /** the weapon mounted in their hands */
  weapon: string | null;
  /** knocked out, holding the last pose of the fall */
  down: boolean;
  /** the looping pose of a spell they are holding, if any */
  pose: string | null;
  /** their horse while they ride (loading: 'loading') */
  horse: { rig: HorseRig; body: HorseBody } | 'loading' | null;
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** The other players in an online session: their heroes, name tags, movement and one-shot moves. */
export function createRemotePlayers(scene: THREE.Scene, ui: HTMLElement, session: SessionStart, me: string) {
  const remotes = new Map<string, Remote>();
  const duel = session.mode === 'pvp';
  let alive = true;

  function add(m: Member) {
    if (m.user === me || remotes.has(m.user)) return;
    const tag = document.createElement('div');
    tag.className = duel ? 'player-tag is-rival' : 'player-tag';
    tag.textContent = m.user;
    if (duel) tag.insertAdjacentHTML('beforeend', '<i><b></b></i>');
    tag.hidden = true;
    ui.appendChild(tag);
    const r: Remote = { user: m.user, char: null, target: null, pos: new THREE.Vector3(), yaw: 0, tag, gone: false, weapon: null, down: false, pose: null, horse: null };
    remotes.set(m.user, r);
    const species = HEROES.find((h) => h.id === m.hero) ?? HEROES[0];
    createCharacter(species, species.skins[0]).then((c) => {
      if (!alive || r.gone) return c.dispose();
      r.char = c;
      c.root.visible = r.target !== null;
      scene.add(c.root);
    });
  }
  session.members.forEach(add);

  /** Put the weapon they are carrying in their hands. */
  function arm(r: Remote, c: Character, w: string) {
    r.weapon = w;
    c.unmountAll();
    const parts = WEAPON_INFO[w as Weapon]?.parts ?? [];
    for (const side of ['l', 'r'] as const) c.setGrip(side, parts.some((p) => p.hand === side));
    for (const p of parts) {
      const { held } = mounts(p.hand, p.headUp);
      void c.mount(`/models/weapons/${p.model}.glb`, held.bone, p.length, held.dir, held.face, held.offset).then((o) => {
        if (r.weapon !== w) o?.removeFromParent();
      });
    }
  }

  function dropHorse(r: Remote) {
    if (r.horse && r.horse !== 'loading') r.horse.rig.object.removeFromParent();
    r.horse = null;
  }
  function drop(r: Remote) {
    dropHorse(r);
    r.gone = true;
    r.char?.dispose();
    r.char?.root.removeFromParent();
    r.tag.remove();
    remotes.delete(r.user);
  }

  const v = new THREE.Vector3();
  return {
    receive(from: string, data: Relay) {
      const r = remotes.get(from);
      if (!r) return;
      if (data.k === 'state') {
        if (!r.target) {
          // first report: appear where they are instead of sliding in from the origin
          r.pos.set(data.s.x, data.s.y, data.s.z);
          r.yaw = data.s.yaw;
          if (r.char) r.char.root.visible = true;
        }
        r.target = data.s;
      } else if (data.k === 'act' && r.char && !r.char.locked) {
        r.down = data.name === 'Death01';
        r.char.oneShot(data.name, data.rate ?? 1, false, r.down);
      }
    },
    leave(user: string) {
      const r = remotes.get(user);
      if (r) drop(r);
    },
    get count() {
      return remotes.size;
    },
    add,
    /** The others as this player's blows find them: where their bodies are drawn. */
    rivals(): Rival[] {
      const out: Rival[] = [];
      for (const r of remotes.values()) {
        const s = r.target;
        if (s) out.push({ user: r.user, x: r.pos.x, z: r.pos.z, yaw: r.yaw, hp: s.hp, open: !s.safe && s.mode !== 'roll' });
      }
      return out;
    },
    /** One player's body and last report, once both are here. */
    body(user: string) {
      const r = remotes.get(user);
      return r?.char && r.target ? { char: r.char, pos: r.pos, yaw: r.yaw, state: r.target } : null;
    },
    /** Hold a spell's casting pose, or stop. */
    pose(user: string, name: string | null) {
      const r = remotes.get(user);
      if (r) r.pose = name;
    },
    scores: () => [...remotes.values()].map((r) => ({ user: r.user, kos: r.target?.kos ?? 0 })),
    /** The other players enemies can go after: alive and last seen in the world. */
    targets(): { user: string; x: number; z: number }[] {
      const out: { user: string; x: number; z: number }[] = [];
      for (const r of remotes.values()) if (r.target && r.target.hp > 0) out.push({ user: r.user, x: r.target.x, z: r.target.z });
      return out;
    },
    update(dt: number, camera: THREE.Camera) {
      const k = Math.min(1, dt * 12);
      for (const r of remotes.values()) {
        const s = r.target;
        if (!s || !r.char) continue;
        r.pos.x += (s.x - r.pos.x) * k;
        r.pos.y += (s.y - r.pos.y) * k;
        r.pos.z += (s.z - r.pos.z) * k;
        // a big jump (respawn, teleport) snaps instead of gliding across the map
        if (r.pos.distanceToSquared(v.set(s.x, s.y, s.z)) > 400) r.pos.copy(v);
        r.yaw = lerpAngle(r.yaw, s.yaw, k);
        const c = r.char;
        if (s.w && s.w !== r.weapon) arm(r, c, s.w);
        if (r.down && s.hp > 0 && !c.locked) {
          r.down = false;
          c.release();
        }
        c.setOverride(s.guard ? (MOVESETS[s.w as Weapon]?.block.idle ?? null) : r.pose);
        c.root.position.copy(r.pos);
        c.root.rotation.y = r.yaw;
        if (s.ride) {
          // on horseback: a saddled horse under them, the rider seated
          if (!r.horse) {
            r.horse = 'loading';
            void makeHorse().then((h) => {
              if (!alive || r.gone || r.horse !== 'loading') return;
              r.horse = h;
              scene.add(h.rig.object);
            });
          }
          if (r.horse && r.horse !== 'loading') {
            r.horse.rig.object.position.copy(r.pos);
            r.horse.rig.object.rotation.y = r.yaw;
            horseGait(r.horse.rig, s.speed);
            r.horse.rig.update(dt);
            r.horse.body.update();
            seatRider(c, r.horse.body, r.yaw, s.speed, dt);
          }
        } else {
          if (r.horse) {
            dropHorse(r);
            unseatRider(c);
          }
        c.setGrounding(s.mode !== 'swim' && s.mode !== 'climb' && s.grounded);
        if (s.mode === 'swim') c.play(s.speed > 0.5 ? 'swim' : 'swimIdle', clamp(s.speed / SWIM_SPEED, 0.7, 1.4));
        else if (s.mode === 'crouch' || s.mode === 'slide') c.play(s.speed > 0.3 && s.mode === 'crouch' ? 'crawl' : 'crouch', clamp(s.speed / CROUCH_SPEED, 0.6, 1.3));
        else if (s.mode === 'climb') c.play('idle', 1);
        else if (s.mode !== 'roll' && !s.grounded) c.play('fall', 1);
        else if (s.mode !== 'roll') c.locomote(s.speed, WALK_SPEED, RUN_SPEED);
        }
        c.update(dt);

        // name tag over the head
        v.copy(r.pos).setY(r.pos.y + 2.6).project(camera);
        const on = v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
        r.tag.hidden = !on;
        if (duel) (r.tag.querySelector('b') as HTMLElement).style.width = `${s.hp}%`;
        if (on) {
          r.tag.style.left = `${(v.x * 0.5 + 0.5) * innerWidth}px`;
          r.tag.style.top = `${(-v.y * 0.5 + 0.5) * innerHeight}px`;
        }
      }
    },
    dispose() {
      alive = false;
      for (const r of [...remotes.values()]) drop(r);
    },
  };
}
