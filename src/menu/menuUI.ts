import { WEAPONS, WEAPON_INFO } from "../game/weapons";
import { EMOTES } from "../data/roster";
import { gamepad } from "../game/gamepad";
import type { Skin, Species, Stats } from "../data/types";
import { CHAPTERS } from "../data/chapters";
import { graphicsPanel } from "./graphicsPanel";

export type Tab =
  "home" | "chapters" | "character" | "party" | "store" | "online" | "options";

export type MenuHandlers = {
  tab(t: Tab): void;
  species(dir: 1 | -1): void;
  pickSpecies(index: number): void;
  skin(dir: 1 | -1): void;
  pickSkin(index: number): void;
  begin(): void;
  continueGame(): void;
  emote(name?: string): void;
  weapon(w: string): void;
  toggleCompanion(id: string): void;
};

const STAT_LABELS: [keyof Stats, string][] = [
  ["hp", "Stamina"],
  ["atk", "Power"],
  ["def", "Guard"],
  ["spd", "Speed"],
];

const esc = (s: string) =>
  s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );

const EMBLEM = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <path d="M32 6 L41 28 L32 60 L23 28 Z" fill="currentColor" opacity=".9"/>
  <path d="M32 14 L36 28 L32 48 L28 28 Z" fill="#141a3f"/>
  <path d="M23 28 Q10 24 7 8 Q15 18 25 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <path d="M41 28 Q54 24 57 8 Q49 18 39 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <path d="M22 36 Q14 40 12 50 M42 36 Q50 40 52 50" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const GEAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.7 7.7 0 0 0-1.7-1l-.4-2.6h-4l-.4 2.6a7.7 7.7 0 0 0-1.7 1l-2.5-1-2 3.5L4.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.7 7.7 0 0 0 1.7 1l.4 2.6h4l.4-2.6a7.7 7.7 0 0 0 1.7-1l2.5 1 2-3.5ZM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7Z"/></svg>`;

const SHARD = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 L17 10 L12 22 L7 10 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 10 H17" stroke="currentColor" stroke-width="1.4"/></svg>`;

