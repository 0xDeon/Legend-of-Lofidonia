import { loadSelection, saveSelection } from './selection';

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

test('save then load roundtrips', () => {
  const s = fakeStorage();
  saveSelection({ speciesId: 'lofi', skinId: 'dusk' }, s);
  expect(loadSelection(s)).toEqual({ speciesId: 'lofi', skinId: 'dusk' });
});

test('load returns null on bad JSON', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', '{not json');
  expect(loadSelection(s)).toBeNull();
});

test('load returns null on missing fields', () => {
  const s = fakeStorage();
  s.setItem('lophidonia.selection', JSON.stringify({ speciesId: 'lofi' }));
  expect(loadSelection(s)).toBeNull();
});

test('save/load do not throw when storage throws', () => {
  const s = throwingStorage();
  expect(() => saveSelection({ speciesId: 'lofi', skinId: 'classic' }, s)).not.toThrow();
  expect(loadSelection(s)).toBeNull();
});

test('load returns null when no storage exists', () => {
  expect(loadSelection()).toBeNull();
});
