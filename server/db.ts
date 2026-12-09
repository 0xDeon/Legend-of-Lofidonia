import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { createRequire } from 'node:module';
import type { DatabaseSync as Sqlite } from 'node:sqlite';

// loaded through require: the dev bundler (Vite/Vitest) does not know node:sqlite as a built-in yet
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as { DatabaseSync: typeof Sqlite };

/** Accounts and friendships. Names are unique ignoring case; the first spelling is kept for display. */
export function openDb(file: string) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      key TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL,
      token TEXT, points INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS friends (
      a TEXT NOT NULL, b TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (a, b)
    );
    CREATE TABLE IF NOT EXISTS ledger (
      user TEXT NOT NULL, delta INTEGER NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ledger_user_at ON ledger (user, at);
    CREATE TABLE IF NOT EXISTS wallets (
      user TEXT PRIMARY KEY, address TEXT NOT NULL, cap_bonus INTEGER NOT NULL DEFAULT 0, linked_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vouchers (
      user TEXT NOT NULL, address TEXT NOT NULL, kind INTEGER NOT NULL, amount INTEGER NOT NULL,
      nonce INTEGER NOT NULL, issued_at INTEGER NOT NULL, expires INTEGER NOT NULL, signature TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS relics (user TEXT NOT NULL, kind INTEGER NOT NULL, PRIMARY KEY (user, kind));
    CREATE TABLE IF NOT EXISTS materials (user TEXT NOT NULL, material TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user, material));
    CREATE TABLE IF NOT EXISTS gathered (user TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS seasons (id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, ended_at INTEGER, payout TEXT);
    INSERT OR IGNORE INTO seasons (id, started_at) VALUES (1, 0);
  `);
  const key = (name: string) => name.toLowerCase();
  const hashOf = (pass: string, salt: string) => scryptSync(pass, salt, 32).toString('hex');
  type Row = { key: string; name: string; salt: string; hash: string; token: string | null; points: number };
  const getUser = db.prepare('SELECT * FROM users WHERE key = ?');

  return {
    /** Display name of an account, or null if there is none. */
    name(user: string): string | null {
      return (getUser.get(key(user)) as Row | undefined)?.name ?? null;
    },
    register(user: string, pass: string): string | null {
      if (getUser.get(key(user))) return null;
      const salt = randomBytes(16).toString('hex');
      const token = randomBytes(24).toString('hex');
      db.prepare('INSERT INTO users (key, name, salt, hash, token) VALUES (?, ?, ?, ?, ?)').run(key(user), user, salt, hashOf(pass, salt), token);
      return token;
    },
    /** A fresh session token when the password matches. */
    login(user: string, pass: string): { name: string; token: string } | null {
      const row = getUser.get(key(user)) as Row | undefined;
      if (!row) return null;
      const want = Buffer.from(row.hash, 'hex');
      const got = Buffer.from(hashOf(pass, row.salt), 'hex');
      if (!timingSafeEqual(want, got)) return null;
      const token = randomBytes(24).toString('hex');
      db.prepare('UPDATE users SET token = ? WHERE key = ?').run(token, row.key);
      return { name: row.name, token };
    },
    resume(token: string): string | null {
      const row = db.prepare('SELECT name FROM users WHERE token = ?').get(token) as { name: string } | undefined;
      return row?.name ?? null;
    },
    logout(user: string) {
      db.prepare('UPDATE users SET token = NULL WHERE key = ?').run(key(user));
    },
    /** Ask to be friends; if the other side already asked, it becomes a friendship. */
    request(from: string, to: string): 'sent' | 'friends' {
      const back = db.prepare('SELECT accepted FROM friends WHERE a = ? AND b = ?').get(key(to), key(from));
      if (back) {
        this.accept(from, to);
        return 'friends';
      }
      db.prepare('INSERT OR IGNORE INTO friends (a, b) VALUES (?, ?)').run(key(from), key(to));
      return 'sent';
    },
    /** `user` accepts the request that `other` sent. */
    accept(user: string, other: string) {
      db.prepare('DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)').run(key(user), key(other), key(other), key(user));
      db.prepare('INSERT INTO friends (a, b, accepted) VALUES (?, ?, 1)').run(key(other), key(user));
    },
    remove(user: string, other: string) {
      db.prepare('DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)').run(key(user), key(other), key(other), key(user));
    },
    friends(user: string): string[] {
      const rows = db
        .prepare('SELECT u.name FROM friends f JOIN users u ON u.key = (CASE WHEN f.a = ? THEN f.b ELSE f.a END) WHERE f.accepted = 1 AND (f.a = ? OR f.b = ?)')
        .all(key(user), key(user), key(user)) as { name: string }[];
      return rows.map((r) => r.name);
    },
    /** People who asked `user` to be friends and are still waiting. */
    requests(user: string): string[] {
      const rows = db.prepare('SELECT u.name FROM friends f JOIN users u ON u.key = f.a WHERE f.b = ? AND f.accepted = 0').all(key(user)) as { name: string }[];
      return rows.map((r) => r.name);
    },
    areFriends(a: string, b: string): boolean {
      return Boolean(
        db.prepare('SELECT 1 FROM friends WHERE accepted = 1 AND ((a = ? AND b = ?) OR (a = ? AND b = ?))').get(key(a), key(b), key(b), key(a)),
      );
    },
    points(user: string): number {
      return (getUser.get(key(user)) as Row | undefined)?.points ?? 0;
    },
    /** Add expedition points and record why in the ledger; returns the new total. */
    credit(user: string, n: number, why: string, at: number): number {
      db.prepare('UPDATE users SET points = points + ? WHERE key = ?').run(n, key(user));
      db.prepare('INSERT INTO ledger (user, delta, why, at) VALUES (?, ?, ?, ?)').run(key(user), n, why, at);
      return this.points(user);
    },
    /** Points earned (credits only) at or after `at`. */
    earnedSince(user: string, at: number): number {
      const row = db.prepare('SELECT COALESCE(SUM(delta), 0) AS n FROM ledger WHERE user = ? AND at >= ? AND delta > 0').get(key(user), at) as { n: number };
      return row.n;
    },
    /** Take points away (claimed on chain); returns the new total. */
    debit(user: string, n: number, why: string, at: number): number {
      db.prepare('UPDATE users SET points = points - ? WHERE key = ?').run(n, key(user));
      db.prepare('INSERT INTO ledger (user, delta, why, at) VALUES (?, ?, ?, ?)').run(key(user), -n, why, at);
      return this.points(user);
    },
    linkWallet(user: string, address: string, capBonus: number, at: number) {
      db.prepare('INSERT OR REPLACE INTO wallets (user, address, cap_bonus, linked_at) VALUES (?, ?, ?, ?)').run(key(user), address, capBonus, at);
    },
    wallet(user: string): { address: string; capBonus: number } | null {
      const row = db.prepare('SELECT address, cap_bonus FROM wallets WHERE user = ?').get(key(user)) as { address: string; cap_bonus: number } | undefined;
      return row ? { address: row.address, capBonus: row.cap_bonus } : null;
    },
    addVoucher(user: string, v: Voucher) {
      db.prepare('INSERT INTO vouchers (user, address, kind, amount, nonce, issued_at, expires, signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
        key(user), v.address, v.kind, v.amount, v.nonce, v.issuedAt, v.expiresMs, v.signature,
      );
    },
    /** The newest voucher of `kind` (and `amount`, if given) issued at or after `since`. */
    lastVoucher(user: string, kind: number, since: number, amount?: number): Voucher | null {
      const row = db
        .prepare(`SELECT * FROM vouchers WHERE user = ? AND kind = ? AND issued_at >= ?${amount === undefined ? '' : ' AND amount = ?'} ORDER BY nonce DESC LIMIT 1`)
        .get(...([key(user), kind, since, ...(amount === undefined ? [] : [amount])] as [string, number, number])) as
        | { address: string; kind: number; amount: number; nonce: number; issued_at: number; expires: number; signature: string }
        | undefined;
      return row ? { address: row.address, kind: row.kind, amount: row.amount, nonce: row.nonce, issuedAt: row.issued_at, expiresMs: row.expires, signature: row.signature } : null;
    },
    lastNonce(user: string): number {
      return (db.prepare('SELECT COALESCE(MAX(nonce), 0) AS n FROM vouchers WHERE user = ?').get(key(user)) as { n: number }).n;
    },
    earnRelic(user: string, kind: number) {
      db.prepare('INSERT OR IGNORE INTO relics (user, kind) VALUES (?, ?)').run(key(user), kind);
    },
    hasRelic(user: string, kind: number): boolean {
      return Boolean(db.prepare('SELECT 1 FROM relics WHERE user = ? AND kind = ?').get(key(user), kind));
    },
    /** Record a gathered animal and add what it yields. */
    gather(user: string, kind: string, yields: Record<string, number>, at: number) {
      db.prepare('INSERT INTO gathered (user, kind, at) VALUES (?, ?, ?)').run(key(user), kind, at);
      for (const [m, n] of Object.entries(yields))
        db.prepare('INSERT INTO materials (user, material, n) VALUES (?, ?, ?) ON CONFLICT (user, material) DO UPDATE SET n = n + excluded.n').run(key(user), m, n);
    },
    /** Animals gathered at or after `at`, and the time of the latest. */
    gatheredSince(user: string, at: number): { count: number; last: number } {
      const row = db.prepare('SELECT COUNT(*) AS count, COALESCE(MAX(at), 0) AS last FROM gathered WHERE user = ? AND at >= ?').get(key(user), at) as { count: number; last: number };
      return { count: row.count, last: row.last };
    },
    materials(user: string): Record<string, number> {
      const rows = db.prepare('SELECT material, n FROM materials WHERE user = ? AND n > 0').all(key(user)) as { material: string; n: number }[];
      return Object.fromEntries(rows.map((r) => [r.material, r.n]));
    },
    /** Take `cost` if the player has all of it; false (and nothing taken) otherwise. */
    spendMaterials(user: string, cost: Record<string, number>): boolean {
      const have = this.materials(user);
      if (Object.entries(cost).some(([m, n]) => (have[m] ?? 0) < n)) return false;
      for (const [m, n] of Object.entries(cost)) db.prepare('UPDATE materials SET n = n - ? WHERE user = ? AND material = ?').run(n, key(user), m);
      return true;
    },
    /** The season in progress: points earned since `startedAt` count for it. */
    season(): { id: number; startedAt: number } {
      const row = db.prepare('SELECT id, started_at FROM seasons WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1').get() as { id: number; started_at: number };
      return { id: row.id, startedAt: row.started_at };
    },
    /** The season's best `limit` players by points earned, with their linked wallets. */
    leaderboard(limit = 10): { user: string; points: number; address: string | null }[] {
      const { startedAt } = this.season();
      return db
        .prepare(
          `SELECT u.name AS user, SUM(l.delta) AS points, w.address AS address FROM ledger l JOIN users u ON u.key = l.user
           LEFT JOIN wallets w ON w.user = l.user WHERE l.delta > 0 AND l.at >= ? GROUP BY l.user ORDER BY points DESC, MIN(l.at) LIMIT ?`,
        )
        .all(startedAt, limit) as { user: string; points: number; address: string | null }[];
    },
    /** Close the season with the payout transaction and open the next one. */
    endSeason(at: number, payout: string) {
      const { id } = this.season();
      db.prepare('UPDATE seasons SET ended_at = ?, payout = ? WHERE id = ?').run(at, payout, id);
      db.prepare('INSERT INTO seasons (id, started_at) VALUES (?, ?)').run(id + 1, at);
    },
    close() {
      db.close();
    },
  };
}

export type Voucher = { address: string; kind: number; amount: number; nonce: number; issuedAt: number; expiresMs: number; signature: string };
export type Db = ReturnType<typeof openDb>;
