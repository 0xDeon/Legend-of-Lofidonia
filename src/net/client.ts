import type { ClientMsg, Friend, Member, Mode, ServerMsg } from './protocol';

const TOKEN_KEY = 'lophidonia.token';
/** The static hosts have no server of their own; they use the hub in worker/index.ts. */
const HOSTED_HUB = 'wss://lophidonia-hub.lophidonia.workers.dev/net';
const STATIC_HOST = /\.(vercel\.app|pages\.dev)$/;
/** Proxies drop a quiet socket after about 100 s, which would break up a party waiting in the menu. */
const PING_MS = 30_000;

export type Social = { friends: Friend[]; requests: string[]; invites: string[] };
export type PartyInfo = { leader: string; members: Member[]; inSession: boolean; code?: string };
export type SessionStart = { mode: Mode; host: string; seed: number; members: Member[] };

type Listener = (m: ServerMsg) => void;

const store = {
  get: () => {
    try {
      return localStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v) localStorage.setItem(TOKEN_KEY, v);
      else localStorage.removeItem(TOKEN_KEY);
    } catch {}
  },
};

/**
 * The one connection to the online hub. Signs back in with the saved token after a reload or a dropped
 * connection, and keeps the latest friends, party and session so any screen can read them.
 */
function createNet() {
  let ws: WebSocket | null = null;
  let retry = 0;
  let wanted = false;
  const listeners = new Set<Listener>();
  const state = {
    user: null as string | null,
    connected: false,
    error: '',
    social: { friends: [], requests: [], invites: [] } as Social,
    party: null as PartyInfo | null,
    session: null as SessionStart | null,
    /** expedition points on this account */
    points: 0,
  };

  function emit(m: ServerMsg) {
    for (const l of [...listeners]) l(m);
  }

  function onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'auth.ok':
        state.user = m.user;
        state.error = '';
        store.set(m.token);
        break;
      case 'auth.err':
        state.user = null;
        state.error = m.msg;
        if (/sign in again|somewhere else/i.test(m.msg)) store.set(null);
        break;
      case 'err':
        state.error = m.msg;
        break;
      case 'social':
        state.social = { friends: m.friends, requests: m.requests, invites: m.invites };
        break;
      case 'party':
        state.party = { leader: m.leader, members: m.members, inSession: m.inSession, code: m.code };
        break;
      case 'session.start':
        state.session = { mode: m.mode, host: m.host, seed: m.seed, members: m.members };
        break;
      case 'session.end':
        state.session = null;
        break;
      // the game may still be loading: the session it was given keeps the right players in it
      case 'peer.joined':
        state.session?.members.push(m.member);
        break;
      case 'peer.left': {
        const all = state.session?.members;
        const i = all?.findIndex((x) => x.user === m.user) ?? -1;
        if (i >= 0) all!.splice(i, 1);
        break;
      }
      case 'points':
        state.points = m.total;
        break;
    }
    emit(m);
  }

  function open() {
    if (ws || !wanted) return;
    const url = STATIC_HOST.test(location.hostname) ? HOSTED_HUB : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/net`;
    const sock = new WebSocket(url);
    ws = sock;
    // not JSON, so the hub ignores it
    const ping = setInterval(() => sock.readyState === WebSocket.OPEN && sock.send('ping'), PING_MS);
    sock.onopen = () => {
      retry = 0;
      state.connected = true;
      const token = store.get();
      if (token) send({ t: 'resume', token });
      emit({ t: 'err', msg: '' });
    };
    sock.onmessage = (e) => {
      try {
        onMessage(JSON.parse(String(e.data)) as ServerMsg);
      } catch {}
    };
    sock.onclose = () => {
      clearInterval(ping);
      ws = null;
      state.connected = false;
      state.user = null;
      state.party = null;
      state.session = null;
      emit({ t: 'err', msg: '' });
      if (wanted) setTimeout(open, Math.min(8000, 500 * 2 ** retry++));
    };
  }

  function send(m: ClientMsg) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
  }

  return {
    state,
    /** Start connecting (and keep reconnecting). Safe to call more than once. */
    connect() {
      wanted = true;
      open();
    },
    /** Whether a saved sign-in exists, so the game can reconnect quietly on load. */
    hasToken: () => store.get() !== null,
    send,
    logout() {
      send({ t: 'logout' });
      store.set(null);
      state.user = null;
      state.party = null;
    },
    on(fn: Listener) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export const net = createNet();
export type Net = typeof net;
