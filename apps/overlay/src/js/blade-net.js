// ============================================================
// BLADE-NET.JS — phones as energy-blade controllers (lab #165)
// ============================================================
//
// The blade page (the "host": a laptop or TV everyone watches) shows a QR. A
// phone that scans it opens blade-pad.html, which swings one blade. Up to four
// phone controllers, each on its own relay seat.
//
// Transport: the House Tandem phone-pad relay that Tandemonium's phone controller
// already uses (tandemonium/worker/pad-relay.js; one host and seats pad-1..pad-4
// per room code; frames from a phone are forwarded to the host unread, with the
// seat number in front). Moving that relay into the lab is lab #140 / #137;
// until then the blade dials the deployed one. Nothing in the frames below is
// Tandemonium's: the relay only checks their length (at most 64 bytes).
//
// "Seat" in this file is always the relay's word: its connection number 1..4
// for a phone (role pad-1..pad-4). It is not a player and not a
// PlayerControllerSlot; the relay's wire format (seat, allow, pair, pad-joined)
// is Tandemonium's and is used as deployed.
//
// Getting in (the relay's rules): the host takes the room with its own key, and
// registers SHA-256 of a secret per relay seat. The QR carries one shared secret in
// the link's #fragment (never sent to a server), so it opens every free seat;
// the phone tries the seats in order. When a phone takes a seat the host gives
// it a private key of its own and closes that seat to the QR, so a reload of
// the phone page gets its seat back and nobody else can take it.
//
// A phone that connects is an AVAILABLE phone controller: connected and listed,
// not a player. Pressing Join on the phone binds a PlayerControllerSlot to it
// (that makes its player); Leave unbinds the slot and the phone is Available
// again (docs/CONTROLLERS-AND-PLAYERS.md, "Phones are controllers").
//
// Phone → host, binary (the relay puts its seat number in front, so the host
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
// Host → phone (JSON, inside the relay's to-pad):
//   {type:'key', k}                    the phone's own key for its relay seat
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
export const RELAY_SEATS = [1, 2, 3, 4];    // the relay's seat numbers (its connections for phones)
export const SEND_MS = 20;              // 50 frames a second; the relay allows 90
export const STALE_MS = 1500;           // no frame for this long: the phone's blade goes out
export const BINDING_GRACE_MS = UNAVAILABLE_SLOT_KEPT_MS;  // an Unavailable controller (a phone that locked) keeps its relay seat, and its slot, this long (the lab apps' shared value)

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
const CONTROL_OPS = { join: 1, leave: 2 };

/** A control frame from the phone. @param {'join'|'leave'} op */
export function encodeControl(op) {
  if (!CONTROL_OPS[op]) throw new Error(`Unknown control: ${op}`);
  return new Uint8Array([CONTROL_FRAME, CONTROL_OPS[op]]);
}

/** @param {Uint8Array} buf @param {number} [offset] @returns {'join'|'leave'|null} */
export function decodeControl(buf, offset = 0) {
  if (!buf || buf.length < offset + CONTROL_BYTES || buf[offset] !== CONTROL_FRAME) return null;
  return Object.keys(CONTROL_OPS).find((k) => CONTROL_OPS[k] === buf[offset + 1]) || null;
}

/**
 * What the host got from a phone through the relay: the relay's seat number,
 * then the phone's frame.
 * @param {Uint8Array} bytes
 * @returns {{relaySeat: number, aim: ReturnType<typeof decodeFrame>}|{relaySeat: number, control: 'join'|'leave'}|null}
 */
export function decodeFromPhone(bytes) {
  if (!bytes || bytes.length < 2) return null;
  const relaySeat = bytes[0];
  if (!RELAY_SEATS.includes(relaySeat)) return null;
  const aim = decodeFrame(bytes, 1);
  if (aim) return { relaySeat, aim };
  const control = decodeControl(bytes, 1);
  return control ? { relaySeat, control } : null;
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
  u.searchParams.set('pad', code);
  u.hash = 'k=' + secret;
  return u.toString();
}

