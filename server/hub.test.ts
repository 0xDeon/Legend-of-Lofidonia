import { afterEach, expect, test } from 'vitest';
import { openDb } from './db.ts';
import { createHub, type Conn } from './hub.ts';
import { DAILY_SHARD_CAP } from './economy.ts';
import type { ClientMsg, ServerMsg } from '../src/net/protocol.ts';

let db: ReturnType<typeof openDb>;
afterEach(() => db?.close());

function setup(now?: () => number) {
  db = openDb(':memory:');
  const hub = createHub(db, now);
  const client = () => {
    const inbox: ServerMsg[] = [];
    const conn: Conn = { send: (m) => inbox.push(m) };
    return {
      conn,
      inbox,
      say: (m: ClientMsg) => hub.message(conn, JSON.stringify(m)),
      last: <T extends ServerMsg['t']>(t: T) => [...inbox].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined,
    };
  };
  return { hub, client };
}

/** Two signed-in friends. */
function friends(now?: () => number) {
  const s = setup(now);
  const a = s.client();
  const b = s.client();
  a.say({ t: 'register', user: 'Aria', pass: 'secret1' });
  b.say({ t: 'register', user: 'Bram', pass: 'secret2' });
  a.say({ t: 'friend.add', user: 'bram' });
  b.say({ t: 'friend.accept', user: 'Aria' });
  return { ...s, a, b };
}

test('register, reject taken names and bad input, then log in and resume', () => {
  const { client } = setup();
  const a = client();
  a.say({ t: 'register', user: 'x', pass: 'secret1' });
  expect(a.last('auth.err')?.msg).toMatch(/3 to 16/);
  a.say({ t: 'register', user: 'Aria', pass: '123' });
  expect(a.last('auth.err')?.msg).toMatch(/6 characters/);
  a.say({ t: 'register', user: 'Aria', pass: 'secret1' });
  expect(a.last('auth.ok')?.user).toBe('Aria');
  const b = client();
  b.say({ t: 'register', user: 'ARIA', pass: 'secret1' });
  expect(b.last('auth.err')?.msg).toMatch(/taken/);
  b.say({ t: 'login', user: 'aria', pass: 'wrong!!' });
  expect(b.last('auth.err')?.msg).toMatch(/Wrong/);
  b.say({ t: 'login', user: 'aria', pass: 'secret1' });
  const ok = b.last('auth.ok')!;
  expect(ok.user).toBe('Aria');
  // the older connection is told it was replaced
  expect(a.last('auth.err')?.msg).toMatch(/somewhere else/);
  const c = client();
  c.say({ t: 'resume', token: ok.token });
  expect(c.last('auth.ok')?.user).toBe('Aria');
});

test('friend requests become friendships, and friends see each other online', () => {
  const { a, b } = friends();
  expect(a.last('social')?.friends).toEqual([{ user: 'Bram', online: true, inParty: false }]);
  expect(b.last('social')?.requests).toEqual([]);
  expect(b.last('social')?.friends.map((f) => f.user)).toEqual(['Aria']);
});

test('only friends can be invited; accepting joins the inviter’s party and both see it', () => {
  const { a, b, client } = friends();
  const c = client();
  c.say({ t: 'register', user: 'Cato', pass: 'secret3' });
  a.say({ t: 'party.invite', user: 'Cato' });
  expect(a.last('err')?.msg).toMatch(/only invite friends/);

  a.say({ t: 'party.invite', user: 'Bram' });
  expect(b.last('social')?.invites).toEqual(['Aria']);
  // the hero picked before joining comes along into the new party
  b.say({ t: 'party.hero', hero: 'kelvin' });
  b.say({ t: 'party.accept', from: 'aria' });
  const party = a.last('party')!;
  expect(party.leader).toBe('Aria');
  expect(party.members.map((m) => [m.user, m.hero])).toEqual([
    ['Aria', 'lofi'],
    ['Bram', 'kelvin'],
  ]);
  b.say({ t: 'party.hero', hero: 'paladin' });
  expect(a.last('party')!.members[1].hero).toBe('paladin');
  expect(b.last('social')?.invites).toEqual([]);
});

test('the leader starts a session; state relays to the others, and a leaver is announced', () => {
  const { a, b } = friends();
  a.say({ t: 'party.invite', user: 'Bram' });
  b.say({ t: 'party.accept', from: 'Aria' });
  b.say({ t: 'party.start', mode: 'story' });
  expect(b.last('err')?.msg).toMatch(/leader/);
  a.say({ t: 'party.start', mode: 'expedition' });
  const start = b.last('session.start')!;
  expect(start.mode).toBe('expedition');
  expect(start.host).toBe('Aria');
  expect(start.members.map((m) => m.user)).toEqual(['Aria', 'Bram']);

  const before = a.inbox.length;
  a.say({ t: 'relay', data: { k: 'act', name: 'Sword_Slash1' } });
  expect(a.inbox.length).toBe(before);
  expect(b.last('relay')).toEqual({ t: 'relay', from: 'Aria', data: { k: 'act', name: 'Sword_Slash1' } });

  b.say({ t: 'session.end' });
  expect(a.last('peer.left')?.user).toBe('Bram');
  expect(a.last('party')!.members.map((m) => m.user)).toEqual(['Aria']);
});

