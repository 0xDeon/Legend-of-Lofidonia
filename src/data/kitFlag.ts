/** ?kits=1: Rhea and Odo are dressed from their outfit kits instead of their built models (until approved). */
const KITS: Record<string, { model: string; outfit: string }> = {
  rhea: {
    model: "chars/ubc_female_base",
    outfit: "/models/outfits/ubc/rhea/outfit.json",
  },
  odo: {
    model: "chars/ubc_male_base",
    outfit: "/models/outfits/ubc/odo/outfit.json",
  },
};

export function kitsOn(
  search = typeof location === "undefined" ? "" : location.search,
): boolean {
  return new URLSearchParams(search).get("kits") === "1";
}

export function withKit<T extends { model?: string }>(
  id: string,
  s: T,
  on = kitsOn(),
): T & { outfit?: string } {
  const k = KITS[id];
  return on && k ? { ...s, ...k } : s;
}
