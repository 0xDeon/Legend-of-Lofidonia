import { PRESETS, RANGES, onQualityChange, quality, qualityPreset, setPreset, setQuality, type PresetName, type Quality } from '../engine/quality';

const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];

/** Graphics settings for the options panel: a preset row, switches, and a slider for every setting. */
export function graphicsPanel(): { el: HTMLElement; dispose(): void } {
  const el = document.createElement('section');
  el.className = 'gfx';
  const slider = (r: (typeof RANGES)[number]) => `
    <label class="gfx-row">
      <span>${r.label}${r.onLoad ? ' <em>*</em>' : ''}</span>
      <input type="range" data-key="${r.key}" min="${r.min}" max="${r.max}" step="${r.step}" />
      <output data-out="${r.key}"></output>
    </label>`;
  el.innerHTML = `
    <h3 class="gfx-title">Graphics</h3>
    <div class="gfx-presets" role="group" aria-label="Quality preset">
      ${PRESET_NAMES.map((p) => `<button type="button" data-preset="${p}">${p}</button>`).join('')}
    </div>
    <label class="gfx-row gfx-check"><span>Post-processing <em>*</em></span><input type="checkbox" data-key="post" /></label>
    <label class="gfx-row gfx-check"><span>Ambient occlusion</span><input type="checkbox" data-key="ao" /></label>
    <label class="gfx-row gfx-check"><span>Bloom</span><input type="checkbox" data-key="bloom" /></label>
    <label class="gfx-row gfx-check"><span>Anti-aliasing (MSAA) <em>*</em></span><input type="checkbox" data-key="msaa" /></label>
    <label class="gfx-row"><span>Shadow detail <em>*</em></span>
      <select data-key="shadowRes"><option value="1024">Low</option><option value="2048">Medium</option><option value="4096">High</option></select>
    </label>
    ${RANGES.map(slider).join('')}
    <p class="panel-note gfx-note"><em>*</em> takes effect the next time you enter the world.</p>`;

  const fmt = (k: keyof Quality, v: number) => (k === 'grassRange' || k === 'flowerRange' || k === 'shadowRange' || k === 'treeSpacing' ? `${v} m` : `${Math.round(v * 100)}%`);
  function show(q: Quality) {
    const p = qualityPreset();
    el.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === p)));
    el.querySelectorAll<HTMLInputElement>('input[type=range]').forEach((i) => {
      const k = i.dataset.key as keyof Quality;
      i.value = String(q[k]);
      el.querySelector<HTMLOutputElement>(`[data-out="${k}"]`)!.textContent = fmt(k, Number(q[k]));
    });
    el.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((i) => {
      const k = i.dataset.key as keyof Quality;
      i.checked = k === 'msaa' ? q.msaa > 1 : Boolean(q[k]);
    });
    el.querySelector<HTMLSelectElement>('select[data-key=shadowRes]')!.value = String(q.shadowRes);
  }

  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]');
    if (b) setPreset(b.dataset.preset as PresetName);
  });
  el.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    const k = t.dataset.key as keyof Quality;
    if (!k) return;
    if (t instanceof HTMLInputElement && t.type === 'checkbox') {
      if (k === 'msaa') setQuality('msaa', t.checked ? 4 : 1);
      else setQuality(k as 'post' | 'ao' | 'bloom', t.checked);
    } else if (k === 'shadowRes') setQuality('shadowRes', Number(t.value) as Quality['shadowRes']);
    else setQuality(k as Exclude<keyof Quality, 'msaa' | 'shadowRes' | 'post' | 'ao' | 'bloom'>, Number(t.value));
  });
  const off = onQualityChange(show);
  show(quality());
  return { el, dispose: () => void off() };
}
