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
// Phone → host: an 8-byte frame per tick (the host sees 9: seat first)
//   [0] u8  0x61         blade aim frame, layout 1
//   [1] u8  seq          wraps at 256
//   [2] i16 yaw × 10000  radians, little-endian
//   [4] i16 pitch × 10000
//   [6] u8  flags        bit0 lit, bit1 aim valid
//   [7] u8  colour index
// Host → phone (JSON): {type:'welcome', player, color}, {type:'key', k},
//   {type:'hit'}, {type:'full'}.
// Pure apart from PhoneHost (WebSocket, timers); no imports.
// ============================================================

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
export const BINDING_GRACE_MS = 30000;  // a phone that went away keeps its relay seat (and so its player) this long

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
 * The host side: holds the room, lets phones in, and keeps each relay seat's latest
 * aim. The game reads `seats` every frame and gets callbacks for changes.
 *
 *   const host = new PhoneHost({ onJoin(seat), onLeave(seat), onFrame(seat, frame, t) });
 *   host.connect(); host.link(pageUrl); host.send(seat, msg); host.close();
 */
export class PhoneHost {
  constructor({ onJoin = () => {}, onLeave = () => {}, onFrame = () => {}, onStatus = () => {}, canJoin = () => true } = {}) {
    Object.assign(this, { onJoin, onLeave, onFrame, onStatus, canJoin });
    /** @type {Map<number, {state: 'here'|'away', since: number, lastSeq: number, lastAt: number}>} */
    this.seats = new Map();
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
      for (const [seat, s] of this.seats) if (s.state === 'here') { s.state = 'away'; s.since = performance.now(); this.onLeave(seat); }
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
    for (const [seat, s] of this.seats) if (s.state === 'here') this.onLeave(seat);
    this.seats.clear();
  }

  /** Send a JSON message to one phone (or every phone with seat 0). */
  send(seat, msg) {
    if (!this._ws || this._ws.readyState !== 1) return;
    this._ws.send(JSON.stringify(seat ? { type: 'to-pad', seat, msg } : { type: 'to-pad', msg }));
  }

  /** Free seats go back to the QR; seats away too long are freed first. Call now and then. */
  tick(now = performance.now()) {
    for (const [seat, s] of this.seats) {
      if (s.state === 'away' && now - s.since > BINDING_GRACE_MS) { this.seats.delete(seat); this._allow(seat); }
    }
  }

  _setStatus(s) { this.status = s; this.onStatus(s); }

  _raw(obj) { if (this._ws && this._ws.readyState === 1) this._ws.send(JSON.stringify(obj)); }

  /** Open a seat to the QR (this drops any phone key the seat had). */
  async _allow(seat) {
    this._raw({ type: 'allow', seat, hash: await sha256hex(this._room.shared) });
  }

  async _onMessage(data) {
    if (typeof data !== 'string') {
      const bytes = new Uint8Array(data);
      const seat = bytes[0];
      const f = decodeFrame(bytes, 1);
      const s = this.seats.get(seat);
      if (!f || !s || s.state !== 'here') return;
      if (s.lastAt && !isNewerSeq(s.lastSeq, f.seq)) return;
      s.lastSeq = f.seq;
      s.lastAt = performance.now();
      this.onFrame(seat, f, s.lastAt);
      return;
    }
    if (data === 'pong') return;
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (m.type === 'relay') {
      // The phones already here are announced right after this; wait for
      // them, then open the other seats to the QR.
      this._timers.push(setTimeout(() => {
        for (const seat of RELAY_SEATS) if (!this.seats.has(seat)) this._allow(seat);
      }, 400));
    } else if (m.type === 'pad-joined') {
      const seat = Number(m.seat);
      if (!RELAY_SEATS.includes(seat)) return;
      if (m.via === 'qr') {
        if (!this.canJoin(seat)) {
          this.send(seat, { type: 'full' });
          this._allow(seat);   // drops it
          return;
        }
        // Its own key, and the QR no longer opens this seat.
        const key = makeSecret();
        const [qr, phone] = await Promise.all([sha256hex(makeSecret()), sha256hex(key)]);
        this._raw({ type: 'pair', seat, qr, phone });
        this.send(seat, { type: 'key', k: key });
      }
      const had = this.seats.get(seat);
      this.seats.set(seat, { state: 'here', since: performance.now(), lastSeq: 0, lastAt: 0 });
      if (!had || had.state !== 'here') this.onJoin(seat);
    } else if (m.type === 'pad-left') {
      const seat = Number(m.seat);
      const s = this.seats.get(seat);
      if (!s || s.state !== 'here') return;
      s.state = 'away';
      s.since = performance.now();
      this.onLeave(seat);
    }
  }
}
