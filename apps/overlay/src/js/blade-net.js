// ============================================================
// BLADE-NET.JS — phones as energy-blade controllers (lab #165)
// ============================================================
//
// The blade page (the "host": a laptop or TV everyone watches) shows a QR. A
// phone that scans it opens blade-pad.html, which swings one blade. Up to four
// phone controllers, each with its own number on the relay.
//
// Transport: the House Tandem phone-pad relay that Tandemonium's phone controller
// already uses (tandemonium/worker/pad-relay.js; one host and phone controllers
// 1..4 per room code, roles phone-controller-1..phone-controller-4; frames from
// a phone are forwarded to the host unread, with the phone controller's number
// in front). Moving that relay into the lab is lab #140 / #137; until then the
// blade dials the deployed one, so this file and that Worker deploy together
// (lab #188). Nothing in the frames below is Tandemonium's: the relay only
// checks their length (at most 64 bytes).
//
// A phone controller's number (1..4) is the relay's connection number for that
// phone. It is not a player and not a PlayerControllerSlot.
//
// Getting in (the relay's rules): the host takes the room with its own key, and
// registers SHA-256 of a key per phone controller number
// ({type:'phone-controller-key', phoneController, qrKeyHash, phoneControllerKeyHash}).
// The QR carries one shared secret in the link's #fragment (never sent to a
// server), so it opens every free number; the phone tries the numbers in
// order. When a phone takes a number the host gives it a private key of its
// own and closes that number to the QR, so a reload of the phone page gets its
// number back and nobody else can take it.
//
// A phone that connects is an AVAILABLE phone controller: connected and listed,
// not a player. Pressing Join on the phone binds a PlayerControllerSlot to it
// (that makes its player); Leave unbinds the slot and the phone is Available
// again (docs/CONTROLLERS-AND-PLAYERS.md, "Phones are controllers").
//
// Phone → host, binary (the relay puts the phone controller's number in front, so the host
// sees one byte more). The first byte is the frame type:
//   Aim, 8 bytes, every tick while its player is in the game
//     [0] u8  0x61         blade aim frame, layout 1
//     [1] u8  seq          wraps at 256
//     [2] i16 yaw × 10000  radians, little-endian
//     [4] i16 pitch × 10000
//     [6] u8  flags        bit0 lit, bit1 aim valid
//     [7] u8  colour index
//   Control, 2 bytes, on a press
//     [0] u8  0x62         blade control frame, layout 1
//     [1] u8  1 join (bind a slot to this phone controller) · 2 leave (unbind it)
// Host → phone (JSON, inside the relay's to-phone-controller):
//   {type:'key', k}                    the phone's own key for its number on the relay
//   {type:'available', full}           connected and not a player; full: the game has four
//   {type:'welcome', player, color}    its slot is bound: it is Player n
//   {type:'full'}                      Join refused: the game has four players
//   {type:'hit'}                       its blade hit a target (buzz)
// Pure apart from PhoneHost (WebSocket, timers); its one import is a constant.
// ============================================================

import { UNAVAILABLE_SLOT_KEPT_MS } from './slot-grace.js';

export const RELAY = 'wss://tandemonium-remote.housetandem.com';
export const MAX_PLAYERS = 4;

/** Blade colours (the page and the phone show the same names). */
export const COLORS = [
  { name: 'Cyan', hex: 0x3fe0ff },
  { name: 'Amber', hex: 0xffa526 },
  { name: 'Magenta', hex: 0xff4fd8 },
  { name: 'Lime', hex: 0x8dff4a },
  { name: 'Violet', hex: 0x9b7bff },
  { name: 'White', hex: 0xeef3ff },
];
export const cssColor = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
export const BLADE_FRAME = 0x61;
export const FRAME_BYTES = 8;
export const PHONE_CONTROLLER_NUMBERS = [1, 2, 3, 4];    // the relay's phone controller numbers (its connections for phones)
export const SEND_MS = 20;              // 50 frames a second; the relay allows 90
export const STALE_MS = 1500;           // no frame for this long: the phone's blade goes out
export const BINDING_GRACE_MS = UNAVAILABLE_SLOT_KEPT_MS;  // an Unavailable controller (a phone that locked) keeps its phone controller number, and its slot, this long (the lab apps' shared value)