/** Read the link on the phone. @returns {{code: string, secret: string|null}|null} */
export function parsePadLink(href) {
  const u = new URL(href);
  const code = (u.searchParams.get('pad') || '').toUpperCase();
  if (!isCode(code)) return null;
  const m = /(?:^#|&)k=([0-9a-f]{32})/.exec(u.hash);
  return { code, secret: m ? m[1] : null };
}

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
 * Every callback's first argument is the relay's seat number for that phone.
 *
 *   const host = new PhoneHost({
 *     onConnected(relaySeat, { returning }),  // Available; returning: the same phone, back within the grace
 *     onDisconnected(relaySeat),              // Unavailable; its relay seat is kept for BINDING_GRACE_MS
 *     onGone(relaySeat),                      // the grace ran out (or the host closed): forget it
 *     onFrame(relaySeat, aim, t),             // an aim frame
 *     onControl(relaySeat, 'join' | 'leave'), // a press on the phone
 *   });
 *   host.connect(); host.link(pageUrl); host.send(relaySeat, msg); host.close();
 */
export class PhoneHost {
  constructor({ onConnected = () => {}, onDisconnected = () => {}, onGone = () => {}, onFrame = () => {}, onControl = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { onConnected, onDisconnected, onGone, onFrame, onControl, onStatus });
    /** By the relay's seat number. @type {Map<number, {state: 'here'|'away', since: number, lastSeq: number, lastAt: number}>} */
    this.relaySeats = new Map();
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
  link(page) { return this._room ? padLink(page, this._room.code, this._room.shared) : ''; }

  connect() {
    if (this._ws) return;
    this._room = this._room || this._loadRoom();
    this._setStatus(this._retry ? 'retrying' : 'connecting');
    const ws = new WebSocket(socketUrl(this._room.code, 'host', this._room.hostKey));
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
      for (const [seat, s] of this.relaySeats) if (s.state === 'here') { s.state = 'away'; s.since = performance.now(); this.onDisconnected(seat); }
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
    const seats = [...this.relaySeats.keys()];
    this.relaySeats.clear();
    for (const seat of seats) this.onGone(seat);
  }

  /** Send a JSON message to one phone (or to every phone, with relay seat 0). */
  send(relaySeat, msg) {
    if (!this._ws || this._ws.readyState !== 1) return;
    // `seat` is the relay's field name.
    this._ws.send(JSON.stringify(relaySeat ? { type: 'to-pad', seat: relaySeat, msg } : { type: 'to-pad', msg }));
  }

  /** A phone away longer than the grace is gone: its relay seat goes back to the QR. Call now and then. */
  tick(now = performance.now()) {
    for (const [seat, s] of this.relaySeats) {
      if (s.state === 'away' && now - s.since > BINDING_GRACE_MS) {
        this.relaySeats.delete(seat);
        this._allow(seat);
        this.onGone(seat);
      }
    }
  }

  _setStatus(s) { this.status = s; this.onStatus(s); }

  _raw(obj) { if (this._ws && this._ws.readyState === 1) this._ws.send(JSON.stringify(obj)); }

  /** Open a relay seat to the QR (this drops any phone key the seat had). */
  async _allow(seat) {
    this._raw({ type: 'allow', seat, hash: await sha256hex(this._room.shared) });
  }

  async _onMessage(data) {
    if (typeof data !== 'string') {
      const m = decodeFromPhone(new Uint8Array(data));
      const s = m && this.relaySeats.get(m.relaySeat);
      if (!s || s.state !== 'here') return;
      if (m.control) { this.onControl(m.relaySeat, m.control); return; }
      const f = m.aim;
      if (s.lastAt && !isNewerSeq(s.lastSeq, f.seq)) return;
      s.lastSeq = f.seq;
      s.lastAt = performance.now();
      this.onFrame(m.relaySeat, f, s.lastAt);
      return;
    }
    if (data === 'pong') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'relay') {
      // The phones already here are announced right after this; wait for
      // them, then open the other relay seats to the QR.
      this._timers.push(setTimeout(() => {
        for (const seat of RELAY_SEATS) if (!this.relaySeats.has(seat)) this._allow(seat);
      }, 400));
    } else if (m.type === 'pad-joined') {
      // The relay's word: a phone connected on this relay seat. It is an
      // Available phone controller now; nobody has joined the game yet.
      const seat = Number(m.seat);
      if (!RELAY_SEATS.includes(seat)) return;
      let had = this.relaySeats.get(seat);
      if (m.via === 'qr') {
        // It came in with the QR, so it is a phone we don't know: one we knew
        // on this relay seat is gone.
        if (had) { this.relaySeats.delete(seat); this.onGone(seat); had = null; }
        // Its own key, and the QR no longer opens this relay seat.
        const key = makeSecret();
        const [qr, phone] = await Promise.all([sha256hex(makeSecret()), sha256hex(key)]);
        this._raw({ type: 'pair', seat, qr, phone });
        this.send(seat, { type: 'key', k: key });
      }
      this.relaySeats.set(seat, { state: 'here', since: performance.now(), lastSeq: 0, lastAt: 0 });
      if (!had || had.state !== 'here') this.onConnected(seat, { returning: !!had });
    } else if (m.type === 'pad-left') {
      const seat = Number(m.seat);
      const s = this.relaySeats.get(seat);
      if (!s || s.state !== 'here') return;
      s.state = 'away';
      s.since = performance.now();
      this.onDisconnected(seat);
    }
  }
}
