/** The realism valley is the world unless ?world=old asks for the baked one. */
export const VALLEY = typeof location === 'undefined' || new URLSearchParams(location.search).get('world') !== 'old';

/**
 * Story places were laid out over the baked world (out to ~440 m); the valley's play area ends at
 * 300 m. Places in the village stay put; the rest are drawn in towards it, keeping their bearing.
 */
export function storyPos(x: number, z: number): { x: number; z: number } {
  if (!VALLEY) return { x, z };
  const r = Math.hypot(x, z);
  if (r < 40) return { x, z };
  const k = (40 + ((r - 40) * (250 - 40)) / (440 - 40)) / r;
  return { x: x * k, z: z * k };
}
