/** Messages between the game and the online server (JSON over one WebSocket at /net). */

export type Mode = 'story' | 'expedition';

/** Where a player is and what their body is doing, sent ~15 times a second while in a session. */
export type PlayerState = {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  /** ground | crouch | slide | roll | swim | climb */
  mode: string;
  grounded: boolean;
  hp: number;
  /** 1 while on horseback */
  ride?: number;
};

/** One enemy as the session host sends it: id, x, z, yaw, hp, state, speed, kind (story enemies are spawned on the fly). */
export type FoeSnap = [number, number, number, number, number, 'idle' | 'chase' | 'windup' | 'recover', number, string, (0 | 1)?];

/** Everything a game client can send to another player in its session. */
export type Relay =
  | { k: 'state'; s: PlayerState }
  /** host: every enemy, ~10 times a second */
  | { k: 'foes'; list: FoeSnap[] }
  /** a player's blow on an enemy, for the host to apply */
  | { k: 'hit'; id: number; dmg: number; knock: number; fx: number; fz: number }
  /** host: an enemy's blow landed on `user` */
  | { k: 'hurt'; user: string; dmg: number; fx: number; fz: number; heavy?: boolean }
  /** a one-shot animation (attack, roll, hit, emote) so others see it too */
  | { k: 'act'; name: string; rate?: number }
  | { k: 'weapon'; weapon: string }
  /** host: how far the party is through the story */
  | { k: 'story'; step: number }
  /** host: every animal (pool index, x, z, yaw, mode, act, speed, hp), ~10 times a second */
  | { k: 'wild'; list: [number, number, number, number, number, number, number, number][] }
  /** a player's blow on animal `i`, and a player taking its carcass, for the host to apply */
  | { k: 'whit'; i: number; dmg: number; fx: number; fz: number }
  | { k: 'wgather'; i: number };

export type Member = { user: string; hero: string; online: boolean };
export type Friend = { user: string; online: boolean; inParty: boolean };

export type ClientMsg =
  | { t: 'register'; user: string; pass: string }
  | { t: 'login'; user: string; pass: string }
  | { t: 'resume'; token: string }
  | { t: 'logout' }
  | { t: 'friend.add'; user: string }
  | { t: 'friend.accept'; user: string }
  | { t: 'friend.remove'; user: string }
  | { t: 'party.invite'; user: string }
  | { t: 'party.accept'; from: string }
  | { t: 'party.decline'; from: string }
  | { t: 'party.leave' }
  | { t: 'party.hero'; hero: string }
  | { t: 'party.start'; mode: Mode }
  | { t: 'session.end' }
  | { t: 'relay'; data: Relay }
  /** expedition: the host reports kills, anyone reports game they gathered */
  | { t: 'score'; why: 'kill' | 'game'; kind: string }
  /** prove a Sui wallet is yours: `signature` is the wallet's personal-message signature of `message` */
  | { t: 'wallet.link'; address: string; message: string; signature: string }
  /** turn earned shards into a voucher the linked wallet redeems on chain */
  | { t: 'claim.shards' }
  | { t: 'claim.relic'; relic: number }
  /** story: an item was taken (relics can then be claimed) */
  | { t: 'story.collect'; item: string }
  | { t: 'season' }
  | { t: 'gather'; kind: string }
  | { t: 'materials' }
  | { t: 'craft'; recipe: number }
  /** ask the game to pay gas: `kind` is base64 TransactionKind bytes built for the linked wallet */
  | { t: 'sponsor'; kind: string };

/** What a linked wallet's Lofi gear unlocks. */
export type Perk = { flurryTint: boolean; yetiCompanion: boolean; dailyCapBonus: number };

export type ServerMsg =
  | { t: 'auth.ok'; user: string; token: string }
  | { t: 'auth.err'; msg: string }
  | { t: 'err'; msg: string }
  | { t: 'social'; friends: Friend[]; requests: string[]; invites: string[] }
  | { t: 'party'; leader: string; members: Member[]; inSession: boolean }
  | { t: 'session.start'; mode: Mode; host: string; seed: number; members: Member[] }
  | { t: 'session.end' }
  | { t: 'peer.left'; user: string }
  | { t: 'relay'; from: string; data: Relay }
  /** your expedition points: the running total and what was just added */
  | { t: 'points'; total: number; gained: number; why: string }
  | { t: 'materials'; have: Record<string, number> }
  | { t: 'season'; season: number; startedAt: number; top: { user: string; points: number }[]; me: { rank: number; points: number } | null }
  | { t: 'wallet'; address: string; perk: Perk }
  /** a signed claim: redeem with shard::claim (kind 0) or relic::claim (kind 1) */
  | { t: 'voucher'; kind: number; amount: number; nonce: number; expiresMs: number; signature: string; issuer: string }
  /** the full transaction with the game as gas owner: the wallet signs `bytes` too, then executes with both signatures */
  | { t: 'sponsored'; bytes: string; signature: string };

export const MAX_PARTY = 4;
/** Expedition points for each kind of kill or catch. Everyone in the party gets them. */
export const POINTS: Record<string, number> = { ghoul: 10, brute: 30, vexra: 150, malvoryn: 400, rabbit: 4, squirrel: 3, rat: 2, deer: 12 };
export const NAME_RULE = /^[A-Za-z0-9_]{3,16}$/;
