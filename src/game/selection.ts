import type { Selection } from '../data/types';

const KEY = 'lophidonia.selection';

function resolve(storage?: Storage): Storage | undefined {
  return storage ?? (globalThis as { localStorage?: Storage }).localStorage;
}

export function saveSelection(sel: Selection, storage?: Storage): void {
  try {
    resolve(storage)?.setItem(KEY, JSON.stringify(sel));
  } catch {}
}

export function loadSelection(storage?: Storage): Selection | null {
  try {
    const raw = resolve(storage)?.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (typeof v?.speciesId !== 'string' || typeof v?.skinId !== 'string') return null;
    return { speciesId: v.speciesId, skinId: v.skinId };
  } catch {
    return null;
  }
}
