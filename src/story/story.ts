import * as THREE from 'three/webgpu';
import { createCharacter, type Character } from '../characters/character';
import type { Species } from '../data/types';
import { withKit } from '../data/kitFlag';
import type { EnemyKind } from '../game/combat';
import { net } from '../net/client';
import { NPCS, STEPS, STORY, type NpcId, type Step } from './script';

const SAVE = 'lophidonia.story';

/** Saved story progress: how many steps are done. */
export function loadProgress(): number {
  try {
    const n = Number(localStorage.getItem(SAVE) ?? 0);
    return Number.isFinite(n) ? Math.max(0, Math.min(STEPS.length, Math.floor(n))) : 0;
  } catch {
    return 0;
  }
}
function saveProgress(n: number) {
  try {
    localStorage.setItem(SAVE, String(n));
  } catch {}
}

/** Chapters reached so far (for the menu): every chapter up to the one in progress. */
export function chaptersReached(progress = loadProgress()): number {
  return progress >= STEPS.length ? STORY.length : STEPS[progress].chapter + 1;
}

const npcSpecies = (id: NpcId): Species => withKit(id, {
  id: `npc-${id}`, name: NPCS[id].name, model: NPCS[id].model, height: NPCS[id].height, lore: '', theme: '#ffffff',
  stats: { hp: 1, atk: 1, def: 1, spd: 1 }, ability: { name: '', description: '' },
  clips: { idle: 'Idle_Loop', walk: 'Walk_Loop', run: 'Jog_Fwd_Loop' },
  skins: [{ id: 'original', name: 'Original', tint: '#ffffff', swatch: ['#ffffff', '#ffffff'] }],
} as Species);

type Deps = {
  scene: THREE.Scene;
  ui: HTMLElement;
  heightAt(x: number, z: number): number;
  /** keep a spot clear of buildings and rocks */
  resolve(x: number, z: number, r: number): { x: number; z: number };
  enemies: { spawn(kinds: EnemyKind[], x: number, z: number): number[]; allDead(ids: number[]): boolean };
  waypoints: { setQuest(m: { x: number; z: number; label: string } | null): void };
  toast(text: string): void;
  /** a story companion joins the party */
  join(id: 'rhea' | 'odo'): void;
  /** 'solo' and 'host' run the story; a 'guest' mirrors the host's objective */
  role: 'solo' | 'host' | 'guest';
  /** the host tells the party which step it is on */
  broadcast(step: number): void;
};

