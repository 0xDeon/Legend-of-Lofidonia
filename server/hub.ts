import { randomBytes, randomInt } from 'node:crypto';
import type { Db } from './store.ts';
import { DAILY_GATHER, DAILY_SHARD_CAP, GATHER_GAP_MS, RELIC_ITEMS, SPONSOR_PER_HOUR, VOUCHER_MAX_SHARDS, VOUCHER_TTL_MS, createKillGate, dayStart } from './economy.ts';
import { perkFor, type Holding } from './holders.ts';
import { CLAIM_KIND, type Claim } from './voucher.ts';
import { RECIPES, YIELDS } from '../src/data/crafting.ts';
import { MAX_PARTY, NAME_RULE, POINTS, ROOM_CODE_LENGTH, ROOM_LETTERS, type ClientMsg, type Member, type Mode, type ServerMsg } from '../src/net/protocol.ts';

/** One open connection; `user` is set once it has signed in. */
export type Conn = { send(msg: ServerMsg): void; user?: string };

/** On-chain side of the hub: who signs claims, and how wallets and holdings are checked. */
export type Economy = {
  issuer: string;
  signer: { sign(c: Claim): Uint8Array };
  verifyLink(address: string, message: string, signature: string): Promise<boolean>;
  holdings(address: string): Promise<Holding>;
  /** Gas-sponsor a transaction kind for `sender`; throws with the reason when refused. */
  sponsor(sender: string, kind: string): Promise<{ bytes: string; signature: string }>;
};

const ADDRESS = /^0x[0-9a-fA-F]{64}$/;

type Party = { id: number; leader: string; members: string[]; session: { mode: Mode; host: string; seed: number } | null; code?: string };

/**
 * Presence, friends, party invites and in-game relay. Accounts and friendships live in the database;
 * who is online, parties and invites live only in memory.
 */