test('expedition kills from the host score for the whole party; story mode and non-hosts do not', () => {
  const { a, b } = friends();
  a.say({ t: 'party.invite', user: 'Bram' });
  b.say({ t: 'party.accept', from: 'Aria' });
  a.say({ t: 'party.start', mode: 'story' });
  a.say({ t: 'score', why: 'kill', kind: 'ghoul' });
  expect(b.last('points')?.total).toBe(0);
  a.say({ t: 'session.end' });
  a.say({ t: 'party.start', mode: 'expedition' });
  a.say({ t: 'score', why: 'kill', kind: 'ghoul' });
  b.say({ t: 'score', why: 'kill', kind: 'brute' }); // only the host's game decides kills
  b.say({ t: 'score', why: 'game', kind: 'rabbit' });
  a.say({ t: 'score', why: 'kill', kind: 'dragon' }); // unknown: nothing
  expect(a.last('points')).toEqual({ t: 'points', total: 14, gained: 4, why: 'rabbit' });
  expect(b.last('points')?.total).toBe(14);
});

test('a host cannot report more kills than the camps hold before they respawn', () => {
  const clock = { t: Date.UTC(2026, 11, 4) };
  const { a } = friends(() => clock.t);
  a.say({ t: 'party.start', mode: 'expedition' });
  for (let i = 0; i < 4; i++) {
    a.say({ t: 'score', why: 'kill', kind: 'brute' });
    clock.t += 1000;
  }
  expect(a.last('points')?.total).toBe(60); // two brutes in the world, 30 each
  a.say({ t: 'score', why: 'kill', kind: 'vexra' }); // never in an expedition
  expect(a.last('points')?.total).toBe(60);
  clock.t += 35_000;
  a.say({ t: 'score', why: 'kill', kind: 'brute' });
  expect(a.last('points')?.total).toBe(90);
});

test('shards stop at the daily cap and start again the next day', () => {
  const clock = { t: Date.UTC(2026, 11, 4) };
  const { a } = friends(() => clock.t);
  a.say({ t: 'party.start', mode: 'expedition' });
  for (let i = 0; i < 1000; i++) {
    a.say({ t: 'score', why: 'game', kind: 'deer' });
    clock.t += 1000;
  }
  expect(a.last('points')?.total).toBe(DAILY_SHARD_CAP);
  clock.t = Date.UTC(2026, 11, 5);
  a.say({ t: 'score', why: 'game', kind: 'deer' });
  expect(a.last('points')).toEqual({ t: 'points', total: DAILY_SHARD_CAP + 12, gained: 12, why: 'deer' });
});

test('a disconnect frees the party, drops invites and tells friends', () => {
  const { hub, a, b } = friends();
  a.say({ t: 'party.invite', user: 'Bram' });
  b.say({ t: 'party.accept', from: 'Aria' });
  hub.close(b.conn);
  expect(a.last('party')!.members.map((m) => m.user)).toEqual(['Aria']);
  expect(a.last('social')?.friends[0].online).toBe(false);
});

test('the season board ranks points earned since the season began, and a new season starts from zero', () => {
  let t = 1_000;
  const { a, b } = friends(() => t);
  db.credit('Aria', 50, 'ghoul', t);
  db.credit('Bram', 80, 'brute', t);
  db.debit('Bram', 80, 'claim', t); // spending does not lower a season score
  a.say({ t: 'season' });
  expect(a.last('season')).toEqual({ t: 'season', season: 1, startedAt: 0, top: [{ user: 'Bram', points: 80 }, { user: 'Aria', points: 50 }], me: { rank: 2, points: 50 } });
  t = 2_000;
  db.endSeason(t, 'digest');
  db.credit('Aria', 5, 'rabbit', t);
  b.say({ t: 'season' });
  expect(b.last('season')).toEqual({ t: 'season', season: 2, startedAt: 2_000, top: [{ user: 'Aria', points: 5 }], me: null });
});

/** Aria opens a room; the code comes back with her party. */
function room() {
  const s = friends();
  s.a.say({ t: 'room.create' });
  return { ...s, code: s.a.last('party')!.code! };
}

test('creating a room gives a short code without look-alike characters', () => {
  expect(room().code).toMatch(/^[A-HJ-NP-Z2-9]{5}$/);
});

test('a code lets someone who is not a friend into the room, however it is typed', () => {
  const { client, a, code } = room();
  const c = client();
  c.say({ t: 'guest', user: 'Cleo' });
  c.say({ t: 'room.join', code: ` ${code.toLowerCase()} ` });
  expect(a.last('party')?.members.map((m) => m.user)).toEqual(['Aria', 'Cleo']);
  expect(c.last('party')?.code).toBe(code);
});

test('a wrong code is refused and leaves you where you were', () => {
  const { b } = room();
  b.say({ t: 'room.join', code: 'ZZZZZ' });
  expect(b.last('err')?.msg).toMatch(/No room/);
  expect(b.last('party')?.members).toHaveLength(1);
});