export function createMenuUI(
  root: HTMLElement,
  roster: Species[],
  companions: Species[],
  maxParty: number,
  canContinue: boolean,
  h: MenuHandlers,
) {
  const el = document.createElement("div");
  el.className = "menu";
  el.innerHTML = `
    <nav class="topbar" aria-label="Main menu">
      <div class="tabs tabs-left">
        <button class="tab" data-tab="home" type="button">New game</button>
        <button class="tab" data-act="continue" type="button" ${canContinue ? "" : "disabled"}>Continue</button>
        <button class="tab" data-tab="chapters" type="button">Chapters</button>
      </div>
      <div class="emblem">${EMBLEM}</div>
      <div class="tabs tabs-right">
        <button class="tab" data-tab="character" type="button">Locker</button>
        <button class="tab" data-tab="party" type="button"${companions.length ? "" : " hidden"}>Party</button>
        <button class="tab" data-tab="store" type="button">Store</button>
        <button class="tab" data-tab="online" type="button">Multiplayer<span class="tab-badge" hidden></span></button>
      </div>
    </nav>
    <button class="options-btn" data-tab="options" type="button" aria-label="Options">${GEAR}</button>
    <button class="wallet" type="button" data-tab="store" title="Shards in your wallet" hidden>${SHARD}<span></span></button>

    <section class="home">
      <p class="home-species"></p>
      <h1 class="home-name"></h1>
      <p class="home-party"></p>
      <div class="home-modes">
        <button class="begin" type="button">Story mode<small>Hunt down the pieces of Dawnsplitter</small></button>
        <button class="home-online" type="button" data-tab="online">Multiplayer<small>Sign in, add friends, play together</small></button>
      </div>
    </section>

    <aside class="notice">
      <h2 class="notice-head">A new rumor</h2>
      <div class="notice-body">
        <div class="notice-icon">${SHARD}</div>
        <p>Goblins are digging under the old trees of the Whispering Greenwood. They are after the hilt of Dawnsplitter.</p>
      </div>
      <button class="notice-btn" type="button" data-tab="chapters">View chapters</button>
    </aside>

    <aside class="panel panel-left locker" data-panel="character" aria-label="Choose your hero">
      <h2 class="panel-title">Choose your hero</h2>
      <ol class="species-list hero-grid">${roster
        .map(
          (s, i) => `${
            s.family && s.family !== roster[i - 1]?.family
              ? `<li class="family-head" style="--theme:${s.theme}">${esc(s.family)}</li>`
              : ""
          }<li><button class="hero-card" type="button" data-i="${i}" style="--theme:${s.theme}" aria-label="${esc(s.name)}">
            <img src="/portraits/${s.id}.png" alt="" loading="lazy" onerror="this.remove()" />
            <span class="hc-name">${esc(s.name)}</span>
          </button></li>`,
        )
        .join("")}</ol>
    </aside>

    <aside class="hero-detail" aria-live="polite">
      <p class="hd-family"></p>
      <h2 class="hd-name"></h2>
      <div class="hd-tabs" role="tablist" aria-label="Hero">
        <button type="button" role="tab" data-sub="info">Info</button>
        <button type="button" role="tab" data-sub="outfit">Outfit</button>
        <button type="button" role="tab" data-sub="gear">Gear</button>
      </div>
      <section class="hd-sub" data-sub="info">
        <p class="sp-lore"></p>
        <dl class="sp-stats"></dl>
        <div class="sp-ability-box"><h3></h3><p></p></div>
        <div class="sp-skins">
          <span class="sp-skins-label">Skin <strong></strong></span>
          <div class="swatches" role="radiogroup" aria-label="Skin"></div>
        </div>
      </section>
      <section class="hd-sub hd-outfit" data-sub="outfit"></section>
      <section class="hd-sub" data-sub="gear">
        <button class="emote-btn" type="button">Emote <span class="emote-name"></span></button>
        <div class="weapon-grid" role="radiogroup" aria-label="Weapon">${WEAPONS.map(
          (w) =>
            `<button type="button" role="radio" data-weapon="${w}" aria-checked="false">${WEAPON_INFO[w].label}</button>`,
        ).join("")}</div>
        <div class="emote-grid" aria-label="Emotes">${EMOTES.map(
          (e) =>
            `<button type="button" data-emote="${e}">${e.replace(/([a-z])([A-Z])/g, "$1 $2")}</button>`,
        ).join("")}</div>
      </section>
    </aside>

    <aside class="panel" data-panel="party" aria-label="Party">
      <h2 class="panel-title">Party</h2>
      <p class="party-count"></p>
      <ol class="party-list">${companions
        .map(
          (c) => `<li style="--theme:${c.theme}">
            <div class="pc-head"><span class="sp-name">${esc(c.name)}</span>
              <button class="pc-toggle" type="button" data-id="${c.id}" aria-pressed="false"></button></div>
            <p class="pc-lore">${esc(c.lore)}</p>
            <p class="pc-ability"><strong>${esc(c.ability.name)}</strong> ${esc(c.ability.description)}</p>
          </li>`,
        )
        .join("")}</ol>
    </aside>

    <aside class="panel" data-panel="online" aria-label="Online">
      <h2 class="panel-title">Multiplayer</h2>
      <div class="online"></div>
    </aside>

    <aside class="panel" data-panel="chapters" aria-label="Chapters">
      <h2 class="panel-title">Chapters</h2>
      <ol class="chapters">${CHAPTERS.map(
        (c, i) => `<li class="${c.unlocked ? "" : "locked"}">
          <span class="ch-no">${i + 1}</span>
          <div><strong>${esc(c.title)}</strong><p>${esc(c.unlocked ? c.blurb : "Locked. Finish the previous chapter.")}</p></div>
        </li>`,
      ).join("")}</ol>
    </aside>

    <aside class="panel" data-panel="store" aria-label="Store">
      <h2 class="panel-title">Store</h2>
      <div class="online store"></div>
    </aside>

    <aside class="panel" data-panel="options" aria-label="Options">
      <h2 class="panel-title">Options</h2>
      <dl class="controls">
        <div><dt>Browse characters</dt><dd>Arrow keys or WASD, d-pad</dd></div>
        <div><dt>Switch tab</dt><dd>Q and E, LB / RB (L1 / R1)</dd></div>
        <div><dt>Begin</dt><dd>Enter, A / Cross or Start</dd></div>
        <div><dt>Back</dt><dd>Esc, B / Circle</dd></div>
        <div><dt>Rotate character</dt><dd>Drag</dd></div>
      </dl>
    </aside>

    <p class="version">Lophidonia v0.1</p>
  `;
  root.appendChild(el);
  const gfx = graphicsPanel();
  el.querySelector('[data-panel="options"] .panel-title')?.after(gfx.el);

  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const homeName = q<HTMLElement>(".home-name");
  const homeSpecies = q<HTMLElement>(".home-species");
  const homeParty = q<HTMLElement>(".home-party");
  const lore = q<HTMLElement>(".sp-lore");
  const stats = q<HTMLElement>(".sp-stats");
  const abilityName = q<HTMLElement>(".sp-ability-box h3");
  const abilityDesc = q<HTMLElement>(".sp-ability-box p");
  const skinName = q<HTMLElement>(".sp-skins-label strong");
  const swatches = q<HTMLElement>(".swatches");
  const speciesButtons = [
    ...el.querySelectorAll<HTMLButtonElement>(".species-list button"),
  ];
  const tabButtons = [...el.querySelectorAll<HTMLButtonElement>("[data-tab]")];
  const order: Tab[] = (
    ["home", "chapters", "character", "party", "store", "options"] as Tab[]
  ).filter((t) => t !== "party" || companions.length > 0);
  const partyCount = q<HTMLElement>(".party-count");
  const partyButtons = [
    ...el.querySelectorAll<HTMLButtonElement>(".pc-toggle"),
  ];
  partyButtons.forEach((b) =>
    b.addEventListener("click", () => h.toggleCompanion(b.dataset.id!)),
  );
  let tab: Tab = "home";

  tabButtons.forEach((b) =>
    b.addEventListener("click", () => h.tab(b.dataset.tab as Tab)),
  );
  const subButtons = [
    ...el.querySelectorAll<HTMLButtonElement>(".hd-tabs button"),
  ];
  let sub = "info";
  function setSub(name: string) {
    sub = name;
    subButtons.forEach((b) =>
      b.setAttribute("aria-selected", String(b.dataset.sub === name)),
    );
    el.querySelectorAll<HTMLElement>(".hd-sub").forEach(
      (x) => (x.hidden = x.dataset.sub !== name),
    );
  }
  subButtons.forEach((b) =>
    b.addEventListener("click", () => setSub(b.dataset.sub!)),
  );
  setSub("info");
  const outfitTab = subButtons.find((b) => b.dataset.sub === "outfit")!;
  q<HTMLButtonElement>('[data-act="continue"]').addEventListener("click", () =>
    h.continueGame(),
  );
  q<HTMLButtonElement>(".begin").addEventListener("click", () => h.begin());
  q<HTMLButtonElement>(".emote-btn").addEventListener("click", () => h.emote());
  q<HTMLElement>(".weapon-grid").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-weapon]",
    );
    if (b) h.weapon(b.dataset.weapon!);
  });
  q<HTMLElement>(".emote-grid").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-emote]",
    );
    if (b) h.emote(b.dataset.emote);
  });
  speciesButtons.forEach((b) =>
    b.addEventListener("click", () => h.pickSpecies(Number(b.dataset.i))),
  );
  swatches.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-i]",
    );
    if (b) h.pickSkin(Number(b.dataset.i));
  });

  function onKey(e: KeyboardEvent) {
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLSelectElement
    )
      return;
    const k = e.key.toLowerCase();
    if (k === "q" || k === "e") {
      const i = order.indexOf(tab);
      h.tab(order[(i + (k === "e" ? 1 : -1) + order.length) % order.length]);
    } else if (k === "arrowup" || k === "w" || k === "arrowleft" || k === "a") {
      if (k === "arrowup" || k === "w") h.species(-1);
      else h.skin(-1);
    } else if (
      k === "arrowdown" ||
      k === "s" ||
      k === "arrowright" ||
      k === "d"
    ) {
      if (k === "arrowdown" || k === "s") h.species(1);
      else h.skin(1);
    } else if (k === "enter" && !(e.target instanceof HTMLButtonElement))
      h.begin();
    else if (k === "escape") h.tab("home");
    else return;
    e.preventDefault();
  }
  window.addEventListener("keydown", onKey);

  const offPad = gamepad.onPress((b) => {
    const i = order.indexOf(tab);
    if (b === "lb" || b === "rb")
      h.tab(order[(i + (b === "rb" ? 1 : -1) + order.length) % order.length]);
    else if (b === "up" || b === "down") h.species(b === "up" ? -1 : 1);
    else if (b === "left" || b === "right") h.skin(b === "left" ? -1 : 1);
    else if (b === "south" || b === "start") h.begin();
    else if (b === "east") h.tab("home");
  });

  function setTab(t: Tab) {
    tab = t;
    el.dataset.tab = t;
    el.querySelectorAll<HTMLButtonElement>(".tab[data-tab]").forEach((b) =>
      b.setAttribute("aria-current", String(b.dataset.tab === t)),
    );
  }
  setTab("home");

  function render(
    species: Species,
    skin: Skin,
    speciesIndex: number,
    skinIndex: number,
    owned: ReadonlySet<string> = new Set(),
  ) {
    const locked = (k: Skin) => !!k.item && !owned.has(k.item);
    el.style.setProperty("--theme", species.theme);
    homeName.textContent = species.name;
    homeSpecies.textContent = `${skin.name} skin  /  ${species.ability.name}`;
    lore.textContent = species.lore;
    q<HTMLElement>(".emote-name").textContent = species.emote
      ? `/ ${species.emote.replace(/([a-z])([A-Z])/g, "$1 $2")}`
      : "";
    q<HTMLElement>(".hd-name").textContent = species.name;
    q<HTMLElement>(".hd-family").textContent = species.family ?? "";
    abilityName.textContent = species.ability.name;
    abilityDesc.textContent = species.ability.description;
    skinName.textContent = locked(skin)
      ? `${skin.name}, ${skin.lofi ? `${skin.lofi} LOFI` : `${skin.shards} Shards`} in the Store`
      : skin.name;
    stats.innerHTML = STAT_LABELS.map(
      ([key, label]) =>
        `<div class="stat"><dt>${label}</dt><dd><span class="bar" style="--v:${species.stats[key]}"></span></dd></div>`,
    ).join("");
    swatches.innerHTML = species.skins
      .map(
        (
          s,
          i,
        ) => `<button type="button" role="radio" data-i="${i}" aria-checked="${i === skinIndex}"${locked(s) ? ' class="is-locked"' : ""}
          aria-label="${esc(locked(s) ? `${s.name}, not owned` : s.name)}" style="--a:${s.swatch[0]};--b:${s.swatch[1]}"></button>`,
      )
      .join("");
    speciesButtons.forEach((b, i) =>
      b.setAttribute("aria-current", String(i === speciesIndex)),
    );
  }

  function renderParty(party: string[]) {
    partyCount.textContent = `${party.length} of ${maxParty} companions chosen. They follow your hero into battle.`;
    partyButtons.forEach((b) => {
      const on = party.includes(b.dataset.id!);
      b.setAttribute("aria-pressed", String(on));
      b.textContent = on ? "In party" : "Add to party";
      b.closest("li")!.classList.toggle("is-in", on);
    });
    const names = party
      .map((id) => companions.find((c) => c.id === id)?.name)
      .filter(Boolean);
    homeParty.textContent = names.length
      ? `With ${names.join(" and ")}`
      : "Travelling alone";
  }

  function renderWeapon(w: string) {
    el.querySelectorAll<HTMLButtonElement>(".weapon-grid button").forEach((b) =>
      b.setAttribute("aria-checked", String(b.dataset.weapon === w)),
    );
  }

  const badgeEl = q<HTMLElement>(".tab-badge");
  return {
    render,
    renderWeapon,
    renderParty,
    setTab,
    /** Where the Online tab draws itself. */
    online: q<HTMLElement>(".online:not(.store)"),
    store: q<HTMLElement>(".store"),
    /** Where the hero's Outfit tab draws its picker, for heroes dressed from an outfit kit. */
    outfitHost: q<HTMLElement>(".hd-outfit"),
    /** Show or hide the Outfit tab (heroes with a single model have none). */
    setOutfit(available: boolean) {
      outfitTab.hidden = !available;
      if (!available && sub === "outfit") setSub("info");
    },
    setShards(n: number | null) {
      const w = q<HTMLElement>(".wallet");
      w.hidden = n === null;
      w.querySelector("span")!.textContent = (n ?? 0).toLocaleString();
    },
    /** Invites and friend requests waiting, shown on the Online tab. */
    setBadge(n: number) {
      badgeEl.hidden = n <= 0;
      badgeEl.textContent = String(n);
    },
    dispose() {
      gfx.dispose();
      window.removeEventListener("keydown", onKey);
      offPad();
      el.remove();
    },
  };
}
