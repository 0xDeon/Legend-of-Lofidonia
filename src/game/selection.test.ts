import { loadSelection, saveSelection, toggleCompanion } from './selection';

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

function throwingStorage(): Storage {
  const boom = () => { throw new Error('denied'); };
  return { length: 0, clear: boom, getItem: boom, key: boom, removeItem: boom, setItem: boom };
}

test('save then load roundtrips with companions', () => {
  const s = fakeStorage();
  saveSelection({ speciesId: 'frost', skinId: 'classic', companions: ['mossling'] }, s);
  expect(loadSelection(s)).toEqual({ speciesId: 'frost', skinId: 'classic', companions: ['mossling'] });
});

test('old saves without companions load with an empty party', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', JSON.stringify({ speciesId: 'lofi', skinId: 'classic' }));
  expect(loadSelection(s)).toEqual({ speciesId: 'lofi', skinId: 'classic', companions: [] });
});

test('non-string companion entries are dropped', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', JSON.stringify({ speciesId: 'frost', skinId: 'classic', companions: ['cogling', 4, null] }));
  expect(loadSelection(s)?.companions).toEqual(['cogling']);
});

test('load returns null on bad JSON', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', '{not json');
  expect(loadSelection(s)).toBeNull();
});

test('load returns null on missing fields', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', JSON.stringify({ speciesId: 'frost' }));
  expect(loadSelection(s)).toBeNull();
});

test('save/load do not throw when storage throws', () => {
  const s = throwingStorage();
  expect(() => saveSelection({ speciesId: 'frost', skinId: 'classic', companions: [] }, s)).not.toThrow();
  expect(loadSelection(s)).toBeNull();
});

test('load returns null when no storage exists', () => {
  expect(loadSelection()).toBeNull();
});

test('toggleCompanion adds, removes, and caps the party', () => {
  expect(toggleCompanion([], 'mossling', 2)).toEqual(['mossling']);
  expect(toggleCompanion(['mossling'], 'mossling', 2)).toEqual([]);
  expect(toggleCompanion(['mossling', 'cogling'], 'embertail', 2)).toEqual(['cogling', 'embertail']);
});
