import type { SpellId } from './spells';

/** Line-drawn glyphs for the spell bar, 24 units square, drawn in the slot's own colour. */
const P: Record<SpellId, string> = {
  fire: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.1 0-3.3 2.4-5.3 3.6-8.4.9 2 2 2.9 3 3.1-.3-2.9.9-5.6 3-7.1-.2 3 2.9 5.4 3.4 9.1.5 4.6-2.5 9.4-6.5 9.4z"/><path d="M12 21c-1.7 0-2.9-1.2-2.9-2.9 0-1.9 1.6-2.8 2.2-4.6 1.6 1.3 3.6 2.5 3.6 4.6 0 1.7-1.2 2.9-2.9 2.9z"/>',
  lance: '<path d="M3 21l11.5-11.5"/><path d="M14.5 9.5l1.6-5.6L21 3l-.9 4.9-5.6 1.6z"/><path d="M5.5 14.5l4 4M3.5 16.5l1.5 1.5"/>',
  sever: '<path d="M4 15L16 3M7 19L19 7M10 22l11-11"/>',
  shear: '<circle cx="12" cy="12" r="9.5"/><path d="M5 9l14 6M6 17L18 6M9 4.5l5 15M4.5 13.5L19.5 9"/>',
  eclipse: '<circle cx="12" cy="12" r="8.5"/><path d="M15.5 4.2a8.5 8.5 0 0 1 0 15.6 6.4 6.4 0 0 0 0-15.6z" fill="currentColor"/>',
  explosion: '<path d="M12 2l2 6 5-3.5-2.4 5.6L22 12l-5.4 1.4L19 19l-5-2.8L12 22l-2-5.8L5 19l2.4-5.6L2 12l5.4-1L5 5l5 3z"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/>',
  singularity: '<path d="M12 12.6a.6.6 0 1 1 .6-.6M12 9.5a2.5 2.5 0 1 1-2.5 2.5M12 6a6 6 0 1 1-6 6M12 2.5a9.5 9.5 0 1 1-9.5 9.5"/>',
  tornado: '<path d="M3 4h18M5 8h14.5M8 12h10M10 16h6.5M11 20h3"/>',
  thunder: '<path d="M13.5 2L5 13.5h6L9.5 22 19 9.5h-6.2z"/>',
  ascend: '<path d="M5 12l7-7 7 7M5 19l7-7 7 7"/><path d="M12 5v-3"/>',
  stillmind: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
};

export const spellIcon = (id: SpellId) =>
  `<svg class="spell-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[id]}</svg>`;
