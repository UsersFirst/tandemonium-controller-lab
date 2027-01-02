// ============================================================
// HUB-NET.JS: phones as controllers for the games hub (lab #174)
// ============================================================
//
// The TV holds a room on the House Tandem phone-pad relay; up to eight phones connect to it
// by scanning the QR (play.housetandem.com/phone). How a phone gets in is the same as
// Energy Blade's (apps/overlay/src/js/blade-net.js): the QR's secret opens every free
// phone controller number, and a phone that takes one gets a private key of its own so a
// reload gets it back.
//
// Phone → TV, JSON (the relay wraps it as {type:'from-phone-controller', phoneController, msg}):
//   {type:'nav', a}                    a ∈ up down left right ok back
// TV → phone, JSON (inside the relay's to-phone-controller):
//   {type:'key', k}                    the phone's own key for its number
//   {type:'hub', phone, color, focus}  connected to the hub: Phone n, the game in focus
//   {type:'opening', name, handoff}    the TV is opening a game; handoff: a 'go' will follow
//   {type:'go', url}                   open this page (sent by the game, or by the hub)
// ============================================================

import { PAD_RELAY, isHubRoom } from './handoff.js';

export const PHONE_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];
export const NAV_ACTIONS = ['up', 'down', 'left', 'right', 'ok', 'back'];
export const COLORS = ['#4a9df8', '#f87171', '#facc15', '#4ade80', '#c084fc', '#fb923c', '#22d3ee', '#f472b6'];
const GONE_AFTER_MS = 60000;       // a phone away this long gives its number back to the QR
const STORE = 'play.room';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode(len = 6) {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(len))) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}
export function makeSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The relay address for one role. */
export function socketUrl(code, role, key, relay = PAD_RELAY) {
  const u = new URL('/pad', relay);
  u.searchParams.set('code', code);
  u.searchParams.set('role', role);
  if (key) u.searchParams.set('k', key);
  return u.toString();
}

/** A phone's message, checked. @returns {{type:'nav', a:string}|null} */
export function parsePhoneMsg(m) {
  if (m && m.type === 'nav' && NAV_ACTIONS.includes(m.a)) return { type: 'nav', a: m.a };
  return null;
}

/** This tab's room, or `given` (a hand-off back from a game), or a new one. */
export function loadRoom(given, store = globalThis.sessionStorage) {
  let r = isHubRoom(given) ? given : null;
  if (!r) {
    try { const s = JSON.parse(store.getItem(STORE) || 'null'); if (isHubRoom(s)) r = s; } catch { /* none */ }
  }
  if (!r) r = { code: makeCode(), hostKey: makeSecret(), shared: makeSecret() };
  try { store.setItem(STORE, JSON.stringify(r)); } catch { /* private mode */ }
  return r;
}

/**
 * The TV side. Callbacks get the relay's phone controller number.
 *   new HubHost(room, { onPhones(list), onNav(n, action), onStatus(s) })
 */
export class HubHost {
  constructor(room, { onPhones = () => {}, onNav = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { room, onPhones, onNav, onStatus });
    /** @type {Map<number, {here: boolean, since: number}>} */
    this.phones = new Map();
    this.status = 'closed';
    this._ws = null;
    this._retry = 0;
    this._timers = [];
  }

  phoneLink(origin) {
    const u = new URL('phone', origin);
    u.searchParams.set('code', this.room.code);
    u.hash = 'k=' + this.room.shared;
    return u.toString();
  }

  /** Phones connected now, in number order. */
  connected() { return [...this.phones].filter(([, s]) => s.here).map(([n]) => n).sort(); }

  connect() {
    if (this._ws) return;
    this._set(this._retry ? 'retrying' : 'connecting');
    const ws = new WebSocket(socketUrl(this.room.code, 'host', this.room.hostKey));
    this._ws = ws;
    let ping = 0;
    ws.onopen = () => { this._retry = 0; this._set('open'); ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 5000); };
    ws.onmessage = (e) => this._message(e.data);
    ws.onclose = () => {
      clearInterval(ping);
      if (this._ws !== ws) return;
      this._ws = null;
      if (this.status === 'closed') return;
      for (const s of this.phones.values()) if (s.here) { s.here = false; s.since = performance.now(); }
      this.onPhones(this.connected());
      this._retry++;
      this._set('retrying');
      this._timers.push(setTimeout(() => this.connect(), Math.min(15000, 600 * 2 ** Math.min(this._retry, 5))));
    };
    ws.onerror = () => { /* onclose follows */ };
    if (!this._tickTimer) this._tickTimer = setInterval(() => this._tick(), 5000);
  }

  /** Stop without telling the phones anything (the page is going to a game). */
  close() {
    this._set('closed');
    for (const t of this._timers) clearTimeout(t);
    this._timers = [];
    clearInterval(this._tickTimer);
    this._tickTimer = 0;
    const ws = this._ws;
    this._ws = null;
    try { ws?.close(1000); } catch { /* closed */ }
  }

  /** JSON to one phone, or to every phone with n = 0. */
  send(n, msg) {
    if (!this._ws || this._ws.readyState !== 1) return;
    this._ws.send(JSON.stringify(n ? { type: 'to-phone-controller', phoneController: n, msg } : { type: 'to-phone-controller', msg }));
  }

  _set(s) { this.status = s; this.onStatus(s); }
  _raw(o) { if (this._ws && this._ws.readyState === 1) this._ws.send(JSON.stringify(o)); }

  async _openToQr(n) {
    this._raw({ type: 'phone-controller-key', phoneController: n, qrKeyHash: await sha256hex(this.room.shared), phoneControllerKeyHash: null });
  }

  _tick(now = performance.now()) {
    for (const [n, s] of this.phones) {
      if (!s.here && now - s.since > GONE_AFTER_MS) { this.phones.delete(n); this._openToQr(n); }
    }
  }

  async _message(data) {
    if (typeof data !== 'string' || data === 'pong') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'relay') {
      // Phones already here are named right after this; then open the rest to the QR.
      this._timers.push(setTimeout(() => { for (const n of PHONE_NUMBERS) if (!this.phones.has(n)) this._openToQr(n); }, 400));
    } else if (m.type === 'phone-controller-joined') {
      const n = Number(m.phoneController);
      if (!PHONE_NUMBERS.includes(n)) return;
      if (m.via === 'qr-key') {
        // A new phone: its own key, and the QR no longer opens this number.
        const key = makeSecret();
        const [qrKeyHash, phoneControllerKeyHash] = await Promise.all([sha256hex(makeSecret()), sha256hex(key)]);
        this._raw({ type: 'phone-controller-key', phoneController: n, qrKeyHash, phoneControllerKeyHash });
        this.send(n, { type: 'key', k: key });
      }
      this.phones.set(n, { here: true, since: performance.now() });
      this.onPhones(this.connected());
    } else if (m.type === 'phone-controller-left') {
      const s = this.phones.get(Number(m.phoneController));
      if (!s || !s.here) return;
      s.here = false;
      s.since = performance.now();
      this.onPhones(this.connected());
    } else if (m.type === 'from-phone-controller') {
      const n = Number(m.phoneController);
      const msg = parsePhoneMsg(m.msg);
      if (msg && this.phones.get(n)?.here) this.onNav(n, msg.a);
    }
  }
}
