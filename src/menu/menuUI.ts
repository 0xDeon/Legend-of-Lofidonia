import type { Skin, Species, Stats } from '../data/types';
import { CHAPTERS } from '../data/chapters';

export type Tab = 'home' | 'chapters' | 'character' | 'store' | 'options';

export type MenuHandlers = {
  tab(t: Tab): void;
  species(dir: 1 | -1): void;
  pickSpecies(index: number): void;
  skin(dir: 1 | -1): void;
  pickSkin(index: number): void;
  begin(): void;
  continueGame(): void;
};

const STAT_LABELS: [keyof Stats, string][] = [
  ['hp', 'Stamina'],
  ['atk', 'Power'],
  ['def', 'Guard'],
  ['spd', 'Speed'],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const EMBLEM = `<svg viewBox="0 0 64 64" aria-hidden="true">
  <path d="M32 6 L41 28 L32 60 L23 28 Z" fill="currentColor" opacity=".9"/>
  <path d="M32 14 L36 28 L32 48 L28 28 Z" fill="#141a3f"/>
  <path d="M23 28 Q10 24 7 8 Q15 18 25 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <path d="M41 28 Q54 24 57 8 Q49 18 39 20" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
  <path d="M22 36 Q14 40 12 50 M42 36 Q50 40 52 50" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const SHARD = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 L17 10 L12 22 L7 10 Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 10 H17" stroke="currentColor" stroke-width="1.4"/></svg>`;

export function createMenuUI(root: HTMLElement, roster: Species[], canContinue: boolean, h: MenuHandlers) {
  const el = document.createElement('div');
  el.className = 'menu';
  el.innerHTML = `
    <nav class="topbar" aria-label="Main menu">
      <div class="tabs tabs-left">
        <button class="tab" data-tab="home" type="button">New game</button>
        <button class="tab" data-act="continue" type="button" ${canContinue ? '' : 'disabled'}>Continue</button>
        <button class="tab" data-tab="chapters" type="button">Chapters</button>
      </div>
      <div class="emblem">${EMBLEM}</div>
      <div class="tabs tabs-right">
        <button class="tab" data-tab="character" type="button">Character</button>
        <button class="tab" data-tab="store" type="button">Store</button>
        <button class="tab" data-tab="options" type="button">Options</button>
      </div>
    </nav>
    <div class="wallet" title="Mystic shards recovered">${SHARD}<span>0 / 7</span></div>

    <section class="home">
      <p class="home-species"></p>
      <h1 class="home-name"></h1>
      <button class="begin" type="button">Begin journey</button>
    </section>

    <aside class="notice">
      <h2 class="notice-head">A new rumor</h2>
      <div class="notice-body">
        <div class="notice-icon">${SHARD}</div>
        <p>A Mossling scout was seen near the Whispering Grove the night the princess fell. Someone should ask what it saw.</p>
      </div>
      <button class="notice-btn" type="button" data-tab="chapters">View chapters</button>
    </aside>

    <aside class="panel" data-panel="character" aria-label="Character">
      <h2 class="panel-title">Character</h2>
      <ol class="species-list">${roster
        .map(
          (s, i) => `<li><button type="button" data-i="${i}" style="--theme:${s.theme}">
            <span class="sp-name">${esc(s.name)}</span><span class="sp-ability">${esc(s.ability.name)}</span>
          </button></li>`,
        )
        .join('')}</ol>
      <p class="sp-lore"></p>
      <dl class="sp-stats"></dl>
      <div class="sp-ability-box"><h3></h3><p></p></div>
      <div class="sp-skins">
        <span class="sp-skins-label">Skin <strong></strong></span>
        <div class="swatches" role="radiogroup" aria-label="Skin"></div>
      </div>
    </aside>

    <aside class="panel" data-panel="chapters" aria-label="Chapters">
      <h2 class="panel-title">Chapters</h2>
      <ol class="chapters">${CHAPTERS.map(
        (c, i) => `<li class="${c.unlocked ? '' : 'locked'}">
          <span class="ch-no">${i + 1}</span>
          <div><strong>${esc(c.title)}</strong><p>${esc(c.unlocked ? c.blurb : 'Locked. Finish the previous chapter.')}</p></div>
        </li>`,
      ).join('')}</ol>
    </aside>

    <aside class="panel" data-panel="store" aria-label="Store">
      <h2 class="panel-title">Store</h2>
      <p class="panel-note">Skins and companions become collectibles on Sui in a later milestone. Recovered shards will be spent here.</p>
    </aside>

    <aside class="panel" data-panel="options" aria-label="Options">
      <h2 class="panel-title">Options</h2>
      <dl class="controls">
        <div><dt>Browse characters</dt><dd>Arrow keys or WASD</dd></div>
        <div><dt>Switch tab</dt><dd>Q and E</dd></div>
        <div><dt>Begin</dt><dd>Enter</dd></div>
        <div><dt>Rotate character</dt><dd>Drag</dd></div>
      </dl>
    </aside>

    <p class="version">Lophidonia v0.1</p>
  `;
  root.appendChild(el);

  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const homeName = q<HTMLElement>('.home-name');
  const homeSpecies = q<HTMLElement>('.home-species');
  const lore = q<HTMLElement>('.sp-lore');
  const stats = q<HTMLElement>('.sp-stats');
  const abilityName = q<HTMLElement>('.sp-ability-box h3');
  const abilityDesc = q<HTMLElement>('.sp-ability-box p');
  const skinName = q<HTMLElement>('.sp-skins-label strong');
  const swatches = q<HTMLElement>('.swatches');
  const speciesButtons = [...el.querySelectorAll<HTMLButtonElement>('.species-list button')];
  const tabButtons = [...el.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const order: Tab[] = ['home', 'chapters', 'character', 'store', 'options'];
  let tab: Tab = 'home';

  tabButtons.forEach((b) => b.addEventListener('click', () => h.tab(b.dataset.tab as Tab)));
  q<HTMLButtonElement>('[data-act="continue"]').addEventListener('click', () => h.continueGame());
  q<HTMLButtonElement>('.begin').addEventListener('click', () => h.begin());
  speciesButtons.forEach((b) => b.addEventListener('click', () => h.pickSpecies(Number(b.dataset.i))));
  swatches.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
    if (b) h.pickSkin(Number(b.dataset.i));
  });

  function onKey(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (k === 'q' || k === 'e') {
      const i = order.indexOf(tab);
      h.tab(order[(i + (k === 'e' ? 1 : -1) + order.length) % order.length]);
    } else if (k === 'arrowup' || k === 'w' || k === 'arrowleft' || k === 'a') {
      if (k === 'arrowup' || k === 'w') h.species(-1);
      else h.skin(-1);
    } else if (k === 'arrowdown' || k === 's' || k === 'arrowright' || k === 'd') {
      if (k === 'arrowdown' || k === 's') h.species(1);
      else h.skin(1);
    } else if (k === 'enter' && !(e.target instanceof HTMLButtonElement)) h.begin();
    else if (k === 'escape') h.tab('home');
    else return;
    e.preventDefault();
  }
  window.addEventListener('keydown', onKey);

  function setTab(t: Tab) {
    tab = t;
    el.dataset.tab = t;
    el.querySelectorAll<HTMLButtonElement>('.tab[data-tab]').forEach((b) =>
      b.setAttribute('aria-current', String(b.dataset.tab === t)),
    );
  }
  setTab('home');

  function render(species: Species, skin: Skin, speciesIndex: number, skinIndex: number) {
    el.style.setProperty('--theme', species.theme);
    homeName.textContent = species.name;
    homeSpecies.textContent = `${skin.name} skin  /  ${species.ability.name}`;
    lore.textContent = species.lore;
    abilityName.textContent = species.ability.name;
    abilityDesc.textContent = species.ability.description;
    skinName.textContent = skin.name;
    stats.innerHTML = STAT_LABELS.map(
      ([key, label]) =>
        `<div class="stat"><dt>${label}</dt><dd><span class="bar" style="--v:${species.stats[key]}"></span></dd></div>`,
    ).join('');
    swatches.innerHTML = species.skins
      .map(
        (s, i) => `<button type="button" role="radio" data-i="${i}" aria-checked="${i === skinIndex}"
          aria-label="${esc(s.name)}" style="--a:${s.swatch[0]};--b:${s.swatch[1]}"></button>`,
      )
      .join('');
    speciesButtons.forEach((b, i) => b.setAttribute('aria-current', String(i === speciesIndex)));
  }

  return {
    render,
    setTab,
    dispose() {
      window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}
