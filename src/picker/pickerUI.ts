import { formatStat } from '../characters/character';
import type { Skin, Species, Stats } from '../data/types';

export type PickerHandlers = {
  species(dir: 1 | -1): void;
  pickSpecies(index: number): void;
  skin(dir: 1 | -1): void;
  pickSkin(index: number): void;
  confirm(): void;
};

const STAT_LABELS: [keyof Stats, string][] = [
  ['hp', 'Stamina'],
  ['atk', 'Power'],
  ['def', 'Guard'],
  ['spd', 'Speed'],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function createPickerUI(root: HTMLElement, roster: Species[], h: PickerHandlers) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `
    <div class="console" aria-hidden="true">
      <span class="lamp lamp-l"></span><span class="lamp lamp-r"></span>
      <span class="leds leds-l"></span><span class="leds leds-r"></span>
      <span class="meter"></span><span class="grille"></span>
    </div>
    <section class="hero" aria-live="polite">
      <h1 class="hero-name"></h1>
      <p class="hero-placeholder" hidden>Placeholder model. Drop the real one in public/models.</p>
      <dl class="hero-stats"></dl>
      <div class="hero-skin">
        <button class="skin-arrow" data-dir="-1" type="button" aria-label="Previous skin">&#9664;</button>
        <div class="skin-body">
          <span class="skin-name"></span>
          <div class="skin-swatches" role="radiogroup" aria-label="Skin"></div>
        </div>
        <button class="skin-arrow" data-dir="1" type="button" aria-label="Next skin">&#9654;</button>
      </div>
    </section>
    <section class="select">
      <h2 class="select-title">Select your hero</h2>
      <ol class="cards">${roster
        .map(
          (s, i) => `
          <li>
            <button class="card" type="button" data-i="${i}" style="--theme:${s.theme}">
              <span class="card-tab">${esc(s.name)}</span>
              <span class="card-ability">${esc(s.ability.name)}</span>
              <span class="card-lore">${esc(s.lore)}</span>
            </button>
          </li>`,
        )
        .join('')}</ol>
      <button class="start" type="button">Press start</button>
    </section>
  `;
  root.appendChild(el);

  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const name = q<HTMLElement>('.hero-name');
  const placeholder = q<HTMLElement>('.hero-placeholder');
  const stats = q<HTMLElement>('.hero-stats');
  const skinName = q<HTMLElement>('.skin-name');
  const swatches = q<HTMLElement>('.skin-swatches');
  const cards = [...el.querySelectorAll<HTMLButtonElement>('.card')];

  cards.forEach((b) => b.addEventListener('click', () => h.pickSpecies(Number(b.dataset.i))));
  el.querySelectorAll<HTMLButtonElement>('.skin-arrow').forEach((b) =>
    b.addEventListener('click', () => h.skin(Number(b.dataset.dir) as 1 | -1)),
  );
  swatches.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
    if (b) h.pickSkin(Number(b.dataset.i));
  });
  q<HTMLButtonElement>('.start').addEventListener('click', () => h.confirm());

  function onKey(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (k === 'arrowup' || k === 'w') h.species(-1);
    else if (k === 'arrowdown' || k === 's') h.species(1);
    else if (k === 'arrowleft' || k === 'a') h.skin(-1);
    else if (k === 'arrowright' || k === 'd') h.skin(1);
    else if (k === 'enter' && !(e.target instanceof HTMLButtonElement)) h.confirm();
    else return;
    e.preventDefault();
  }
  window.addEventListener('keydown', onKey);

  function render(species: Species, skin: Skin, speciesIndex: number, skinIndex: number) {
    el.style.setProperty('--theme', species.theme);
    name.textContent = `[${species.name}]`;
    stats.innerHTML = STAT_LABELS.map(
      ([key, label]) => `<div class="stat"><dt>${label}:</dt><dd>[${formatStat(species.stats[key])}]</dd></div>`,
    ).join('');
    skinName.textContent = skin.name;
    swatches.innerHTML = species.skins
      .map(
        (s, i) => `<button type="button" role="radio" data-i="${i}" aria-checked="${i === skinIndex}"
          aria-label="${esc(s.name)}" style="--a:${s.swatch[0]};--b:${s.swatch[1]}"></button>`,
      )
      .join('');
    cards.forEach((b, i) => b.setAttribute('aria-current', String(i === speciesIndex)));
    cards[speciesIndex]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  return {
    render,
    setPlaceholder(on: boolean) {
      placeholder.hidden = !on;
    },
    setBusy(on: boolean) {
      el.classList.toggle('is-busy', on);
    },
    dispose() {
      window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}
