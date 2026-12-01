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
    const companions = Array.isArray(v.companions) ? v.companions.filter((c: unknown) => typeof c === 'string') : [];
    const weapon = ['fists', 'sword', 'great', 'axe', 'bow'].includes(v.weapon) ? v.weapon : undefined;
    return weapon ? { speciesId: v.speciesId, skinId: v.skinId, companions, weapon } : { speciesId: v.speciesId, skinId: v.skinId, companions };
  } catch {
    return null;
  }
}

export function toggleCompanion(party: string[], id: string, max: number): string[] {
  if (party.includes(id)) return party.filter((c) => c !== id);
  return [...party, id].slice(-max);
}
