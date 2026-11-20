import { COMPANIONS, EMOTES, HEROES, MAX_COMPANIONS } from './roster';

const HEX = /^#[0-9a-f]{6}$/i;
const ALL = [...HEROES, ...COMPANIONS];

const FAMILIES = ['frost', 'ember', 'grove', 'storm', 'shard'];

test('fifteen yeti heroes: five families of three, in order', () => {
  expect(HEROES).toHaveLength(15);
  expect(HEROES.map((h) => h.id)).toEqual(FAMILIES.flatMap((f) => [1, 2, 3].map((n) => `${f}-${n}`)));
  for (const h of HEROES) expect(h.family).toBe(h.id.split('-')[0]);
});

test('every hero has its own name and ability', () => {
  expect(new Set(HEROES.map((h) => h.name)).size).toBe(15);
  expect(new Set(HEROES.map((h) => h.ability.name)).size).toBe(15);
});

test('every hero has a signature emote from the emote set', () => {
  expect(EMOTES).toHaveLength(10);
  for (const h of HEROES) expect(EMOTES).toContain(h.emote);
  expect(new Set(HEROES.map((h) => h.emote)).size).toBe(10);
});

test('heroes in a family share its theme colour', () => {
  for (const f of FAMILIES) expect(new Set(HEROES.filter((h) => h.family === f).map((h) => h.theme)).size).toBe(1);
});

test('companions are the other species', () => {
  expect(COMPANIONS.map((c) => c.id)).toEqual(['mossling', 'embertail', 'glimmerhorn', 'cogling']);
  expect(MAX_COMPANIONS).toBe(2);
});

test('ids unique across heroes and companions', () => {
  expect(new Set(ALL.map((s) => s.id)).size).toBe(ALL.length);
});

test('every character has >=1 skin with unique ids', () => {
  for (const s of ALL) {
    expect(s.skins.length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.skins.map((k) => k.id)).size).toBe(s.skins.length);
  }
});

test('stats within 1..10', () => {
  for (const s of ALL) for (const v of Object.values(s.stats)) {
    expect(v).toBeGreaterThanOrEqual(1);
    expect(v).toBeLessThanOrEqual(10);
  }
});

test('colors are #rrggbb and heights sane', () => {
  for (const s of ALL) {
    expect(s.theme).toMatch(HEX);
    expect(s.height).toBeGreaterThan(0.5);
    expect(s.height).toBeLessThan(3);
    for (const k of s.skins) {
      expect(k.tint).toMatch(HEX);
      k.swatch.forEach((c) => expect(c).toMatch(HEX));
    }
  }
});

test('companions are shorter than every hero', () => {
  const shortestHero = Math.min(...HEROES.map((h) => h.height));
  for (const c of COMPANIONS) expect(c.height).toBeLessThan(shortestHero);
});
