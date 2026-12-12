export const SLOTS = ['head', 'hair', 'torso', 'legs', 'feet', 'hands', 'accessory'] as const;
export type Slot = (typeof SLOTS)[number];

/** One outfit piece: public/models/outfits/<kit>/pieces/<id>.json. */
export type OutfitPiece = {
  id: string;
  slot: Slot;
  /** the piece's glTF, relative to its JSON (resolved to `url` on load) */
  glb: string;
  /** skeleton the piece is bound to (src/data/outfits/skeletons.json) */
  skeleton: string;
  /** base-body regions it covers fully; the body hides them while it is worn */
  hides: string[];
  /** regions it covers in part: the body sinks them a little under it (BodyMask.setInset) */
  covers?: string[];
  /** optional colour multiplied into its materials: one for all, or by material name */
  tint?: string | Record<string, string>;
  /** a head's skin colour: the body takes it while the piece is worn */
  skin?: string;
  tris?: number;
  /** the base body it was fitted to, when it fits no other (resolved to a URL on load) */
  base?: string;
  url: string;
};

/** How a kit dresses its base body: a skin colour multiplied in, morph weights (body and pieces), eye glow. */
export type BodyLook = { tint?: string; morphs?: Record<string, number>; eyes?: string };

/** A named outfit: the clothing pieces worn together (head and hair stay as they are). */
export type NamedOutfit = { id: string; name: string; pieces: string[] };

/**
 * A set of pieces made for one base body: public/models/outfits/<kit>/outfit.json. A wardrobe kit also names its
 * outfits and pieces for the in-game wardrobe.
 */
export type OutfitKit = {
  skeleton: string;
  base: string;
  body?: BodyLook;
  pieces: OutfitPiece[];
  default: string[];
  outfits?: NamedOutfit[];
  names?: Record<string, string>;
};

/** Slots a named outfit dresses: putting one on clears these, whatever it leaves out. */
export const CLOTHING: readonly Slot[] = ['torso', 'legs', 'feet', 'hands', 'accessory'];

const kits = new Map<string, Promise<OutfitKit>>();

async function json<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json() as Promise<T>;
}

export function loadKit(url: string): Promise<OutfitKit> {
  let k = kits.get(url);
  if (!k) {
    k = (async () => {
      const base = new URL(url, location.href);
      const m = await json<Omit<OutfitKit, 'pieces'> & { pieces: string[] }>(base.href);
      const pieces = await Promise.all(
        m.pieces.map(async (p) => {
          const at = new URL(p, base);
          const piece = await json<OutfitPiece>(at.href);
          if (!SLOTS.includes(piece.slot)) throw new Error(`${at.href}: unknown slot ${piece.slot}`);
          return { ...piece, url: new URL(piece.glb, at).href, ...(piece.base ? { base: new URL(piece.base, at).href } : {}) };
        }),
      );
      return { ...m, base: new URL(m.base, base).href, pieces };
    })();
    kits.set(url, k);
    k.catch(() => kits.delete(url));
  }
  return k;
}

/** Every piece of several kits, by id (later kits win on a clash). */
export async function loadCatalog(urls: string[]): Promise<Map<string, OutfitPiece>> {
  const all = await Promise.all(urls.map(loadKit));
  return new Map(all.flatMap((k) => k.pieces.map((p) => [p.id, p] as const)));
}
