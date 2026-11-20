import { ROSTER } from './roster';

const HEX = /^#[0-9a-f]{6}$/i;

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

test('colors are #rrggbb and heights sane', () => {
  for (const s of ROSTER) {
    expect(s.theme).toMatch(HEX);
    expect(s.height).toBeGreaterThan(0.5);
    expect(s.height).toBeLessThan(3);
    for (const k of s.skins) {
      expect(k.tint).toMatch(HEX);
      k.swatch.forEach((c) => expect(c).toMatch(HEX));
    }
  }
});
