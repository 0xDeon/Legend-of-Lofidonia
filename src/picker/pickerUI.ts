import type { Skin, Species, Stats } from '../data/types';

export type PickerHandlers = {
  species(dir: 1 | -1): void;
  pickSpecies(index: number): void;
  skin(dir: 1 | -1): void;
  pickSkin(index: number): void;
  confirm(): void;
};

const STAT_LABELS: [keyof Stats, string][] = [
  ['hp', 'Health'],
  ['atk', 'Attack'],
  ['def', 'Defense'],
  ['spd', 'Speed'],
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export function createPickerUI(root: HTMLElement, roster: Species[], h: PickerHandlers) {
  const el = document.createElement('div');
  el.className = 'picker';
  el.innerHTML = `
    <header class="picker-brand">
      <h1>Lophidonia</h1>
      <p>Choose who carries the shards.</p>
    </header>
    <section class="picker-panel" aria-live="polite">
      <h2 class="picker-name"></h2>
      <p class="picker-lore"></p>
      <dl class="picker-stats"></dl>
      <div class="picker-ability">
        <h3></h3>
        <p></p>
      </div>
      <div class="picker-skins">
        <div class="picker-skins-head">
          <span>Skin</span>
          <strong class="picker-skin-name"></strong>
        </div>
        <div class="picker-swatches" role="radiogroup" aria-label="Skin"></div>
      </div>
      <button class="picker-begin" type="button">Begin journey</button>
    </section>
    <nav class="picker-tracks" aria-label="Species">
      <button class="picker-arrow" data-dir="-1" type="button" aria-label="Previous species">&lsaquo;</button>
      <ol>${roster
        .map(
          (s, i) =>
            `<li><button type="button" data-i="${i}"><span class="track-no">A${i + 1}</span>${esc(s.name)}</button></li>`,
        )
        .join('')}</ol>
      <button class="picker-arrow" data-dir="1" type="button" aria-label="Next species">&rsaquo;</button>
    </nav>
    <p class="picker-keys">Arrow keys or WASD to browse, Enter to begin</p>
  `;
  root.appendChild(el);

  const q = <T extends Element>(s: string) => el.querySelector(s) as T;
  const name = q<HTMLElement>('.picker-name');
  const lore = q<HTMLElement>('.picker-lore');
  const stats = q<HTMLElement>('.picker-stats');
  const abilityName = q<HTMLElement>('.picker-ability h3');
  const abilityDesc = q<HTMLElement>('.picker-ability p');
  const skinName = q<HTMLElement>('.picker-skin-name');
  const swatches = q<HTMLElement>('.picker-swatches');
  const trackButtons = [...el.querySelectorAll<HTMLButtonElement>('.picker-tracks ol button')];

  el.querySelectorAll<HTMLButtonElement>('.picker-arrow').forEach((b) =>
    b.addEventListener('click', () => h.species(Number(b.dataset.dir) as 1 | -1)),
  );
  trackButtons.forEach((b) => b.addEventListener('click', () => h.pickSpecies(Number(b.dataset.i))));
  swatches.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-i]');
    if (b) h.pickSkin(Number(b.dataset.i));
  });
  q<HTMLButtonElement>('.picker-begin').addEventListener('click', () => h.confirm());

  function onKey(e: KeyboardEvent) {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') h.species(-1);
    else if (k === 'arrowright' || k === 'd') h.species(1);
    else if (k === 'arrowup' || k === 'w') h.skin(-1);
    else if (k === 'arrowdown' || k === 's') h.skin(1);
    else if (k === 'enter' && !(e.target instanceof HTMLButtonElement)) h.confirm();
    else return;
    e.preventDefault();
  }
  window.addEventListener('keydown', onKey);

  function render(species: Species, skin: Skin, speciesIndex: number, skinIndex: number) {
    el.style.setProperty('--skin-accent', skin.palette.accent);
    el.style.setProperty('--skin-body', skin.palette.body);
    name.textContent = species.name;
    lore.textContent = species.lore;
    abilityName.textContent = species.ability.name;
    abilityDesc.textContent = species.ability.description;
    skinName.textContent = skin.name;
    stats.innerHTML = STAT_LABELS.map(
      ([key, label]) => `
        <div class="stat">
          <dt>${label}</dt>
          <dd><span class="stat-bar" style="--v:${species.stats[key]}"></span><span class="stat-num">${species.stats[key]}</span></dd>
        </div>`,
    ).join('');
    swatches.innerHTML = species.skins
      .map(
        (s, i) => `<button type="button" role="radio" data-i="${i}" aria-checked="${i === skinIndex}"
          aria-label="${esc(s.name)}" style="--a:${s.palette.body};--b:${s.palette.accent}"></button>`,
      )
      .join('');
    trackButtons.forEach((b, i) => b.setAttribute('aria-current', String(i === speciesIndex)));
  }

  return {
    render,
    dispose() {
      window.removeEventListener('keydown', onKey);
      el.remove();
    },
  };
}
