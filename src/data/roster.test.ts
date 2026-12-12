import { COMPANIONS, EMOTES, HEROES, MAX_COMPANIONS } from "./roster";

const HEX = /^#[0-9a-f]{6}$/i;
const ALL = [...HEROES, ...COMPANIONS];

const HERO_IDS = [
  "lofi",
  "yeti-warlord",
  "frosty",
  "kelvin",
  "paladin",
  "eve",
  "goblin-tinker",
  "drifter",
];

test("heroes are the rigged Sketchfab characters, grouped by family", () => {
  expect(HEROES.map((h) => h.id)).toEqual(HERO_IDS);
  for (const h of HEROES) {
    expect(h.model).toMatch(/^chars\//);
    expect([
      "yetis",
      "frostfolk",
      "knights",
      "wanderers",
      "goblins",
      "drakes",
    ]).toContain(h.family);
  }
});

test("emote set is the retargeted Mixamo library", () => {
  expect(EMOTES.length).toBeGreaterThanOrEqual(14);
  expect(new Set(EMOTES).size).toBe(EMOTES.length);
  expect(new Set(HEROES.map((h) => h.emote)).size).toBe(HEROES.length);
});

test("every hero has its own idle and a clean run", () => {
  for (const k of ["idle", "walk", "run"]) {
    const clips = HEROES.map((h) => h.clips?.[k]);
    expect(clips.every(Boolean)).toBe(true);
  }
  // runs come from the clips that keep the feet at hip width with a real knee bend (the Loco_Run
  // set crosses the feet or runs stiff-legged)
  for (const h of HEROES)
    expect(["Sprint_Loop", "Jog_Fwd_Loop", "Mutant_Run", "Run_Alt"]).toContain(
      h.clips?.run,
    );
  // outfit-kit bodies share the Mixamo set, so an idle is its own per body
  expect(new Set(HEROES.map((h) => `${h.model}:${h.clips?.idle}`)).size).toBe(
    HEROES.length,
  );
});

test("every hero has its own name, ability and an emote from the set", () => {
  expect(new Set(HEROES.map((h) => h.name)).size).toBe(HEROES.length);
  expect(new Set(HEROES.map((h) => h.ability.name)).size).toBe(HEROES.length);
  for (const h of HEROES) expect(EMOTES).toContain(h.emote);
});

test("companions are the other species", () => {
  expect(COMPANIONS.map((c) => c.id)).toEqual([
    "rhea",
    "odo",
    "mossling",
    "embertail",
    "glimmerhorn",
    "cogling",
  ]);
  expect(MAX_COMPANIONS).toBe(2);
});

test("ids unique across heroes and companions", () => {
  expect(new Set(ALL.map((s) => s.id)).size).toBe(ALL.length);
});

test("every character has >=1 skin with unique ids", () => {
  for (const s of ALL) {
    expect(s.skins.length).toBeGreaterThanOrEqual(1);
    expect(new Set(s.skins.map((k) => k.id)).size).toBe(s.skins.length);
  }
});

test("stats within 1..10", () => {
  for (const s of ALL)
    for (const v of Object.values(s.stats)) {
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(10);
    }
});

test("colors are #rrggbb and heights sane", () => {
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

test("companions are shorter than every hero", () => {
  const shortestHero = Math.min(...HEROES.map((h) => h.height));
  // the creature companions are small; the story companions (Rhea, Odo) are full-grown people
  for (const c of COMPANIONS.filter((x) => !x.model))
    expect(c.height).toBeLessThan(shortestHero);
});
