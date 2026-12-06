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
/** Gathering faster than this is refused: a carcass takes a moment to pick up. */
export const GATHER_GAP_MS = 2_000;
/** Most animals one account can gather in a UTC day. */
export const DAILY_GATHER = 120;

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

/** Share of the vault paid out at a season's end; the rest seeds the next season. */
export const SEASON_PAYOUT_BPS = 5_000n;
/** How the payout is split between the top linked players, best first. */
export const SEASON_SPLIT_BPS = [5_000n, 3_000n, 2_000n];

/** Who gets what from a pot of `pot`: the best players with a linked wallet, in rank order. */
export function seasonPayouts(pot: bigint, board: { user: string; address: string | null }[]): { user: string; address: string; amount: bigint }[] {
  const paid = (pot * SEASON_PAYOUT_BPS) / 10_000n;
  return board
    .filter((r): r is { user: string; address: string } => r.address !== null)
    .slice(0, SEASON_SPLIT_BPS.length)
    .map((r, i) => ({ user: r.user, address: r.address, amount: (paid * SEASON_SPLIT_BPS[i]) / 10_000n }))
    .filter((p) => p.amount > 0n);
}
