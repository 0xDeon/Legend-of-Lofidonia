import type { Selection, Skin, Species } from '../data/types';

export type PickerState = { speciesIndex: number; skinIndex: number };

const wrap = (i: number, n: number) => ((i % n) + n) % n;

export function initialState(roster: Species[], saved?: Selection | null): PickerState {
  const speciesIndex = saved ? roster.findIndex((s) => s.id === saved.speciesId) : -1;
  if (speciesIndex < 0) return { speciesIndex: 0, skinIndex: 0 };
  const skinIndex = roster[speciesIndex].skins.findIndex((k) => k.id === saved!.skinId);
  return { speciesIndex, skinIndex: Math.max(0, skinIndex) };
}

export function nextSpecies(s: PickerState, roster: Species[], dir: 1 | -1): PickerState {
  return { speciesIndex: wrap(s.speciesIndex + dir, roster.length), skinIndex: 0 };
}

export function nextSkin(s: PickerState, roster: Species[], dir: 1 | -1): PickerState {
  const n = roster[s.speciesIndex].skins.length;
  return { speciesIndex: s.speciesIndex, skinIndex: wrap(s.skinIndex + dir, n) };
}

export function current(s: PickerState, roster: Species[]): { species: Species; skin: Skin } {
  const species = roster[s.speciesIndex];
  return { species, skin: species.skins[s.skinIndex] };
}

/** A Store skin the player does not own is only a preview: the hero sets out in their first skin. */
export function toSelection(s: PickerState, roster: Species[], companions: string[] = [], owned: ReadonlySet<string> = new Set()): Selection {
  const { species, skin } = current(s, roster);
  const usable = !skin.item || owned.has(skin.item);
  return { speciesId: species.id, skinId: usable ? skin.id : species.skins[0].id, companions };
}
