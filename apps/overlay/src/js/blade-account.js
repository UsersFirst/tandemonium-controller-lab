// ============================================================
// BLADE-ACCOUNT.JS — a House Tandem account in Carnival Saber
// ============================================================
//
// The game screen (blade-app.js) and the phone as controller (blade-pad.js) each have their own
// sign-in, so everyone with a phone can play as themselves. Signed in: achievements
// (blade-runs.js) and time in game. Signed out, everything plays the same.

import { IdentityClient, loginPictures, setDefaultConfirm } from '../lib/identity/client.js';
import { askInPage } from '../lib/identity/elements/ask-switch.js';
import '../lib/identity/elements/uf-signin.js';
import { createPlaytime } from './playtime.js';

export const HT_API = 'https://api.housetandem.com';
const IDLE_MS = 60_000;

/**
 * `box`: shows the sign-in button, or who is signed in. `signIn(client)`: start it
 * (the default leaves the page and comes back). `busy()`: playing right now.
 */
export function createAccount({ box, signIn = (c) => c.signInRedirect('house'), busy = () => false, onChange = () => {} }) {
  // A desktop build (file://) can't reach the account service: no sign-in there.
  const possible = /^https?:$/.test(location.protocol);
  setDefaultConfirm(askInPage);
  const client = new IdentityClient({ apiBase: HT_API, keys: { token: 'blade.ht_token', user: 'blade.ht_user' }, forgetOn401: true });
  const token = () => (possible && client.token && !client.tokenExpired() ? client.token : null);
  const playtime = createPlaytime({ game: 'saber', apiBase: HT_API, getToken: token, idleMs: IDLE_MS, watchGamepads: true, busy });

  let error = '';
  function render() {
    box.hidden = !possible;
    if (!possible) return;
    if (!token()) {
      const b = document.createElement('uf-signin');
      b.setAttribute('providers', 'house');
      b.setAttribute('size', 'sm');
      b.addEventListener('uf-signin', async () => {
        b.busy = 'house';
        error = '';
        try { await signIn(client); } catch { b.error = 'Sign-in is unavailable right now'; return; }
        b.busy = '';
      });
      const why = document.createElement('span');
      why.className = 'why';
      why.textContent = 'Save your achievements';
      box.replaceChildren(b, why);
      if (error) b.error = error;
      return;
    }
    const shown = loginPictures(client.user)[0];
    const kids = [];
    if (shown?.avatar && /^https:\/\//.test(shown.avatar)) {
      const img = document.createElement('img');
      img.src = shown.avatar; img.alt = ''; img.width = 24; img.height = 24; img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => img.remove());
      kids.push(img);
    }
    const name = document.createElement('span');
    name.textContent = shown?.name || client.user?.name || 'Signed in';
    const out = document.createElement('button');
    out.type = 'button'; out.className = 'chip'; out.textContent = 'Sign out';
    out.addEventListener('click', () => { playtime.flush(); client.signOut(); });
    box.replaceChildren(...kids, name, out);
  }

  client.onChange(() => { render(); onChange(); });
  return {
    client, token, render,
    async start() {
      render();
      if (!possible) return;
      playtime.start();
      try {
        const back = await client.resume();
        if (back && back.signedIn === false && back.error) error = back.error;
        if (!back?.signedIn) await client.redeemHandoff();
        if (client.token) await client.refresh();
      } catch { /* offline: as it was */ }
      render();
    },
    /** The player is playing (an aim or a swing the page itself can't see as input). */
    playing: () => playtime.noteActivity(),
    /** Report a finished run. @returns {Promise<{ id: string, name: string, icon: string }[]>} the achievements it earned */
    async report(run) {
      const t = token();
      if (!t) return [];
      try {
        const res = await fetch(`${HT_API}/games/saber/run`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, keepalive: true, body: JSON.stringify({ token: t, run }) });
        const r = res.ok ? await res.json() : null;
        return Array.isArray(r?.earned) ? r.earned : [];
      } catch { return []; }
    },
  };
}

/** Show an achievement for a few seconds in #toasts. */
export function toast(icon, title, name) {
  const t = document.createElement('div');
  t.className = 'toast';
  const i = document.createElement('span');
  i.className = 'toast-icon';
  i.textContent = icon;
  const words = document.createElement('div');
  const a = document.createElement('div');
  a.className = 'toast-title';
  a.textContent = title;
  const b = document.createElement('div');
  b.className = 'toast-name';
  b.textContent = name;
  words.append(a, b);
  t.append(i, words);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), 5000);
}
