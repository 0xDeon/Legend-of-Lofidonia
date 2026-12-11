import { SLOTS, type Slot } from '../characters/outfits/kit';
import type { OutfitManager } from '../characters/outfits/outfitManager';

const SLOT_NAMES: Record<Slot, string> = { head: 'Head', hair: 'Hair', torso: 'Top', legs: 'Bottom', feet: 'Feet', hands: 'Hands', accessory: 'Extra' };

/** A piece's name for players: the kit's name for it, else its id made readable. */
export function pieceName(m: OutfitManager, id: string): string {
  return m.kit.names?.[id] ?? id.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Wardrobe: pick a named outfit, or step each slot through the pieces this body can wear. The character in the
 * world is the preview: the camera turns to face it while the menu is open. Changes go through the outfit (and so
 * into the save, see wardrobe.ts).
 */
export function createWardrobeMenu(parent: HTMLElement, outfit: OutfitManager, closeHint: string) {
  const el = document.createElement('div');
  el.className = 'wardrobe';
  el.hidden = true;
  const slots = SLOTS.filter((s) => outfit.pieces.some((p) => p.slot === s));
  const named = outfit.kit.outfits ?? [];
  el.innerHTML = `<p>Wardrobe</p>
    ${named.length ? `<h3>Outfits</h3><div class="wardrobe-outfits">${named.map((o) => `<button type="button" data-outfit="${o.id}">${o.name}</button>`).join('')}</div>` : ''}
    <h3>Pieces</h3>
    <div class="wardrobe-slots">${slots
      .map(
        (s) =>
          `<span>${SLOT_NAMES[s]}</span><button type="button" data-slot="${s}" data-step="-1" aria-label="Previous ${SLOT_NAMES[s]}">&lsaquo;</button><b data-name="${s}"></b><button type="button" data-slot="${s}" data-step="1" aria-label="Next ${SLOT_NAMES[s]}">&rsaquo;</button>`,
      )
      .join('')}</div>
    <small></small>`;
  const hint = el.querySelector('small')!;
  let busy = 0;

  const choices = (s: Slot) => [null, ...outfit.pieces.filter((p) => p.slot === s).map((p) => p.id)];
  const render = () => {
    const on = outfit.outfitWorn();
    el.querySelectorAll<HTMLButtonElement>('button[data-outfit]').forEach((b) => b.classList.toggle('is-on', b.dataset.outfit === on));
    for (const s of slots) {
      const id = outfit.worn.get(s)?.piece.id;
      el.querySelector(`b[data-name="${s}"]`)!.textContent = id ? pieceName(outfit, id) : 'None';
    }
    el.classList.toggle('is-busy', busy > 0);
    hint.textContent = closeHint;
  };
  const run = async (p: Promise<void> | void) => {
    busy++;
    render();
    try {
      await p;
    } finally {
      busy--;
      render();
    }
  };
  const step = (s: Slot, d: number) => {
    const list = choices(s);
    const at = list.indexOf(outfit.worn.get(s)?.piece.id ?? null);
    const next = list[(at + d + list.length) % list.length];
    return run(next ? outfit.equip(next) : outfit.unequip(s));
  };
  el.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.dataset.outfit) void run(outfit.wearOutfit(b.dataset.outfit));
    else if (b.dataset.slot) void step(b.dataset.slot as Slot, Number(b.dataset.step));
  });
  const off = outfit.onChange(render);
  render();
  parent.append(el);

  return {
    el,
    get open() {
      return !el.hidden;
    },
    toggle() {
      el.hidden = !el.hidden;
      if (!el.hidden) render();
    },
    close() {
      el.hidden = true;
    },
    /** Step one slot (gamepad, scripts). */
    step,
    dispose() {
      off();
      el.remove();
    },
  };
}