export function createHub(db: Db, now: () => number = Date.now, eco?: Economy) {
  const online = new Map<string, Conn>(); // by lower-case name
  const parties = new Map<number, Party>();
  const partyOf = new Map<string, number>(); // lower-case name -> party id
  const invites = new Map<string, Set<string>>(); // invitee (lower) -> inviter display names
  const heroes = new Map<string, string>(); // each player's chosen hero follows them from party to party
  const lastScores = new Map<string, number[]>(); // recent score times per player, to cap spam
  const sponsorTimes = new Map<string, number[]>(); // recent sponsored transactions per player
  const killGates = new Map<string, ReturnType<typeof createKillGate>>(); // per host, kept across sessions so restarting does not refill the camps
  let nextParty = 1;
  const k = (n: string) => n.toLowerCase();

  const to = (user: string, msg: ServerMsg) => online.get(k(user))?.send(msg);
  const partyFor = (user: string) => {
    const id = partyOf.get(k(user));
    return id === undefined ? undefined : parties.get(id);
  };
  const members = (p: Party): Member[] =>
    p.members.map((u) => ({ user: u, hero: heroes.get(k(u)) ?? 'lofi', online: online.has(k(u)) }));

  function pushSocial(user: string) {
    if (!online.has(k(user))) return;
    to(user, {
      t: 'social',
      friends: db.friends(user).map((f) => ({ user: f, online: online.has(k(f)), inParty: (partyFor(f)?.members.length ?? 0) > 1 })),
      requests: db.requests(user),
      invites: [...(invites.get(k(user)) ?? [])],
    });
  }
  /** Friends see each other come online, go offline, and join parties. */
  function pushFriendsOf(user: string) {
    for (const f of db.friends(user)) pushSocial(f);
  }
  function pushParty(p: Party) {
    const msg: ServerMsg = { t: 'party', leader: p.leader, members: members(p), inSession: p.session !== null, code: p.code };
    for (const u of p.members) to(u, msg);
  }

  function partyOfOne(user: string): Party {
    const existing = partyFor(user);
    if (existing) return existing;
    const p: Party = { id: nextParty++, leader: user, members: [user], session: null };
    parties.set(p.id, p);
    partyOf.set(k(user), p.id);
    return p;
  }

  const byCode = (code: string) => [...parties.values()].find((p) => p.code === code);
  function newCode(): string {
    const code = Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_LETTERS[randomInt(ROOM_LETTERS.length)]).join('');
    return byCode(code) ? newCode() : code;
  }
  function join(user: string, target: Party) {
    leave(user);
    target.members.push(user);
    partyOf.set(k(user), target.id);
    pushParty(target);
    pushSocial(user);
    for (const u of target.members) pushFriendsOf(u);
  }

  function leave(user: string) {
    const p = partyFor(user);
    if (!p) return;
    p.members = p.members.filter((u) => k(u) !== k(user));
    partyOf.delete(k(user));
    if (!p.members.length) {
      parties.delete(p.id);
      return;
    }
    if (k(p.leader) === k(user)) p.leader = p.members[0];
    if (p.session) {
      for (const u of p.members) to(u, { t: 'peer.left', user });
      if (k(p.session.host) === k(user)) {
        if (p.session.mode === 'pvp') {
          p.session = null;
          for (const u of p.members) to(u, { t: 'session.end' });
        } else p.session.host = p.leader;
      }
    }
    pushParty(p);
    for (const u of p.members) pushFriendsOf(u);
  }

  function signIn(conn: Conn, user: string, token: string) {
    // one connection per account: a newer sign-in replaces the older one
    const prev = online.get(k(user));
    if (prev && prev !== conn) {
      prev.user = undefined;
      prev.send({ t: 'auth.err', msg: 'Signed in somewhere else.' });
    }
    conn.user = user;
    online.set(k(user), conn);
    conn.send({ t: 'auth.ok', user, token });
    conn.send({ t: 'points', total: db.points(user), gained: 0, why: '' });
    pushSocial(user);
    pushFriendsOf(user);
    const p = partyOfOne(user);
    pushParty(p);
  }

  /** Sign a claim for `me`'s wallet, record it, and send it. */
  function issue(conn: Conn, me: string, address: string, kind: number, amount: number) {
    const at = now();
    const claim = { issuer: eco!.issuer, player: address, kind, amount, nonce: Math.max(db.lastNonce(me) + 1, at), expiresMs: at + VOUCHER_TTL_MS };
    const signature = Buffer.from(eco!.signer.sign(claim)).toString('hex');
    db.addVoucher(me, { address, kind, amount, nonce: claim.nonce, issuedAt: at, expiresMs: claim.expiresMs, signature });
    conn.send({ t: 'voucher', kind, amount, nonce: claim.nonce, expiresMs: claim.expiresMs, signature, issuer: eco!.issuer });
  }

  function resend(conn: Conn, v: { kind: number; amount: number; nonce: number; expiresMs: number; signature: string }) {
    conn.send({ t: 'voucher', kind: v.kind, amount: v.amount, nonce: v.nonce, expiresMs: v.expiresMs, signature: v.signature, issuer: eco!.issuer });
  }

  async function linkWallet(conn: Conn, me: string, m: Extract<ClientMsg, { t: 'wallet.link' }>) {
    const address = String(m.address).toLowerCase();
    if (!ADDRESS.test(address)) return conn.send({ t: 'err', msg: 'That is not a Sui address.' });
    const message = String(m.message);
    if (!message.toLowerCase().includes(address) || !message.includes(me)) return conn.send({ t: 'err', msg: 'The signed message must name your wallet and your account.' });
    if (!(await eco!.verifyLink(address, message, String(m.signature)))) return conn.send({ t: 'err', msg: 'That signature is not from this wallet.' });
    const perk = perkFor(await eco!.holdings(address).catch(() => ({ yetis: 0, bestTier: null, lofi: 0n })));
    db.linkWallet(me, address, perk.dailyCapBonus, now());
    conn.send({ t: 'wallet', address, perk });
  }

  function claimShards(conn: Conn, me: string, address: string) {
    const at = now();
    const today = db.lastVoucher(me, CLAIM_KIND.shards, dayStart(at));
    if (today) return today.expiresMs > at ? resend(conn, today) : conn.send({ t: 'err', msg: 'Shards can be claimed once a day.' });
    const amount = Math.min(db.points(me), VOUCHER_MAX_SHARDS);
    if (amount <= 0) return conn.send({ t: 'err', msg: 'No shards to claim yet.' });
    const total = db.debit(me, amount, 'claim', at);
    conn.send({ t: 'points', total, gained: 0, why: 'claim' });
    issue(conn, me, address, CLAIM_KIND.shards, amount);
  }

  function claimRelic(conn: Conn, me: string, address: string, relic: number) {
    if (!db.hasRelic(me, relic)) return conn.send({ t: 'err', msg: 'That relic has not been found yet.' });
    const at = now();
    const pending = db.lastVoucher(me, CLAIM_KIND.relic, 0, relic);
    if (pending && pending.expiresMs > at) return resend(conn, pending);
    issue(conn, me, address, CLAIM_KIND.relic, relic);
  }

  function gather(conn: Conn, me: string, kind: string) {
    const yields = YIELDS[kind];
    if (!yields) return;
    const at = now();
    const today = db.gatheredSince(me, dayStart(at));
    if (today.count >= DAILY_GATHER || at - today.last < GATHER_GAP_MS) return;
    db.gather(me, kind, yields as Record<string, number>, at);
    conn.send({ t: 'materials', have: db.materials(me) });
  }

  function craft(conn: Conn, me: string, address: string, id: number) {
    const recipe = RECIPES.find((r) => r.id === id);
    if (!recipe) return conn.send({ t: 'err', msg: 'There is no such recipe.' });
    if (!db.spendMaterials(me, recipe.cost as Record<string, number>)) return conn.send({ t: 'err', msg: `Not enough materials for the ${recipe.name}.` });
    conn.send({ t: 'materials', have: db.materials(me) });
    issue(conn, me, address, CLAIM_KIND.craft, id);
  }

  async function sponsor(conn: Conn, me: string, address: string, kind: string) {
    const at = now();
    const recent = (sponsorTimes.get(k(me)) ?? []).filter((t) => at - t < 3_600_000);
    if (recent.length >= SPONSOR_PER_HOUR) return conn.send({ t: 'err', msg: 'Too many transactions this hour; try again later.' });
    try {
      const r = await eco!.sponsor(address, kind);
      recent.push(at);
      sponsorTimes.set(k(me), recent);
      conn.send({ t: 'sponsored', bytes: r.bytes, signature: r.signature });
    } catch (e) {
      conn.send({ t: 'err', msg: e instanceof Error ? e.message : 'Could not sponsor that transaction.' });
    }
  }

  function handle(conn: Conn, m: ClientMsg): void | Promise<void> {
    if (m.t === 'register') {
      if (typeof m.user !== 'string' || !NAME_RULE.test(m.user)) return conn.send({ t: 'auth.err', msg: 'Usernames are 3 to 16 letters, numbers or _.' });
      if (typeof m.pass !== 'string' || m.pass.length < 6) return conn.send({ t: 'auth.err', msg: 'Passwords need at least 6 characters.' });
      const token = db.register(m.user, m.pass);
      if (!token) return conn.send({ t: 'auth.err', msg: 'That username is taken.' });
      return signIn(conn, m.user, token);
    }
    if (m.t === 'guest') {
      if (typeof m.user !== 'string' || !NAME_RULE.test(m.user)) return conn.send({ t: 'auth.err', msg: 'Names are 3 to 16 letters, numbers or _.' });
      const token = db.register(m.user, randomBytes(24).toString('hex'));
      if (!token) return conn.send({ t: 'auth.err', msg: 'That name is taken.' });
      return signIn(conn, m.user, token);
    }
    if (m.t === 'login') {
      const r = typeof m.pass === 'string' ? db.login(String(m.user), m.pass) : null;
      if (!r) return conn.send({ t: 'auth.err', msg: 'Wrong username or password.' });
      return signIn(conn, r.name, r.token);
    }
    if (m.t === 'resume') {
      const name = db.resume(String(m.token));
      if (!name) return conn.send({ t: 'auth.err', msg: 'Please sign in again.' });
      return signIn(conn, name, m.token);
    }

    const me = conn.user;
    if (!me) return conn.send({ t: 'err', msg: 'Sign in first.' });

    switch (m.t) {
      case 'logout':
        db.logout(me);
        close(conn);
        return;
      case 'friend.add': {
        const other = db.name(String(m.user));
        if (!other) return conn.send({ t: 'err', msg: `No player called ${m.user}.` });
        if (k(other) === k(me)) return conn.send({ t: 'err', msg: 'That is you.' });
        if (db.areFriends(me, other)) return conn.send({ t: 'err', msg: `${other} is already your friend.` });
        db.request(me, other);
        pushSocial(me);
        pushSocial(other);
        return;
      }
      case 'friend.accept': {
        if (!db.requests(me).some((r) => k(r) === k(m.user))) return;
        db.accept(me, m.user);
        pushSocial(me);
        pushSocial(m.user);
        return;
      }
      case 'friend.remove':
        db.remove(me, m.user);
        pushSocial(me);
        pushSocial(m.user);
        return;
      case 'party.invite': {
        const other = db.name(String(m.user));
        if (!other || !db.areFriends(me, other)) return conn.send({ t: 'err', msg: 'You can only invite friends.' });
        if (!online.has(k(other))) return conn.send({ t: 'err', msg: `${other} is offline.` });
        const p = partyOfOne(me);
        if (p.members.length >= MAX_PARTY) return conn.send({ t: 'err', msg: `Parties hold ${MAX_PARTY} players.` });
        if (p.members.some((u) => k(u) === k(other))) return;
        let set = invites.get(k(other));
        if (!set) invites.set(k(other), (set = new Set()));
        set.add(me);
        pushSocial(other);
        return;
      }
      case 'party.decline':
        invites.get(k(me))?.delete(m.from);
        pushSocial(me);
        return;
      case 'party.accept': {
        const set = invites.get(k(me));
        const from = [...(set ?? [])].find((u) => k(u) === k(m.from));
        if (!from) return conn.send({ t: 'err', msg: 'That invite has expired.' });
        set!.delete(from);
        if (!online.has(k(from))) {
          pushSocial(me);
          return conn.send({ t: 'err', msg: `${from} went offline.` });
        }
        const target = partyOfOne(from);
        if (target.session) return conn.send({ t: 'err', msg: `${from}'s party is already playing.` });
        if (target.members.length >= MAX_PARTY) return conn.send({ t: 'err', msg: 'That party is full.' });
        join(me, target);
        return;
      }
      case 'room.create': {
        if (k(partyOfOne(me).leader) !== k(me)) leave(me);
        const p = partyOfOne(me);
        p.code ??= newCode();
        pushParty(p);
        return;
      }
      case 'room.join': {
        const code = String(m.code).trim().toUpperCase();
        const target = byCode(code);
        if (!target) return conn.send({ t: 'err', msg: 'No room has that code. Check it with whoever sent it.' });
        const s = target.session;
        if (target.members.some((u) => k(u) === k(me))) {
          pushParty(target);
          if (s?.mode === 'pvp') conn.send({ t: 'session.start', mode: s.mode, host: s.host, seed: s.seed, members: members(target) });
          return;
        }
        if (s && s.mode !== 'pvp') return conn.send({ t: 'err', msg: 'That room is already playing. Join when they are back in the menu.' });
        if (target.members.length >= MAX_PARTY) return conn.send({ t: 'err', msg: 'That room is full.' });
        join(me, target);
        if (!s) return;
        const all = members(target);
        const member = all.find((x) => k(x.user) === k(me))!;
        for (const u of target.members) if (k(u) !== k(me)) to(u, { t: 'peer.joined', member });
        conn.send({ t: 'session.start', mode: s.mode, host: s.host, seed: s.seed, members: all });
        return;
      }
      case 'party.leave':
        leave(me);
        pushParty(partyOfOne(me));
        return;
      case 'party.hero': {
        heroes.set(k(me), String(m.hero).slice(0, 40));
        pushParty(partyOfOne(me));
        return;
      }
      case 'party.start': {
        const p = partyOfOne(me);
        if (k(p.leader) !== k(me)) return conn.send({ t: 'err', msg: 'Only the party leader can start.' });
        const mode: Mode = m.mode === 'expedition' || m.mode === 'pvp' ? m.mode : 'story';
        const seed = randomInt(1, 2 ** 31);
        p.session = { mode, host: me, seed };
        const msg: ServerMsg = { t: 'session.start', mode, host: me, seed, members: members(p) };
        for (const u of p.members) to(u, msg);
        pushParty(p);
        return;
      }
      case 'session.end': {
        const p = partyFor(me);
        if (!p?.session) return;
        if (k(p.leader) === k(me)) {
          p.session = null;
          for (const u of p.members) to(u, { t: 'session.end' });
          pushParty(p);
        } else {
          // a member heading back to the menu leaves the session (and the party) without ending it for the rest
          leave(me);
          pushParty(partyOfOne(me));
        }
        return;
      }
      case 'score': {
        // expedition only; the host reports kills (its game runs the enemies), anyone reports game they took
        const p = partyFor(me);
        const n = POINTS[String(m.kind)];
        if (!p?.session || p.session.mode !== 'expedition' || !n) return;
        if (m.why === 'kill' && k(p.session.host) !== k(me)) return;
        const at = now();
        const recent = (lastScores.get(k(me)) ?? []).filter((x) => at - x < 1000);
        if (recent.length >= 6) return;
        recent.push(at);
        lastScores.set(k(me), recent);
        if (m.why === 'kill') {
          let gate = killGates.get(k(me));
          if (!gate) killGates.set(k(me), (gate = createKillGate()));
          if (!gate.allow(String(m.kind), at)) return;
        }
        for (const u of p.members) {
          const cap = DAILY_SHARD_CAP + (db.wallet(u)?.capBonus ?? 0);
          const gained = Math.min(n, cap - db.earnedSince(u, dayStart(at)));
          if (gained > 0) to(u, { t: 'points', total: db.credit(u, gained, String(m.kind), at), gained, why: String(m.kind) });
        }
        return;
      }
      case 'season': {
        const { id, startedAt } = db.season();
        const all = db.leaderboard(1000);
        const i = all.findIndex((r) => r.user.toLowerCase() === me.toLowerCase());
        return conn.send({
          t: 'season',
          season: id,
          startedAt,
          top: all.slice(0, 10).map(({ user, points }) => ({ user, points })),
          me: i < 0 ? null : { rank: i + 1, points: all[i].points },
        });
      }
      case 'story.collect': {
        const relic = RELIC_ITEMS[String(m.item)];
        if (relic) db.earnRelic(me, relic);
        return;
      }
      case 'wallet.link':
        if (!eco) return conn.send({ t: 'err', msg: 'Wallets are not available on this server.' });
        return linkWallet(conn, me, m);
      case 'gather':
        return gather(conn, me, String(m.kind));
      case 'materials':
        return conn.send({ t: 'materials', have: db.materials(me) });
      case 'craft':
      case 'claim.shards':
      case 'claim.relic':
      case 'sponsor': {
        if (!eco) return conn.send({ t: 'err', msg: 'The chain is not available on this server.' });
        const wallet = db.wallet(me);
        if (!wallet) return conn.send({ t: 'err', msg: 'Link a wallet first.' });
        if (m.t === 'sponsor') return sponsor(conn, me, wallet.address, String(m.kind));
        if (m.t === 'craft') return craft(conn, me, wallet.address, Number(m.recipe));
        return m.t === 'claim.shards' ? claimShards(conn, me, wallet.address) : claimRelic(conn, me, wallet.address, Number(m.relic));
      }
      case 'relay': {
        const p = partyFor(me);
        if (!p?.session) return;
        for (const u of p.members) if (k(u) !== k(me)) to(u, { t: 'relay', from: me, data: m.data });
        return;
      }
    }
  }

  function close(conn: Conn) {
    const me = conn.user;
    if (!me || online.get(k(me)) !== conn) return;
    online.delete(k(me));
    conn.user = undefined;
    invites.delete(k(me));
    heroes.delete(k(me));
    for (const set of invites.values()) for (const u of set) if (k(u) === k(me)) set.delete(u);
    leave(me);
    pushFriendsOf(me);
  }

  return {
    /** Feed one raw message from a connection. Bad input is ignored. */
    message(conn: Conn, raw: string): void | Promise<void> {
      let m: ClientMsg;
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
      if (!m || typeof m !== 'object' || typeof (m as { t?: unknown }).t !== 'string') return;
      // fields of the wrong type throw; that must not take everyone else's connection down
      try {
        return handle(conn, m);
      } catch (e) {
        console.error('hub', e);
      }
    },
    close,
  };
}

export type Hub = ReturnType<typeof createHub>;