test('a full room refuses the next player', () => {
  const { client, a, b, code } = room();
  const more = ['Cleo', 'Dov', 'Esme'].map((user) => {
    const c = client();
    c.say({ t: 'guest', user });
    return c;
  });
  for (const c of [b, ...more]) c.say({ t: 'room.join', code });
  expect(a.last('party')?.members).toHaveLength(4);
  expect(more[2].last('err')?.msg).toMatch(/full/);
});

test('opening a room from inside someone else’s leaves theirs', () => {
  const { a, b, code } = room();
  b.say({ t: 'room.join', code });
  b.say({ t: 'room.create' });
  expect(b.last('party')?.code).not.toBe(code);
  expect(a.last('party')?.members).toHaveLength(1);
});

test('a code stops working once its room is empty', () => {
  const { a, b, code } = room();
  a.say({ t: 'party.leave' });
  expect(a.last('party')?.code).toBeUndefined();
  b.say({ t: 'room.join', code });
  expect(b.last('err')?.msg).toMatch(/No room/);
});

test('joining a duel already being fought drops you into it and tells the others', () => {
  const { a, b, code } = room();
  a.say({ t: 'party.start', mode: 'pvp' });
  const started = a.last('session.start')!;
  expect(started.mode).toBe('pvp');
  b.say({ t: 'party.hero', hero: 'eve' });
  b.say({ t: 'room.join', code });
  expect(b.last('session.start')).toMatchObject({ mode: 'pvp', host: 'Aria', seed: started.seed });
  expect(a.last('peer.joined')?.member).toMatchObject({ user: 'Bram', hero: 'eve' });
  a.say({ t: 'relay', data: { k: 'ko', by: 'Bram' } });
  expect(b.last('relay')).toMatchObject({ from: 'Aria', data: { k: 'ko', by: 'Bram' } });
});

test('a duel ends for everyone when its leader drops out, with the room still open', () => {
  const { hub, a, b, code } = room();
  b.say({ t: 'room.join', code });
  a.say({ t: 'party.start', mode: 'pvp' });
  hub.close(a.conn);
  expect(b.last('session.end')).toBeDefined();
  expect(b.last('party')).toMatchObject({ leader: 'Bram', inSession: false, code });
});

test('a duel goes on when someone other than its leader drops out', () => {
  const { hub, a, b, code } = room();
  b.say({ t: 'room.join', code });
  a.say({ t: 'party.start', mode: 'pvp' });
  hub.close(b.conn);
  expect(a.last('session.end')).toBeUndefined();
  expect(a.last('party')?.inSession).toBe(true);
});

test('a player back on a new connection can re-enter their duel by code', () => {
  const { client, a, b, code } = room();
  b.say({ t: 'room.join', code });
  a.say({ t: 'party.start', mode: 'pvp' });
  const again = client();
  again.say({ t: 'resume', token: b.last('auth.ok')!.token });
  again.say({ t: 'room.join', code });
  expect(again.last('session.start')).toMatchObject({ mode: 'pvp', host: 'Aria', seed: a.last('session.start')!.seed });
  expect(a.last('peer.joined')).toBeUndefined();
});

test('a story already under way cannot be joined by code', () => {
  const { a, b, code } = room();
  a.say({ t: 'party.start', mode: 'story' });
  b.say({ t: 'room.join', code });
  expect(b.last('err')?.msg).toMatch(/already/);
  expect(b.last('session.start')).toBeUndefined();
});

test('a guest needs only a free name, and can come back with their token', () => {
  const { client } = friends();
  const g = client();
  g.say({ t: 'guest', user: 'aria' });
  expect(g.last('auth.err')?.msg).toMatch(/taken/);
  g.say({ t: 'guest', user: 'Gus' });
  const token = g.last('auth.ok')!.token;
  const again = client();
  again.say({ t: 'resume', token });
  expect(again.last('auth.ok')?.user).toBe('Gus');
});

test('a name that is not text is refused, not a crash', () => {
  const { client } = setup();
  const a = client();
  for (const t of ['guest', 'register'] as const) {
    a.inbox.length = 0;
    a.say({ t, user: 123, pass: 'secret1' } as never);
    expect(a.last('auth.err')?.msg).toMatch(/3 to 16/);
  }
});

test('a malformed message from one player leaves the server serving everyone', async () => {
  const { hub, a, b } = friends();
  for (const m of [{ t: 'friend.accept', user: 5 }, { t: 'friend.remove', user: null }, { t: 'party.decline' }, { t: 'party.accept', from: {} }, { t: 'friend.add', user: 'Bram' }, { t: 'friend.accept' }])
    await hub.message(a.conn, JSON.stringify(m));
  b.say({ t: 'friend.add', user: 'Aria' });
  await hub.message(a.conn, JSON.stringify({ t: 'friend.accept', user: 7 }));
  a.say({ t: 'room.create' });
  expect(a.last('party')?.code).toBeDefined();
});
