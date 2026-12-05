/** Shards (expedition points) any one account can earn per UTC day. */
export const DAILY_SHARD_CAP = 1500;

/** Foes alive at once in an expedition world: 7 camps, two of brute + ghoul, five of three ghouls (src/game/enemies.ts). */
export const EXPEDITION_FOES: Record<string, number> = { ghoul: 17, brute: 2 };
/** A camp foe comes back this long after it dies (RESPAWN in src/game/enemies.ts). */
export const FOE_RESPAWN_MS = 35_000;

/** Most shards one wallet may claim on chain per UTC day (Shards.per_player_daily). */
export const VOUCHER_MAX_SHARDS = 1500;
export const VOUCHER_TTL_MS = 86_400_000;
/** Story items that are relics on chain (Relics kinds). */
export const RELIC_ITEMS: Record<string, number> = { 'Hilt of Dawnsplitter': 1, 'Blade of Dawnsplitter': 2, 'Heart-stone of Dawnsplitter': 3 };

/** Sponsored transactions per account per hour. */
export const SPONSOR_PER_HOUR = 30;

export const dayStart = (at: number) => at - (at % 86_400_000);

/**
 * Plausibility for a host's kill reports: each foe can die at most once per respawn window,
 * so within any window a kind can be killed no more times than the world holds of it.
 */
export function createKillGate() {
  const kills = new Map<string, number[]>();
  return {
    allow(kind: string, at: number): boolean {
      const max = EXPEDITION_FOES[kind];
      if (!max) return false;
      const recent = (kills.get(kind) ?? []).filter((t) => at - t < FOE_RESPAWN_MS);
      if (recent.length >= max) return false;
      recent.push(at);
      kills.set(kind, recent);
      return true;
    },
  };
}
