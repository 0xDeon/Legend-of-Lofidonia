import * as THREE from "three/webgpu";
import { createCharacter, type Character } from "../characters/character";
import { FRAMED_HEIGHT } from "../game/thirdPersonCamera";
import {
  PARTY_COMPANIONS as COMPANIONS,
  PLAYABLE_HEROES as ROSTER,
  MAX_COMPANIONS,
} from "../data/roster";
import type { Selection } from "../data/types";
import type { SessionStart } from "../net/client";
import { net } from "../net/client";
import { mountOnline } from "./onlinePanel";
import { mountStore } from "./storePanel";
import type { GameView } from "../engine/sceneManager";
import { loadSelection, toggleCompanion } from "../game/selection";
import { WEAPON_INFO, type Weapon } from "../game/weapons";
import { mounts } from "../game/weaponMounts";
import {
  current,
  initialState,
  nextSkin,
  nextSpecies,
  toSelection,
  type PickerState,
} from "../picker/pickerState";
import { createMenuUI, type Tab } from "./menuUI";
import {
  register as wearing,
  restoreLoadout,
} from "../characters/outfits/wardrobe";
import { createWardrobeMenu } from "../game/wardrobeMenu";
import { buildStage } from "./stage";

export function createMenuView(
  onStart: (sel: Selection, session?: SessionStart) => void,
): GameView {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight("#8fa6ff", "#141a3f", 0.6));
  const key = new THREE.SpotLight("#dfe8ff", 55, 14, Math.PI / 8, 0.6, 1.4);
  key.position.set(0, 7.5, 1.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight("#6f8fff", 1.8);
  rim.position.set(-2, 3, -5);
  const rim2 = new THREE.DirectionalLight("#b08bff", 1.0);
  rim2.position.set(3, 2, -4);
  const fill = new THREE.DirectionalLight("#c9d6ff", 0.5);
  fill.position.set(0, 2, 6);
  scene.add(rim, rim2, fill);

  const stage = buildStage(scene);
  const holder = new THREE.Group();
  scene.add(holder);
  const SLOTS = [
    new THREE.Vector3(-1.45, 0, -0.55),
    new THREE.Vector3(1.45, 0, -0.55),
  ];
  const slotHolders = SLOTS.map((p, i) => {
    const g = new THREE.Group();
    g.position.copy(p);
    g.rotation.y = i === 0 ? 0.35 : -0.35;
    scene.add(g);
    return g;
  });
  const slotChars: (Character | null)[] = [null, null];
  const slotIds: (string | null)[] = [null, null];
  let partyToken = 0;

  const saved = loadSelection();
  // ?hero=eve picks that hero on the menu
  const flagHero = new URLSearchParams(location.search).get("hero");
  const pick =
    flagHero && ROSTER.some((h) => h.id === flagHero)
      ? { speciesId: flagHero, skinId: "original", companions: [] }
      : saved;
  let state: PickerState = initialState(ROSTER, pick);
  let party: string[] = (saved?.companions ?? [])
    .filter((id) => COMPANIONS.some((c) => c.id === id))
    .slice(0, MAX_COMPANIONS);
  let character: Character | null = null;
  let token = 0;
  let popT = 1;
  let leaving = false;
  let dragYaw = 0;
  let panelShift = 0;
  let panelTarget = 0;
  let size = { w: 1, h: 1 };

  let wardrobe: ReturnType<typeof createWardrobeMenu> | null = null;
  let leaveWardrobe: (() => void) | null = null;
  function dropWardrobe() {
    wardrobe?.dispose();
    wardrobe = null;
    leaveWardrobe?.();
    leaveWardrobe = null;
  }

  let weapon: Weapon = saved?.weapon ?? "fists";
  let owned: ReadonlySet<string> = new Set();
  async function mountBack(c: Character) {
    c.unmountAll();
    for (const part of WEAPON_INFO[weapon].parts) {
      const m = mounts(part.hand, part.headUp).back;
      await c.mount(
        `/models/weapons/${part.model}.glb`,
        m.bone,
        part.length,
        m.dir,
        m.face,
        m.offset,
      );
    }
  }

  const ui = createMenuUI(
    document.getElementById("ui")!,
    ROSTER,
    COMPANIONS,
    MAX_COMPANIONS,
    saved !== null,
    {
      tab: setTab,
      species: (d) => {
        setTab("character");
        set(nextSpecies(state, ROSTER, d));
      },
      pickSpecies: (i) => set({ speciesIndex: i, skinIndex: 0 }),
      skin: (d) => set(nextSkin(state, ROSTER, d)),
      pickSkin: (i) => set({ speciesIndex: state.speciesIndex, skinIndex: i }),
      begin: () =>
        start({ ...toSelection(state, ROSTER, party, owned), weapon }),
      weapon: (w) => {
        weapon = w as Weapon;
        ui.renderWeapon(weapon);
        if (character) void mountBack(character);
      },
      emote: (name) => {
        const sp = current(state, ROSTER).species;
        const e = name ?? sp.emote;
        if (e) character?.emote(e);
      },
      toggleCompanion: (id) => {
        party = toggleCompanion(party, id, MAX_COMPANIONS);
        ui.renderParty(party);
        syncParty();
      },
      continueGame: () =>
        start({ ...toSelection(state, ROSTER, party, owned), weapon }),
    },
  );

  const online = mountOnline(
    ui.online,
    () => current(state, ROSTER).species.id,
    (n) => ui.setBadge(n),
  );
  const store = mountStore(
    ui.store,
    (items) => {
      owned = items;
      const { species, skin } = current(state, ROSTER);
      ui.render(species, skin, state.speciesIndex, state.skinIndex, owned);
    },
    (n) => ui.setShards(n),
  );
  // the party leader started: everyone in the party goes in with the hero they picked
  const offNet = net.on((m) => {
    if (m.t === "session.start")
      start(
        { ...toSelection(state, ROSTER, party, owned), weapon },
        net.state.session ?? undefined,
      );
  });

  function setTab(t: Tab) {
    ui.setTab(t);
    panelTarget = t === "home" || t === "character" ? 0 : 1;
  }

  function start(sel: Selection, session?: SessionStart) {
    if (leaving) return;
    leaving = true;
    character?.play("attack");
    setTimeout(() => onStart(sel, session), character ? 650 : 0);
  }

  async function set(next: PickerState, force = false) {
    if (
      !force &&
      next.speciesIndex === state.speciesIndex &&
      next.skinIndex === state.skinIndex
    )
      return;
    state = next;
    const { species, skin } = current(state, ROSTER);
    ui.render(species, skin, state.speciesIndex, state.skinIndex, owned);
    online?.heroChanged();
    const my = ++token;
    const c = await createCharacter(species, skin).catch(() => null);
    if (my !== token) {
      c?.dispose();
      return;
    }
    if (!c) return;
    dropWardrobe();
    character?.dispose();
    character = c;
    holder.add(c.root);
    // heroes dressed from an outfit kit: their saved look goes back on, and every change in the Outfit tab is saved
    // for the game to put on too
    ui.setOutfit(!!c.outfit);
    const o = c.outfit;
    if (o)
      void restoreLoadout(species.id, o).finally(() => {
        if (character !== c) return;
        leaveWardrobe = wearing(species.id, o, true);
        wardrobe = createWardrobeMenu(ui.outfitHost, o, "");
        wardrobe.toggle();
      });
    framed = c.height;
    place();
    void mountBack(c);
    popT = 0;
    if (species.emote)
      setTimeout(() => character === c && c.emote(species.emote!), 350);
  }
  set(state, true);
  ui.renderWeapon(weapon);
  ui.renderParty(party);
  syncParty();

  async function syncParty() {
    const my = ++partyToken;
    await Promise.all(
      SLOTS.map(async (_, i) => {
        const id = party[i] ?? null;
        if (slotIds[i] === id) return;
        slotIds[i] = id;
        slotChars[i]?.dispose();
        slotChars[i] = null;
        const species = COMPANIONS.find((c) => c.id === id);
        if (!species) return;
        const c = await createCharacter(species, species.skins[0]).catch(
          () => null,
        );
        if (my !== partyToken || slotIds[i] !== id) return c?.dispose();
        if (!c) return;
        slotChars[i] = c;
        slotHolders[i].add(c.root);
      }),
    );
  }

  const canvas = document.querySelector(
    "#app canvas",
  ) as HTMLCanvasElement | null;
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
  canvas?.addEventListener("pointerdown", down);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);

  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // the camera comes in for a shorter hero and backs off for a taller one, so every hero fills the frame alike
  let wideView = true;
  let framed = FRAMED_HEIGHT;
  function place() {
    const k = framed / FRAMED_HEIGHT;
    camera.position.set(0, 1.7 * k, (wideView ? 6.9 : 9.4) * k);
    camera.lookAt(0, 1.3 * k, 0);
    frame();
  }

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
      wideView = w / h > 1.1;
      place();
    },
    update(dt, t) {
      stage.update(dt, t, still);
      const k = still ? 1 : Math.min(1, dt * 6);
      if (Math.abs(panelTarget - panelShift) > 0.001) {
        panelShift += (panelTarget - panelShift) * k;
        frame();
      }
      slotChars.forEach((c) => c?.update(dt));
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
      dropWardrobe();
      offNet();
      online.dispose();
      store.dispose();
      ui.dispose();
      character?.dispose();
      partyToken++;
      slotChars.forEach((c) => c?.dispose());
      canvas?.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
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
