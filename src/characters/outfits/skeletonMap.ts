import data from '../../data/outfits/skeletons.json';

const SKELETONS = data.skeletons as Record<string, { prefix: string; bones: Record<string, string> }>;

/**
 * A bone's canonical name (Mixamo's, without the prefix) from its name in any known skeleton. three.js drops the
 * ':' from node names, so "mixamorig:Hips" arrives as "mixamorigHips"; the game renames Mixamo rigs to UE names
 * (mixamo.ts), and those map back here too. Unknown names pass through.
 */
export function canonicalBone(name: string): string {
  for (const s of Object.values(SKELETONS)) {
    if (s.prefix && name.startsWith(s.prefix)) return name.slice(s.prefix.length).replace(/^:/, '');
    const c = s.bones[name];
    if (c) return c;
  }
  return name;
}

export const KNOWN_SKELETONS = Object.keys(SKELETONS);

/** Region names with the coarse groups ("arms", "legs") opened up into their parts. */
export function expandRegions(regions: Iterable<string>): Set<string> {
  const groups = data.regionGroups as Record<string, string[]>;
  const out = new Set<string>();
  for (const r of regions) for (const x of groups[r] ?? [r]) out.add(x);
  return out;
}
