import type { Slot } from './kit';
import type { OutfitManager } from './outfitManager';

/**
 * What characters wear, by character id, for any system to change (loot, shops, quests): equip(id, piece) puts a
 * piece on, unequip(id, slot) takes one off. Characters dressed from an outfit kit register here while they are in
 * the world; the player's is saved on every change and put back on the next load.
 */
const live = new Map<string, OutfitManager>();
const KEY = 'lophidonia.outfits';

function store(storage?: Storage): Storage | undefined {
  return storage ?? (globalThis as { localStorage?: Storage }).localStorage;
}

/** The outfit of a character in the world, or null (not there, or not built from an outfit kit). */
export const outfitOf = (characterId: string): OutfitManager | null => live.get(characterId) ?? null;

function need(characterId: string): OutfitManager {
  const m = live.get(characterId);
  if (!m) throw new Error(`wardrobe: ${characterId} wears no outfit kit`);
  return m;
}

export const equip = (characterId: string, pieceId: string) => need(characterId).equip(pieceId);
export const unequip = (characterId: string, slot: Slot) => need(characterId).unequip(slot);
export const wearOutfit = (characterId: string, outfitId: string) => need(characterId).wearOutfit(outfitId);

/**
 * A character's outfit joins the wardrobe. With `save`, what it wears is saved (by character id) on every change.
 * Returns the leave function (call it when the character is disposed).
 */
export function register(characterId: string, m: OutfitManager, save = false, storage?: Storage): () => void {
  live.set(characterId, m);
  const off = save ? m.onChange(() => saveLoadout(characterId, m.loadout(), storage)) : () => {};
  return () => {
    off();
    if (live.get(characterId) === m) live.delete(characterId);
  };
}

function readAll(storage?: Storage): Record<string, string[]> {
  try {
    const v = JSON.parse(store(storage)?.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

export function saveLoadout(characterId: string, pieces: string[], storage?: Storage) {
  try {
    store(storage)?.setItem(KEY, JSON.stringify({ ...readAll(storage), [characterId]: pieces }));
  } catch {}
}

export function loadLoadout(characterId: string, storage?: Storage): string[] | null {
  const v = readAll(storage)[characterId];
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null;
}

/** Put a character's saved outfit back on (pieces it can no longer wear are skipped). */
export async function restoreLoadout(characterId: string, m: OutfitManager, storage?: Storage): Promise<void> {
  const saved = loadLoadout(characterId, storage);
  if (saved?.length) await m.wearAll(saved);
}
