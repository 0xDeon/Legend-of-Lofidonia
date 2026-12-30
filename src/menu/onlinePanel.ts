import { HEROES } from '../data/roster';
import { net } from '../net/client';
import { MAX_PARTY, ROOM_CODE_LENGTH, type ClientMsg, type Mode } from '../net/protocol';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const heroName = (id: string) => HEROES.find((h) => h.id === id)?.name ?? id;

/**
 * The Multiplayer tab: create a game room or join one with a code, then start together. Also sign-in,
 * friends and party invites.
 * `hero()` is the hero currently chosen in the menu; `badge(n)` shows how many things are waiting.
 */
export function mountOnline(root: HTMLElement, hero: () => string, badge: (n: number) => void) {
  let mode: Mode = 'pvp';
  /** Signed out: the room choice, or the account forms. */
  let tab: 'room' | 'signin' | 'register' = 'room';
  /** What a new guest was about to do, done once they have their name. */
  let pending: ClientMsg | null = null;

  function render() {
    // keep half-typed names and codes across redraws
    const inputs = () => [...root.querySelectorAll<HTMLInputElement>('input[data-keep]')];
    const typed = new Map(inputs().map((i) => [i.dataset.keep, i.value]));
    const focused = (document.activeElement as HTMLElement | null)?.dataset?.keep;
    draw();
    for (const i of inputs()) {
      i.value = typed.get(i.dataset.keep) ?? '';
      if (i.dataset.keep === focused) i.focus();
    }
  }

  /** Go to a room, first taking the guest name typed above if nobody is signed in. */
  function toRoom(m: ClientMsg) {
    net.state.error = '';
    if (net.state.user) {
      net.send({ t: 'party.hero', hero: hero() });
      return net.send(m);
    }
    const name = root.querySelector<HTMLInputElement>('input[data-keep="guest"]')!;
    if (pending || !name.reportValidity()) return;
    pending = m;
    net.send({ t: 'guest', user: name.value.trim() });
  }

  const roomChoice = (guest: boolean) => `
    <div class="ol-room">
      ${guest ? `<label>Your name<input data-keep="guest" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+" title="3 to 16 letters, numbers or _" autocomplete="nickname" /></label>` : ''}
      <button class="ol-primary" type="button" data-ol="room-create">Create a room</button>
      <form class="ol-join">
        <label>Have a code?<input data-keep="code" class="ol-code-in" required minlength="${ROOM_CODE_LENGTH}" maxlength="${ROOM_CODE_LENGTH}" placeholder="Enter code" autocomplete="off" autocapitalize="characters" spellcheck="false" /></label>
        <button type="submit">Join</button>
      </form>
      <p class="ol-error" role="alert">${esc(net.state.error)}</p>
    </div>`;
  const listenJoin = () =>
    root.querySelector('.ol-join')?.addEventListener('submit', (e) => {
      e.preventDefault();
      toRoom({ t: 'room.join', code: root.querySelector<HTMLInputElement>('.ol-code-in')!.value });
    });

  function draw() {
    const s = net.state;
    badge(s.user ? s.social.invites.length + s.social.requests.length : 0);
    if (!s.connected) {
      root.innerHTML = `<p class="panel-note">Connecting to the Lophidonia servers…</p>`;
      return;
    }
    if (!s.user && tab === 'room') {
      root.innerHTML = `
        <p class="panel-note">Create a room and share its code, or enter the code a friend sent you.</p>
        ${roomChoice(true)}
        <button type="button" class="ol-quiet" data-ol="tab-signin">Sign in to an account</button>`;
      return listenJoin();
    }
    if (!s.user) {
      root.innerHTML = `
        <p class="panel-note">An account keeps your friends and points.</p>
        <div class="ol-switch">
          <button type="button" data-ol="tab-signin" aria-pressed="${tab === 'signin'}">Sign in</button>
          <button type="button" data-ol="tab-register" aria-pressed="${tab === 'register'}">Create account</button>
        </div>
        <form class="ol-form" autocomplete="on">
          <label>Username<input name="user" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+" autocomplete="username" /></label>
          <label>Password<input name="pass" type="password" required minlength="6" autocomplete="${tab === 'signin' ? 'current-password' : 'new-password'}" /></label>
          <button class="ol-primary" type="submit">${tab === 'signin' ? 'Sign in' : 'Create account'}</button>
          <p class="ol-error" role="alert">${esc(s.error)}</p>
        </form>
        <button type="button" class="ol-quiet" data-ol="tab-room">Play without an account</button>`;
      root.querySelector('form')!.addEventListener('submit', (e) => {
        e.preventDefault();
        const f = new FormData(e.target as HTMLFormElement);
        net.send({ t: tab === 'signin' ? 'login' : 'register', user: String(f.get('user')).trim(), pass: String(f.get('pass')) });
      });
      return;
    }

    const party = s.party;
    const leader = party?.leader === s.user;
    const inParty = new Set((party?.members ?? []).map((m) => m.user.toLowerCase()));
    const size = party?.members.length ?? 1;
    const together = size > 1 || !!party?.code;
    root.innerHTML = `
      <div class="ol-me"><span>Signed in as <strong>${esc(s.user)}</strong> · ${s.points} expedition pts</span>
        <button type="button" data-ol="logout">Sign out</button></div>

      ${together ? '' : roomChoice(false)}
      ${
        party?.code
          ? `<div class="ol-code"><span>Room code</span><strong>${esc(party.code)}</strong>
              <button type="button" data-ol="copy">Copy</button></div>
            <p class="panel-note">Friends enter this code under Multiplayer. They can join a PvP match even after it starts.</p>`
          : ''
      }
      ${!together ? '' : `<h3 class="ol-head">Players <span>${size} / ${MAX_PARTY}</span></h3>
      <ul class="ol-list">${(party?.members ?? [])
        .map(
          (m) => `<li><span class="ol-dot${m.online ? ' is-on' : ''}"></span><strong>${esc(m.user)}</strong>${
            m.user === party!.leader ? ' <em>leader</em>' : ''
          }<span class="ol-hero">${esc(heroName(m.hero))}</span></li>`,
        )
        .join('')}</ul>`}
      ${
        !together
          ? ''
          : leader
          ? `<div class="ol-start">
              <div class="ol-switch">
                <button type="button" data-ol="mode-pvp" aria-pressed="${mode === 'pvp'}">PvP</button>
                <button type="button" data-ol="mode-story" aria-pressed="${mode === 'story'}">Story</button>
                <button type="button" data-ol="mode-expedition" aria-pressed="${mode === 'expedition'}">Expedition</button>
              </div>
              <p class="panel-note">${
                mode === 'pvp'
                  ? 'Fight each other with every weapon and spell. Most knockouts leads.'
                  : mode === 'story'
                  ? 'Play the story together: hunt the pieces of the sword and face the demon lord.'
                  : 'Head out into the wild together, clear camps and farm points.'
              }</p>
              <button class="ol-primary" type="button" data-ol="start">${size > 1 ? 'Start for everyone' : 'Start'}</button>
            </div>`
          : `<p class="panel-note">Waiting for ${esc(party?.leader ?? '')} to start.</p>`
      }
      ${together ? `<button type="button" class="ol-quiet" data-ol="leave">${party?.code ? 'Leave room' : 'Leave party'}</button>` : ''}

      ${
        s.social.invites.length
          ? `<h3 class="ol-head">Invites</h3><ul class="ol-list">${s.social.invites
              .map(
                (u) => `<li><strong>${esc(u)}</strong> invited you
                  <span class="ol-acts"><button type="button" data-ol="join" data-u="${esc(u)}">Join</button>
                  <button type="button" data-ol="decline" data-u="${esc(u)}">Decline</button></span></li>`,
              )
              .join('')}</ul>`
          : ''
      }
      ${
        s.social.requests.length
          ? `<h3 class="ol-head">Friend requests</h3><ul class="ol-list">${s.social.requests
              .map((u) => `<li><strong>${esc(u)}</strong><span class="ol-acts"><button type="button" data-ol="accept" data-u="${esc(u)}">Accept</button></span></li>`)
              .join('')}</ul>`
          : ''
      }

      <h3 class="ol-head">Friends</h3>
      <form class="ol-add"><input name="user" data-keep="friend" placeholder="Add a friend by username" maxlength="16" required />
        <button type="submit">Add</button></form>
      ${together ? `<p class="ol-error" role="alert">${esc(s.error)}</p>` : ''}
      <ul class="ol-list">${
        s.social.friends.length
          ? [...s.social.friends]
              .sort((a, b) => Number(b.online) - Number(a.online))
              .map(
                (f) => `<li><span class="ol-dot${f.online ? ' is-on' : ''}"></span><strong>${esc(f.user)}</strong>
                  <span class="ol-acts">${
                    f.online && !inParty.has(f.user.toLowerCase()) ? `<button type="button" data-ol="invite" data-u="${esc(f.user)}">Invite</button>` : ''
                  }</span></li>`,
              )
              .join('')
          : '<li class="ol-empty">No friends yet. Add someone by their username.</li>'
      }</ul>`;
    listenJoin();
    root.querySelector('.ol-add')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target as HTMLFormElement);
      net.send({ t: 'friend.add', user: String(f.get('user')).trim() });
    });
  }

  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ol]');
    if (!b) return;
    const u = b.dataset.u ?? '';
    switch (b.dataset.ol) {
      case 'room-create':
        return toRoom({ t: 'room.create' });
      case 'copy':
        void navigator.clipboard.writeText(net.state.party?.code ?? '').then(
          () => (b.textContent = 'Copied'),
          () => (b.textContent = 'Copy failed'),
        );
        return;
      case 'tab-room':
      case 'tab-signin':
      case 'tab-register':
        tab = b.dataset.ol.slice(4) as typeof tab;
        net.state.error = '';
        return render();
      case 'logout':
        net.logout();
        return render();
      case 'mode-pvp':
      case 'mode-story':
      case 'mode-expedition':
        mode = b.dataset.ol.slice(5) as Mode;
        return render();
      case 'start':
        net.send({ t: 'party.hero', hero: hero() });
        return net.send({ t: 'party.start', mode });
      case 'leave':
        return net.send({ t: 'party.leave' });
      case 'join':
        return net.send({ t: 'party.accept', from: u });
      case 'decline':
        return net.send({ t: 'party.decline', from: u });
      case 'accept':
        return net.send({ t: 'friend.accept', user: u });
      case 'invite':
        return net.send({ t: 'party.invite', user: u });
    }
  });

  const off = net.on((m) => {
    if (m.t === 'auth.ok') {
      net.send({ t: 'party.hero', hero: hero() });
      if (pending) net.send(pending);
      pending = null;
    } else if (m.t === 'auth.err' || !net.state.connected) pending = null;
    else if (m.t === 'party') net.state.error = '';
    // keep what someone is typing: only redraw a sign-in form when its message changes
    if (!net.state.user && root.querySelector('form.ol-form') && m.t !== 'auth.err' && m.t !== 'err') return;
    render();
  });
  net.connect();
  render();

  return {
    /** Tell the party which hero you picked. */
    heroChanged() {
      if (net.state.user) net.send({ t: 'party.hero', hero: hero() });
    },
    dispose: () => off(),
  };
}