/** Runs the story: objectives, characters to talk to, story fights and the pieces of the sword. */
export function createStory(d: Deps) {
  let progress = d.role === 'guest' ? 0 : loadProgress();
  let spawned: number[] | null = null;
  let talkKey = 'T';
  let talking: { lines: Step & { kind: 'talk' }; at: number } | null = null;
  const npcs = new Map<NpcId, Character>();
  const npcLoading = new Set<NpcId>();

  // HUD: chapter and objective, the talk prompt, and the dialogue box
  const goalEl = document.createElement('div');
  goalEl.className = 'story-goal';
  goalEl.innerHTML = '<span class="story-chapter"></span><strong class="story-text"></strong>';
  d.ui.appendChild(goalEl);
  const promptEl = document.createElement('div');
  promptEl.className = 'story-prompt';
  promptEl.hidden = true;
  d.ui.appendChild(promptEl);
  const talkEl = document.createElement('div');
  talkEl.className = 'story-talk';
  talkEl.hidden = true;
  talkEl.innerHTML = '<strong class="story-who"></strong><p class="story-line"></p><span class="story-next">T, Space or click to continue</span>';
  d.ui.appendChild(talkEl);
  talkEl.addEventListener('click', () => advanceTalk());

  // the piece of the sword waiting to be picked up: a glowing shard, turning
  const relic = new THREE.Group();
  const shard = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.35, 0).scale(0.45, 1.6, 0.45),
    new THREE.MeshStandardMaterial({ color: '#fff3c4', emissive: '#ffc845', emissiveIntensity: 2.2, metalness: 0.6, roughness: 0.25 }),
  );
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ color: '#ffd76a', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
  halo.scale.setScalar(2.2);
  relic.add(shard, halo);
  relic.visible = false;
  d.scene.add(relic);

  const step = (): (Step & { chapter: number; index: number }) | null => STEPS[progress] ?? null;
  const spot = (s: { x: number; z: number }) => d.resolve(s.x, s.z, 0.8);

  function show() {
    const s = step();
    if (!s) {
      goalEl.querySelector('.story-chapter')!.textContent = 'Story complete';
      goalEl.querySelector('.story-text')!.textContent = 'Lophidonia is free. Explore, hunt, or play online with friends.';
      d.waypoints.setQuest(null);
      return;
    }
    const ch = STORY[s.chapter];
    goalEl.querySelector('.story-chapter')!.textContent = `Chapter ${s.chapter + 1} · ${ch.title}`;
    goalEl.querySelector('.story-text')!.textContent = d.role === 'guest' && s.kind === 'talk' ? `${s.goal} (your party leader talks)` : s.goal;
    const p = spot(s);
    d.waypoints.setQuest({ x: p.x, z: p.z, label: s.kind === 'defeat' ? s.label : s.kind === 'talk' ? NPCS[s.npc].name : s.kind === 'collect' ? s.item : 'Objective' });
  }

  function complete() {
    const s = step();
    if (!s) return;
    if (s.kind === 'collect') {
      d.toast(`Found: ${s.item}`);
      net.send({ t: 'story.collect', item: s.item });
    }
    progress++;
    spawned = null;
    relic.visible = false;
    if (d.role !== 'guest') {
      saveProgress(progress);
      d.broadcast(progress);
    }
    const next = step();
    if (!next) d.toast('Malvoryn is beaten. Dawnsplitter is whole and Lophidonia is free.');
    else if (next.index === 0) d.toast(`Chapter ${next.chapter + 1}: ${STORY[next.chapter].title}`);
    show();
  }

  function startTalk(s: Step & { kind: 'talk' }) {
    talking = { lines: s, at: 0 };
    renderTalk();
  }
  function renderTalk() {
    if (!talking) return;
    const line = talking.lines.lines[talking.at];
    talkEl.hidden = false;
    talkEl.querySelector('.story-who')!.textContent = line.who;
    talkEl.querySelector('.story-line')!.textContent = line.text;
  }
  function advanceTalk() {
    if (!talking) return;
    talking.at++;
    if (talking.at < talking.lines.lines.length) return renderTalk();
    const s = talking.lines;
    talking = null;
    talkEl.hidden = true;
    if (s.joins) {
      d.join(s.joins);
      d.toast(`${NPCS[s.joins].name} joined your party`);
      npcs.get(s.joins)?.dispose();
      npcs.get(s.joins)?.root.removeFromParent();
      npcs.delete(s.joins);
    }
    complete();
  }

  /** NPCs who stand somewhere: Hollis always in the village; Rhea and Odo until they join. */
  function wantedNpcs(): { id: NpcId; x: number; z: number }[] {
    const out: { id: NpcId; x: number; z: number }[] = [{ id: 'hollis', x: -10, z: 9 }];
    const s = step();
    if (s?.kind === 'talk' && s.npc !== 'hollis') out.push({ id: s.npc, x: s.x, z: s.z });
    return out;
  }

  show();

  let lastPlayer = { x: 0, z: 0 };
  const api = {
    /** The talk key (T): start or continue a conversation. Returns true if it was used. */
    talk(player: { x: number; z: number }): boolean {
      if (talking) {
        advanceTalk();
        return true;
      }
      const s = step();
      if (d.role === 'guest' || s?.kind !== 'talk') return false;
      const p = spot(s);
      if (Math.hypot(player.x - p.x, player.z - p.z) > 3.5) return false;
      startTalk(s);
      return true;
    },
    get talking() {
      return talking !== null;
    },
    /** The button the talk prompt names (T, or the controller's). */
    setTalkKey(k: string) {
      talkKey = k;
    },
    /** Online guest: the host moved the story on. */
    follow(n: number) {
      if (d.role !== 'guest' || n === progress) return;
      progress = Math.max(0, Math.min(STEPS.length, n));
      saveProgress(Math.max(progress, loadProgress()));
      show();
    },
    get progress() {
      return progress;
    },
    update(t: number, dt: number, player: { x: number; z: number }) {
      if (import.meta.env.DEV) lastPlayer = player;
      // characters at their spots, facing you when you come close
      for (const w of wantedNpcs()) {
        if (!npcs.has(w.id) && !npcLoading.has(w.id)) {
          npcLoading.add(w.id);
          const sp = npcSpecies(w.id);
          void createCharacter(sp, sp.skins[0]).then((c) => {
            npcLoading.delete(w.id);
            npcs.set(w.id, c);
            d.scene.add(c.root);
            c.play('idle');
          });
        }
        const c = npcs.get(w.id);
        if (!c) continue;
        const p = spot(w);
        c.root.position.set(p.x, d.heightAt(p.x, p.z), p.z);
        const want = Math.atan2(player.x - p.x, player.z - p.z);
        if (Math.hypot(player.x - p.x, player.z - p.z) < 12) c.root.rotation.y += Math.atan2(Math.sin(want - c.root.rotation.y), Math.cos(want - c.root.rotation.y)) * Math.min(1, dt * 4);
        c.update(dt);
      }

      const s = step();
      promptEl.hidden = true;
      if (!s || talking) return;
      const p = spot(s);
      const dist = Math.hypot(player.x - p.x, player.z - p.z);
      if (s.kind === 'talk') {
        if (dist < 3.5 && d.role !== 'guest') {
          promptEl.hidden = false;
          promptEl.innerHTML = `<kbd>${talkKey}</kbd> Talk to ${NPCS[s.npc].name}`;
        }
        return;
      }
      if (d.role === 'guest') return;
      if (s.kind === 'goto') {
        if (dist < (s.r ?? 10)) complete();
      } else if (s.kind === 'defeat') {
        // the fight waits until you are on your way there
        if (!spawned && dist < 150) spawned = d.enemies.spawn(s.foes, p.x, p.z);
        if (spawned && d.enemies.allDead(spawned)) complete();
      } else if (s.kind === 'collect') {
        relic.visible = true;
        relic.position.set(p.x, d.heightAt(p.x, p.z) + 1.1 + Math.sin(t * 2) * 0.15, p.z);
        shard.rotation.y = t * 1.5;
        if (dist < 2.2) complete();
      }
    },
    dispose() {
      for (const c of npcs.values()) {
        c.dispose();
        c.root.removeFromParent();
      }
      relic.removeFromParent();
      shard.geometry.dispose();
      (shard.material as THREE.Material).dispose();
      halo.material.dispose();
      goalEl.remove();
      promptEl.remove();
      talkEl.remove();
    },
  };
  if (import.meta.env.DEV) Object.assign(window, { __storyDbg: { api, step, spawned: () => spawned, player: () => lastPlayer, talking: () => talking !== null } });
  return api;
}
