import { SLOTS } from '../characters/outfits/kit';
import type { OutfitManager } from '../characters/outfits/outfitManager';
import { sharedTextureStats } from '../characters/outfits/sharedTextures';

/**
 * Dev-only: a panel to put on or take off any piece per slot on one character, with the triangles worn and the
 * body regions hidden. Slot selects carry data-slot, so scripts can drive it (tools screenshots).
 */
export function createOutfitPanel(outfit: OutfitManager): HTMLElement {
  const el = document.createElement('div');
  el.className = 'dev-outfits';
  el.style.cssText =
    'position:fixed;left:8px;top:8px;z-index:50;background:rgba(10,12,20,.82);color:#e8ecf5;padding:10px 12px;' +
    'border-radius:8px;font:13px/1.4 system-ui,sans-serif;font-variant-numeric:tabular-nums;display:grid;gap:6px;min-width:250px;max-width:300px';
  const status = document.createElement('div');
  const render = () => {
    el.querySelectorAll<HTMLSelectElement>('select').forEach((s) => (s.value = outfit.worn.get(s.dataset.slot as never)?.piece.id ?? ''));
    const tris = [...outfit.worn.values()].reduce((n, w) => n + (w.piece.tris ?? 0), 0);
    const hidden = [...outfit.worn.values()].flatMap((w) => w.piece.hides);
    const tex = sharedTextureStats();
    status.textContent = `pieces ${tris.toLocaleString()} tris · hidden: ${hidden.join(', ') || 'none'} · shared textures ${tex.length}`;
  };
  for (const slot of SLOTS) {
    const row = document.createElement('label');
    row.style.cssText = 'display:grid;grid-template-columns:80px 1fr;gap:8px;align-items:center';
    const sel = document.createElement('select');
    sel.dataset.slot = slot;
    sel.add(new Option('(none)', ''));
    for (const p of outfit.pieces.filter((p) => p.slot === slot)) sel.add(new Option(`${p.id} · ${p.tris ?? '?'} tris`, p.id));
    sel.addEventListener('change', async () => {
      sel.disabled = true;
      try {
        if (sel.value) await outfit.equip(sel.value);
        else outfit.unequip(slot);
      } finally {
        sel.disabled = false;
        render();
      }
    });
    row.append(slot, sel);
    el.append(row);
  }
  el.append(status);
  outfit.onChange(render);
  render();
  document.body.append(el);
  return el;
}
