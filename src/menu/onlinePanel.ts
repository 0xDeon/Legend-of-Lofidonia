import { HEROES } from '../data/roster';
import { net } from '../net/client';
import type { Mode } from '../net/protocol';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const heroName = (id: string) => HEROES.find((h) => h.id === id)?.name ?? id;

/**
 * The Online tab: sign in, friends, party invites, and starting a session together.
 * `hero()` is the hero currently chosen in the menu; `badge(n)` shows how many things are waiting.
 */
export function mountOnline(root: HTMLElement, hero: () => string, badge: (n: number) => void) {
  let mode: Mode = 'story';
  let tab: 'signin' | 'register' = 'signin';

  function render() {
    // keep a half-typed friend name across redraws
    const add = root.querySelector<HTMLInputElement>('.ol-add input');
    const typed = add?.value ?? '';
    const focused = add !== null && document.activeElement === add;
    draw();
    const again = root.querySelector<HTMLInputElement>('.ol-add input');
    if (again && typed) again.value = typed;
    if (again && focused) again.focus();
  }

  function draw() {
    const s = net.state;
    badge(s.user ? s.social.invites.length + s.social.requests.length : 0);
    if (!s.connected) {
      root.innerHTML = `<p class="panel-note">Connecting to the Lophidonia serversâ€¦</p>`;
      return;
    }
    if (!s.user) {
      root.innerHTML = `
        <p class="panel-note">Create a username to add friends, form a party and play together.</p>
        <div class="ol-switch">
          <button type="button" data-ol="tab-signin" aria-pressed="${tab === 'signin'}">Sign in</button>
          <button type="button" data-ol="tab-register" aria-pressed="${tab === 'register'}">Create account</button>
        </div>
        <form class="ol-form" autocomplete="on">
          <label>Username<input name="user" required minlength="3" maxlength="16" pattern="[A-Za-z0-9_]+" autocomplete="username" /></label>
          <label>Password<input name="pass" type="password" required minlength="6" autocomplete="${tab === 'signin' ? 'current-password' : 'new-password'}" /></label>
          <button class="ol-primary" type="submit">${tab === 'signin' ? 'Sign in' : 'Create account'}</button>
          <p class="ol-error" role="alert">${esc(s.error)}</p>
        </form>`;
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
    root.innerHTML = `
      <div class="ol-me"><span>Signed in as <strong>${esc(s.user)}</strong> · ${s.points} expedition pts</span>
        <button type="button" data-ol="logout">Sign out</button></div>

      <h3 class="ol-head">Party <span>${party?.members.length ?? 1} / 4</span></h3>
      <ul class="ol-list">${(party?.members ?? [])
        .map(
          (m) => `<li><span class="ol-dot${m.online ? ' is-on' : ''}"></span><strong>${esc(m.user)}</strong>${
            m.user === party!.leader ? ' <em>leader</em>' : ''
          }<span class="ol-hero">${esc(heroName(m.hero))}</span></li>`,
        )
        .join('')}</ul>
      ${
        leader
          ? `<div class="ol-start">
              <div class="ol-switch">
                <button type="button" data-ol="mode-story" aria-pressed="${mode === 'story'}">Story</button>
                <button type="button" data-ol="mode-expedition" aria-pressed="${mode === 'expedition'}">Expedition</button>
              </div>
              <p class="panel-note">${
                mode === 'story'
                  ? 'Play the story together: hunt the pieces of the sword and face the demon lord.'
                  : 'Head out into the wild together, clear camps and farm points.'
              }</p>
              <button class="ol-primary" type="button" data-ol="start">${(party?.members.length ?? 1) > 1 ? 'Start with party' : 'Start online'}</button>
            </div>`
          : `<p class="panel-note">Waiting for ${esc(party?.leader ?? '')} to start.</p>`
      }
      ${(party?.members.length ?? 1) > 1 ? `<button type="button" class="ol-quiet" data-ol="leave">Leave party</button>` : ''}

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
      <form class="ol-add"><input name="user" placeholder="Add a friend by username" maxlength="16" required />
        <button type="submit">Add</button></form>
      <p class="ol-error" role="alert">${esc(s.error)}</p>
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
      case 'tab-signin':
      case 'tab-register':
        tab = b.dataset.ol === 'tab-signin' ? 'signin' : 'register';
        net.state.error = '';
        return render();
      case 'logout':
        net.logout();
        return render();
      case 'mode-story':
      case 'mode-expedition':
        mode = b.dataset.ol === 'mode-story' ? 'story' : 'expedition';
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
    if (m.t === 'auth.ok') net.send({ t: 'party.hero', hero: hero() });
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
