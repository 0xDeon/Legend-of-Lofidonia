import { ROSTER } from './roster';

test('roster has lofi first', () => {
  expect(ROSTER[0].id).toBe('lofi');
});

test('species ids unique', () => {
  expect(new Set(ROSTER.map((s) => s.id)).size).toBe(ROSTER.length);
});

test('every species has >=1 skin, skin ids unique within species', () => {
  for (const s of ROSTER) {
    expect(s.skins.length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.skins.map((k) => k.id)).size).toBe(s.skins.length);
  }
});

test('stats within 1..10', () => {
  for (const s of ROSTER) {
    for (const v of Object.values(s.stats)) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(10);
    }
  }
});

test('palette colors are #rrggbb', () => {
  for (const s of ROSTER) {
    for (const k of s.skins) {
      for (const c of Object.values(k.palette)) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    }
  }
});