/** @param {{seq:number, yaw:number, pitch:number, lit:boolean, valid:boolean, color:number}} f */
export function encodeFrame(f) {
  const buf = new Uint8Array(FRAME_BYTES);
  const dv = new DataView(buf.buffer);
  const q = (v) => Math.max(-32767, Math.min(32767, Math.round((Number.isFinite(v) ? v : 0) * 10000)));
  buf[0] = BLADE_FRAME;
  buf[1] = f.seq & 0xff;
  dv.setInt16(2, q(f.yaw), true);
  dv.setInt16(4, q(f.pitch), true);
  buf[6] = (f.lit ? 1 : 0) | (f.valid ? 2 : 0);
  buf[7] = f.color & 0xff;
  return buf;
}

/** @param {Uint8Array} buf @param {number} [offset] */
export function decodeFrame(buf, offset = 0) {
  if (!buf || buf.length < offset + FRAME_BYTES || buf[offset] !== BLADE_FRAME) return null;
  const dv = new DataView(buf.buffer, buf.byteOffset + offset, FRAME_BYTES);
  const flags = buf[offset + 6];
  return {
    seq: buf[offset + 1],
    yaw: dv.getInt16(2, true) / 10000,
    pitch: dv.getInt16(4, true) / 10000,
    lit: !!(flags & 1),
    valid: !!(flags & 2),
    color: buf[offset + 7],
  };
}

export const CONTROL_FRAME = 0x62;
export const CONTROL_BYTES = 2;
// join/leave: the player's slot. up…ok/back: the phone's Menu moving the TV's focus.
// earned: the phone's player unlocked an achievement (the screen says so to everyone).
// games: back to House Tandem Games (only when the TV came from the games hub).
const CONTROL_OPS = { join: 1, leave: 2, up: 3, down: 4, left: 5, right: 6, ok: 7, back: 8, games: 9, earned: 10 };
export const MENU_OPS = ['up', 'down', 'left', 'right', 'ok', 'back', 'games'];

/** A control frame from the phone. @param {'join'|'leave'|'up'|'down'|'left'|'right'|'ok'|'back'|'games'|'earned'} op */
export function encodeControl(op) {
  if (!CONTROL_OPS[op]) throw new Error(`Unknown control: ${op}`);
  return new Uint8Array([CONTROL_FRAME, CONTROL_OPS[op]]);
}

/** @param {Uint8Array} buf @param {number} [offset] @returns {string|null} one of CONTROL_OPS */
export function decodeControl(buf, offset = 0) {
  if (!buf || buf.length < offset + CONTROL_BYTES || buf[offset] !== CONTROL_FRAME) return null;
  return Object.keys(CONTROL_OPS).find((k) => CONTROL_OPS[k] === buf[offset + 1]) || null;
}

/**
 * What the host got from a phone through the relay: the relay's phone controller number,
 * then the phone's frame.
 * @param {Uint8Array} bytes
 * @returns {{phoneControllerNumber: number, aim: ReturnType<typeof decodeFrame>}|{phoneControllerNumber: number, control: string}|null}
 */
export function decodeFromPhone(bytes) {
  if (!bytes || bytes.length < 2) return null;
  const phoneControllerNumber = bytes[0];
  if (!PHONE_CONTROLLER_NUMBERS.includes(phoneControllerNumber)) return null;
  const aim = decodeFrame(bytes, 1);
  if (aim) return { phoneControllerNumber, aim };
  const control = decodeControl(bytes, 1);
  return control ? { phoneControllerNumber, control } : null;
}

/** Is `seq` newer than `last` (u8, wrapping)? */
export function isNewerSeq(last, seq) {
  const d = (seq - last + 256) & 0xff;
  return d !== 0 && d < 128;
}

// Codes leave out 0/O/1/I/L, so they survive being read aloud.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeCode(len = 6) {
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(len))) s += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return s;
}
/** 128 random bits as hex. */
export function makeSecret() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
export const isCode = (c) => typeof c === 'string' && /^[A-Z2-9]{4,10}$/.test(c);
export const isSecret = (s) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);

/** The link in the QR. `page` is blade-pad.html's address. */
export function padLink(page, code, secret) {
  const u = new URL(page);
  u.search = '';
  u.searchParams.set('code', code);
  u.hash = 'k=' + secret;
  return u.toString();
}

