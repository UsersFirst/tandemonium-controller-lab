// ============================================================
// HANDOFF.JS: the games hub hands its phone controllers to a game (lab #174)
// ============================================================
//
// The hub (play.housetandem.com) holds a room on the House Tandem phone-pad relay
// (one host and phone controllers 1..8, see apps/overlay/src/js/blade-net.js). Phones
// that scanned the hub's QR are connected to it and move between games.
//
// When the TV opens a game that takes the hand-off, the hub goes to the game's page
// with the room in the URL fragment (never sent to a server):
//
//   https://game.example/#play=1.<code>.<host key>.<QR secret>
//
// The game reads it with takeHandoff() (which also removes it from the address bar),
// connects to the same room as its host with that key, and sends every phone that is
// still there the page to open: sendPhonesTo(). A game on the same relay (Energy Blade)
// can instead keep the room as its own. To come back, the game sends the TV to
// backToGamesUrl(room) and the phones to hubPhoneUrl(room).
//
// One file with no imports, so a game in another repo can vendor a copy. The copy in
// the lab's overlay (apps/overlay/src/js/play-handoff.js) is checked to be identical.
// ============================================================

export const HANDOFF_VERSION = 1;
export const PLAY_HUB = 'https://play.housetandem.com/';
export const PAD_RELAY = 'wss://tandemonium-remote.housetandem.com';

const CODE_RE = /^[A-Z2-9]{4,10}$/;
const SECRET_RE = /^[0-9a-f]{32}$/;
const PARAM = 'play';
/** As many phones as Tandem TV Party has players. */
const PHONES = [1, 2, 3, 4, 5, 6, 7, 8];

/** @typedef {{code: string, hostKey: string, shared: string}} HubRoom */

export const isHubRoom = (r) => !!r && CODE_RE.test(r.code) && SECRET_RE.test(r.hostKey) && SECRET_RE.test(r.shared);

/** The fragment that carries a room: `play=1.CODE.hostKey.shared` (no leading #). */
export function handoffFragment(room) {
  if (!isHubRoom(room)) throw new Error('Not a hub room');
  return `${PARAM}=${HANDOFF_VERSION}.${room.code}.${room.hostKey}.${room.shared}`;
}

/** Read a room from a location hash (`#play=…`, alone or among other `&` parts). */
export function parseHandoff(hash) {
  const h = String(hash || '').replace(/^#/, '');
  for (const part of h.split('&')) {
    const [k, v] = part.split('=');
    if (k !== PARAM || !v) continue;
    const [ver, code, hostKey, shared] = v.split('.');
    if (Number(ver) !== HANDOFF_VERSION) return null;
    const room = { code, hostKey, shared };
    return isHubRoom(room) ? room : null;
  }
  return null;
}

/** `url` with the room added to its fragment. */
export function withHandoff(url, room) {
  const u = new URL(url);
  const rest = u.hash.replace(/^#/, '').split('&').filter((p) => p && !p.startsWith(PARAM + '='));
  u.hash = [...rest, handoffFragment(room)].join('&');
  return u.toString();
}

/**
 * Take the room this page was opened with, if any, and remove it from the address bar
 * so it is not bookmarked, shared or kept in a reload.
 * @returns {HubRoom|null}
 */
export function takeHandoff(loc = globalThis.location, hist = globalThis.history) {
  const room = parseHandoff(loc?.hash);
  if (!room) return null;
  const rest = loc.hash.replace(/^#/, '').split('&').filter((p) => p && !p.startsWith(PARAM + '='));
  try { hist?.replaceState(hist.state, '', loc.pathname + loc.search + (rest.length ? '#' + rest.join('&') : '')); } catch { /* sandboxed */ }
  return room;
}

/** The hub page for the TV, holding the same room, so its phones come back to it. */
export function backToGamesUrl(room, hub = PLAY_HUB) { return withHandoff(hub, room); }

/** The hub's phone page for this room (the same link as the hub's QR). */
export function hubPhoneUrl(room, hub = PLAY_HUB) {
  const u = new URL('phone', hub);
  u.searchParams.set('code', room.code);
  u.hash = 'k=' + room.shared;
  return u.toString();
}

/** The hub's own addresses: production, and its staging and PR previews on workers.dev. */
export const isHubHost = (hostname) =>
  hostname === 'play.housetandem.com' || /^([a-z0-9-]+-)?play-hub-site(-staging)?\.pete-872\.workers\.dev$/.test(hostname);

/** The hub that opened this game (from document.referrer), else the live hub. Lets a staging hub get its phones back. */
export function hubFromReferrer(referrer) {
  try {
    const u = new URL(referrer);
    if (u.protocol === 'https:' && isHubHost(u.hostname)) return u.origin + '/';
  } catch { /* none */ }
  return PLAY_HUB;
}

/** A page a phone may be sent to: https on a House Tandem site or the hub (or the page's own origin, for previews). */
export function isAllowedPhoneUrl(url, ownOrigin = '') {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (ownOrigin && u.origin === ownOrigin) return true;
  return u.protocol === 'https:' && (u.hostname === 'housetandem.com' || u.hostname.endsWith('.housetandem.com') || isHubHost(u.hostname));
}

const sha256hex = async (text) => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
};
const randomSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * For a game on its own transport: connect to the hub's room as its host, send each
 * phone still there `{type:'go', url}`, close the room to the hub's phone links, and
 * disconnect. `phoneUrl(order, phoneControllerNumber)` gives the page for each phone,
 * in the order the relay reports them (0 first); return null to leave a phone where it is.
 * Resolves with the phone controller numbers that were sent somewhere.
 *
 * @param {HubRoom} room
 * @param {(order: number, n: number) => string|null|Promise<string|null>} phoneUrl
 * @param {{relay?: string, settleMs?: number, timeoutMs?: number, WebSocketImpl?: typeof WebSocket}} [opts]
 */
export function sendPhonesTo(room, phoneUrl, { relay = PAD_RELAY, settleMs = 500, timeoutMs = 6000, WebSocketImpl = globalThis.WebSocket } = {}) {
  return new Promise((resolve) => {
    if (!isHubRoom(room)) { resolve([]); return; }
    const u = new URL('/pad', relay);
    u.searchParams.set('code', room.code);
    u.searchParams.set('role', 'host');
    u.searchParams.set('k', room.hostKey);
    const ws = new WebSocketImpl(u.toString());
    const phones = [];
    let done = false;
    const finish = (sent) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(() => { try { ws.close(1000); } catch { /* closed */ } }, 300);
      resolve(sent);
    };
    const timer = setTimeout(() => finish([]), timeoutMs);
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data === 'pong') return;
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'phone-controller-joined') {
        const n = Number(m.phoneController);
        if (PHONES.includes(n) && !phones.includes(n)) phones.push(n);
      } else if (m.type === 'relay') {
        // The relay names the phones already here right after this.
        setTimeout(async () => {
          const sent = [];
          for (const [order, n] of phones.entries()) {
            const url = await phoneUrl(order, n);
            if (!url) continue;
            ws.send(JSON.stringify({ type: 'to-phone-controller', phoneController: n, msg: { type: 'go', url } }));
            sent.push(n);
          }
          // The hub's QR and the phones' own keys no longer open this room.
          for (const n of PHONES) {
            const qrKeyHash = await sha256hex(randomSecret());
            ws.send(JSON.stringify({ type: 'phone-controller-key', phoneController: n, qrKeyHash, phoneControllerKeyHash: null }));
          }
          finish(sent);
        }, settleMs);
      }
    };
    ws.onerror = () => { /* onclose follows */ };
    ws.onclose = () => finish([]);
  });
}
