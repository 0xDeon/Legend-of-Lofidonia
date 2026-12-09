import { HEROES as ROSTER } from '../data/roster';
import { current, initialState, nextSkin, nextSpecies, toSelection } from './pickerState';

const last = ROSTER.length - 1;

test('initial with no saved -> 0,0', () => {
  expect(initialState(ROSTER)).toEqual({ speciesIndex: 0, skinIndex: 0 });
  expect(initialState(ROSTER, null)).toEqual({ speciesIndex: 0, skinIndex: 0 });
});

test('initial with saved valid -> matching indices', () => {
  expect(initialState(ROSTER, { speciesId: 'goblin-tinker', skinId: 'original', companions: [] })).toEqual({ speciesIndex: 6, skinIndex: 0 });
});

test('initial with saved unknown species -> 0,0', () => {
  expect(initialState(ROSTER, { speciesId: 'ghost', skinId: 'classic', companions: [] })).toEqual({ speciesIndex: 0, skinIndex: 0 });
});

test('initial with saved unknown skin -> species idx, skin 0', () => {
  expect(initialState(ROSTER, { speciesId: 'frosty', skinId: 'nope', companions: [] })).toEqual({ speciesIndex: 2, skinIndex: 0 });
});

test('nextSpecies wraps both directions', () => {
  expect(nextSpecies({ speciesIndex: last, skinIndex: 0 }, ROSTER, 1).speciesIndex).toBe(0);
  expect(nextSpecies({ speciesIndex: 0, skinIndex: 0 }, ROSTER, -1).speciesIndex).toBe(last);
});

test('nextSpecies resets skinIndex to 0', () => {
  expect(nextSpecies({ speciesIndex: 0, skinIndex: 2 }, ROSTER, 1)).toEqual({ speciesIndex: 1, skinIndex: 0 });
});

test('nextSkin wraps within species', () => {
  const n = ROSTER[0].skins.length;
  expect(nextSkin({ speciesIndex: 0, skinIndex: n - 1 }, ROSTER, 1)).toEqual({ speciesIndex: 0, skinIndex: 0 });
  expect(nextSkin({ speciesIndex: 0, skinIndex: 0 }, ROSTER, -1)).toEqual({ speciesIndex: 0, skinIndex: n - 1 });
});

test('toSelection returns ids', () => {
  expect(toSelection({ speciesIndex: 4, skinIndex: 0 }, ROSTER, ['cogling'])).toEqual({ speciesId: 'paladin', skinId: 'original', companions: ['cogling'] });
  expect(current({ speciesIndex: 2, skinIndex: 0 }, ROSTER).species.id).toBe('frosty');
});

test('an unowned Store skin sets out as the first skin', () => {
  const i = ROSTER.findIndex((s) => s.skins.some((k) => k.item));
  const k = ROSTER[i].skins.findIndex((s) => s.item);
  const s = { speciesIndex: i, skinIndex: k };
  expect(toSelection(s, ROSTER).skinId).toBe(ROSTER[i].skins[0].id);
  expect(toSelection(s, ROSTER, [], new Set([ROSTER[i].skins[k].item!])).skinId).toBe(ROSTER[i].skins[k].id);
});