/** Read the link on the phone. @returns {{code: string, secret: string|null}|null} */
export function parsePadLink(href) {
  const u = new URL(href);
  const code = (u.searchParams.get('code') || '').toUpperCase();
  if (!isCode(code)) return null;
  const m = /(?:^#|&)k=([0-9a-f]{32})/.exec(u.hash);
  return { code, secret: m ? m[1] : null };
}

/** The relay's roles: the game screen, and one per phone controller number. */
export const HOST_ROLE = 'host';
export const phoneControllerRole = (n) => `phone-controller-${n}`;

/** The relay WebSocket address for one role. */
export function socketUrl(code, role, key) {
  const u = new URL('/pad', RELAY);
  u.searchParams.set('code', code);
  u.searchParams.set('role', role);
  if (key) u.searchParams.set('k', key);
  return u.toString();
}

/**
 * The host side: holds the room, lets phones in, and says when a phone
 * controller connects, disconnects, is gone for good, aims or presses.
 * It knows nothing about players: the game decides what a Join press does.
 * Every callback's first argument is the relay's phone controller number for that phone.
 *
 *   const host = new PhoneHost({
 *     onConnected(phoneControllerNumber, { returning }),  // Available; returning: the same phone, back within the grace
 *     onDisconnected(phoneControllerNumber),              // Unavailable; its phone controller number is kept for BINDING_GRACE_MS
 *     onGone(phoneControllerNumber),                      // the grace ran out (or the host closed): forget it
 *     onFrame(phoneControllerNumber, aim, t),             // an aim frame
 *     onControl(phoneControllerNumber, op),               // a press on the phone: join, leave, or a Menu op
 *   });
 *   host.connect(); host.link(pageUrl); host.send(phoneControllerNumber, msg); host.close();
 */
export class PhoneHost {
  constructor({ onConnected = () => {}, onDisconnected = () => {}, onGone = () => {}, onFrame = () => {}, onControl = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { onConnected, onDisconnected, onGone, onFrame, onControl, onStatus });
    /** By the relay's phone controller number. @type {Map<number, {state: 'here'|'away', since: number, lastSeq: number, lastAt: number}>} */
    this.phoneControllers = new Map();
    this.status = 'closed';   // closed | connecting | open | retrying
    this._ws = null;
    this._retry = 0;
    this._timers = [];
    this._room = null;
  }

  /** The room (code, host key, shared QR secret), kept for this tab so a reload keeps it. */
  _loadRoom() {
    try {
      const r = JSON.parse(sessionStorage.getItem('blade.room') || 'null');
      if (r && isCode(r.code) && isSecret(r.hostKey) && isSecret(r.shared)) return r;
    } catch { /* none */ }
    const r = { code: makeCode(), hostKey: makeSecret(), shared: makeSecret() };
    try { sessionStorage.setItem('blade.room', JSON.stringify(r)); } catch { /* private mode */ }
    return r;
  }

  get code() { return this._room?.code || ''; }
  /** The room ({code, hostKey, shared}), for handing it back to the games hub. */
  get room() { return this._room; }

  /**
   * Send every connected phone to another page (the games hub's hand-off, play-handoff.js)
   * and open their phone controller numbers to the QR again, so they can come back with it.
   */
  async sendPhonesTo(url) {
    for (const [n, s] of [...this.phoneControllers]) {
      if (s.state !== 'here') continue;
      this.send(n, { type: 'go', url });
      this.phoneControllers.delete(n);
      await this._openToQr(n);
      this.onGone(n);
    }
  }
  link(page) { return this._room ? padLink(page, this._room.code, this._room.shared) : ''; }

  connect() {
    if (this._ws) return;
    this._room = this._room || this._loadRoom();
    this._setStatus(this._retry ? 'retrying' : 'connecting');
    const ws = new WebSocket(socketUrl(this._room.code, HOST_ROLE, this._room.hostKey));
    ws.binaryType = 'arraybuffer';
    this._ws = ws;
    let ping = 0;
    ws.onopen = () => {
      this._retry = 0;
      this._setStatus('open');
      ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 5000);
    };
    ws.onmessage = (e) => this._onMessage(e.data);
    ws.onclose = () => {
      clearInterval(ping);
      if (this._ws !== ws) return;
      this._ws = null;
      if (this.status === 'closed') return;
      // Every phone is away until the relay says otherwise.
      for (const [n, s] of this.phoneControllers) if (s.state === 'here') { s.state = 'away'; s.since = performance.now(); this.onDisconnected(n); }
      this._retry++;
      this._setStatus('retrying');
      const wait = Math.min(15000, 600 * 2 ** Math.min(this._retry, 5));
      this._timers.push(setTimeout(() => this.connect(), wait));
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  close() {
    this._setStatus('closed');
    for (const t of this._timers) clearTimeout(t);
    this._timers = [];
    const ws = this._ws;
    this._ws = null;
    try { ws?.close(1000); } catch { /* closed */ }
    const numbers = [...this.phoneControllers.keys()];
    this.phoneControllers.clear();
    for (const n of numbers) this.onGone(n);
  }

  /** Send a JSON message to one phone (or to every phone, with phone controller number 0). */
  send(phoneControllerNumber, msg) {
    if (!this._ws || this._ws.readyState !== 1) return;
    this._ws.send(JSON.stringify(phoneControllerNumber ? { type: 'to-phone-controller', phoneController: phoneControllerNumber, msg } : { type: 'to-phone-controller', msg }));
  }

  /** A phone away longer than the grace is gone: its phone controller number goes back to the QR. Call now and then. */
  tick(now = performance.now()) {
    for (const [n, s] of this.phoneControllers) {
      if (s.state === 'away' && now - s.since > BINDING_GRACE_MS) {
        this.phoneControllers.delete(n);
        this._openToQr(n);
        this.onGone(n);
      }
    }
  }

  _setStatus(s) { this.status = s; this.onStatus(s); }

  _raw(obj) { if (this._ws && this._ws.readyState === 1) this._ws.send(JSON.stringify(obj)); }

  /** Open a phone controller number to the QR (this drops any key a phone had for it). */
  async _openToQr(n) {
    this._raw({ type: 'phone-controller-key', phoneController: n, qrKeyHash: await sha256hex(this._room.shared), phoneControllerKeyHash: null });
  }

  async _onMessage(data) {
    if (typeof data !== 'string') {
      const m = decodeFromPhone(new Uint8Array(data));
      const s = m && this.phoneControllers.get(m.phoneControllerNumber);
      if (!s || s.state !== 'here') return;
      if (m.control) { this.onControl(m.phoneControllerNumber, m.control); return; }
      const f = m.aim;
      if (s.lastAt && !isNewerSeq(s.lastSeq, f.seq)) return;
      s.lastSeq = f.seq;
      s.lastAt = performance.now();
      this.onFrame(m.phoneControllerNumber, f, s.lastAt);
      return;
    }
    if (data === 'pong') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'relay') {
      // The phones already here are announced right after this; wait for
      // them, then open the other phone controller numbers to the QR.
      this._timers.push(setTimeout(() => {
        for (const n of PHONE_CONTROLLER_NUMBERS) if (!this.phoneControllers.has(n)) this._openToQr(n);
      }, 400));
    } else if (m.type === 'phone-controller-joined') {
      // A phone connected with this phone controller number. It is an
      // Available phone controller now; nobody has joined the game yet.
      const n = Number(m.phoneController);
      if (!PHONE_CONTROLLER_NUMBERS.includes(n)) return;
      let had = this.phoneControllers.get(n);
      if (m.via === 'qr-key') {
        // It came in with the QR, so it is a phone we don't know: one we knew
        // on this phone controller number is gone.
        if (had) { this.phoneControllers.delete(n); this.onGone(n); had = null; }
        // Its own key, and the QR no longer opens this phone controller number.
        const key = makeSecret();
        const [qrKeyHash, phoneControllerKeyHash] = await Promise.all([sha256hex(makeSecret()), sha256hex(key)]);
        this._raw({ type: 'phone-controller-key', phoneController: n, qrKeyHash, phoneControllerKeyHash });
        this.send(n, { type: 'key', k: key });
      }
      this.phoneControllers.set(n, { state: 'here', since: performance.now(), lastSeq: 0, lastAt: 0 });
      if (!had || had.state !== 'here') this.onConnected(n, { returning: !!had });
    } else if (m.type === 'phone-controller-left') {
      const n = Number(m.phoneController);
      const s = this.phoneControllers.get(n);
      if (!s || s.state !== 'here') return;
      s.state = 'away';
      s.since = performance.now();
      this.onDisconnected(n);
    }
  }
}
