import { PARTY, PARTY_GAMES, WORKSHOP, CARNIVAL, FULL_GAMES, GAMES } from './games.js';
import { DISCORD, STEAM, ITCH, PENCIL, TV_PARTY } from './icons.js';
import { nextTile, keyAction, padActions } from './nav.js';
import { HubHost, loadRoom, COLORS } from './hub-net.js';
import { takeHandoff, withHandoff } from './handoff.js';
import qrcode from './vendor/qrcode-generator.js';

// House Tandem analytics (js/ht-analytics.js): counts only, never room codes or keys.
const track = (name, props = {}) => window.HT?.track(`play_hub_${name}`, props);
const inputsSeen = new Set();
/** The first time each kind of input moves the hub on this page. */
function noteInput(input) {
  if (inputsSeen.has(input)) return;
  inputsSeen.add(input);
  track('input', { input });
}

const grid = document.getElementById('games');
const ui = {
  phones: document.getElementById('phones'),
  qr: document.getElementById('phone-qr'),
  code: document.getElementById('phone-code'),
  panel: document.getElementById('phone-panel'),
  state: document.getElementById('phone-state'),
};

// A phone (or a narrow window) opens an address; a TV or a laptop shows it as a QR code.
const small = matchMedia('(max-width: 600px)');

const el = (tag, cls, html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
/** A tile that opens something. The words are ours (games.js), never anything from outside. */
function tile(g, cls, html) {
  const a = el('a', `tile ${cls}`, html);
  a.href = g.url;
  a.dataset.game = g.id;
  a.addEventListener('click', (e) => { e.preventDefault(); noteInput('pointer'); openGame(g, 'pointer'); });
  a.addEventListener('focus', () => tellPhonesFocus());
  return a;
}
const words = (g, extra = '') => `<span class="body"><span class="name">${g.label || g.name}</span><span class="blurb">${g.blurb}</span>${extra}</span>`;
function group(id, title, sub, list) {
  const s = el('section', 'group', `<div class="head"><h2 id="${id}-title">${title}</h2><p>${sub}</p></div>`);
  s.setAttribute('aria-labelledby', `${id}-title`);
  const row = el('div', `row ${id}`);
  row.append(...list);
  s.append(row);
  return s;
}

const cast = ['winston', 'victoria', 'robo-pete', 'mabry'].map((n) => `<img src="images/${n}.jpg" alt="" width="220" height="220">`).join('');
const partyBox = el('section', 'party');
partyBox.setAttribute('aria-label', PARTY.name);
partyBox.append(
  tile(PARTY, 'party-main', `<span class="cast">${cast}</span><span class="body">${TV_PARTY}<span class="blurb">${PARTY.blurb}</span></span>`),
  ...PARTY_GAMES.map((g) => tile(g, `pgame ${g.kind}`, `<span class="glyph" aria-hidden="true">${g.glyph}</span>${words(g)}`)),
  tile(PARTY, 'send', 'Send to your TV'),
  tile(WORKSHOP, 'workshop', `${PENCIL}${words(WORKSHOP)}`),
);

const carnival = CARNIVAL.map((g) => {
  const a = tile(g, 'wide', `<span class="art" aria-hidden="true">${g.glyph}</span>${words(g, g.note ? `<span class="note">${g.note}</span>` : '')}`);
  a.style.setProperty('--hue', g.hue);
  return a;
});
const full = FULL_GAMES.map((g) => {
  const html = `<span class="art"><img src="images/${g.id}.jpg" alt=""></span>${words(g, `<span class="${g.soon ? 'soon' : 'action'}">${g.soon || g.action}</span>`)}`;
  return g.soon ? el('div', 'tile wide closed', html) : tile(g, 'wide', html);
});
// On a phone the Workshop is a card of its own under the party: it's made for the phone in your hand (Pete, 2027-01-02).
const workshopCard = tile(WORKSHOP, 'workshop-phone', `${PENCIL}${words(WORKSHOP, '<span class="note">Right here on your phone</span>')}<span class="go" aria-hidden="true">›</span>`);
grid.append(
  partyBox,
  workshopCard,
  group('carnival', 'Tandem Carnival', `Play here, or with friends as <b>${DISCORD}Discord Activities</b>`, carnival),
  group('full', 'Full games', `Coming to <b>${STEAM}Steam</b> and <b>${ITCH}itch.io</b>`, full),
);

// Only what shows: Send to your TV is for phones.
const allTiles = [...grid.querySelectorAll('a.tile')];
let tiles = [];
const findTiles = () => { tiles = allTiles.filter((t) => t.offsetParent !== null); };
findTiles();
addEventListener('resize', findTiles);
const current = () => Math.max(0, tiles.indexOf(document.activeElement));
const focusedGame = () => GAMES.find((g) => g.id === tiles[current()]?.dataset.game);
const rects = () => tiles.map((t) => {
  const r = t.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
});

function act(action, input) {
  if (!tiles.length) return;
  noteInput(input);
  if (qr.open) { actInQr(action); return; }
  if (!tiles.includes(document.activeElement)) { tiles[0].focus(); return; }
  if (action === 'ok') { openGame(focusedGame(), input); return; }
  if (action === 'back') return; // the hub is the top level: nothing to go back to
  const to = nextTile(rects(), current(), action);
  tiles[to].focus();
  tiles[to].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

addEventListener('keydown', (e) => {
  const action = keyAction(e.key);
  if (!action) return;
  e.preventDefault();
  act(action, 'keyboard');
});

// Gamepads: poll only while one is connected.
const held = new Map();
let polling = false;
function poll() {
  const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
  if (!pads.length) { polling = false; return; }
  for (const pad of pads) {
    const r = padActions(pad, held.get(pad.index) || new Set());
    held.set(pad.index, r.held);
    r.pressed.forEach((a) => act(a, 'gamepad'));
  }
  requestAnimationFrame(poll);
}
addEventListener('gamepadconnected', () => {
  if (!polling) { polling = true; requestAnimationFrame(poll); }
});

// ── Phones as controllers ──
// A room on the phone-pad relay for this tab (kept across a reload, or handed back by a game).
const handedBack = takeHandoff();
const room = loadRoom(handedBack);
let opening = false;
let phonesBefore = new Set();

const host = new HubHost(room, {
  onPhones: (list) => {
    renderPhones(list);
    for (const n of list) {
      helloPhone(n);
      if (!phonesBefore.has(n)) track('phone_joined', { phone: n, phones: list.length });
    }
    phonesBefore = new Set(list);
  },
  onNav: (n, a) => { if (!opening) act(a, 'phone'); },
  onStatus: (s) => { ui.state.textContent = s === 'open' ? '' : s === 'retrying' ? 'Reconnecting…' : 'Connecting…'; },
});

function helloPhone(n) {
  host.send(n, { type: 'hub', phone: n, color: COLORS[n - 1], focus: focusedGame()?.name || '' });
}
function tellPhonesFocus() {
  for (const n of host.connected()) helloPhone(n);
}

function renderPhones(list) {
  ui.phones.textContent = '';
  for (const n of list) {
    const s = document.createElement('span');
    s.className = 'phone-chip';
    s.style.setProperty('--c', COLORS[n - 1]);
    s.textContent = `Phone ${n}`;
    ui.phones.appendChild(s);
  }
  ui.panel.classList.toggle('has-phones', list.length > 0);
}

function renderQr() {
  const link = host.phoneLink(location.href);
  const q = qrcode(0, 'M');
  q.addData(link);
  q.make();
  ui.qr.src = q.createDataURL(6, 2);
  ui.code.textContent = `${location.host}/phone · ${room.code}`;
}

// ── An address as a QR code: the Workshop and the store ──
const qr = document.getElementById('qr');
const qrOpen = document.getElementById('qr-open');
const qrClose = document.getElementById('qr-close');
let qrGame = null;
function qrImage(link, cell) {
  const q = qrcode(0, 'M');
  q.addData(link);
  q.make();
  return q.createDataURL(cell, cell * 2);
}
function showQr(g, input) {
  qrGame = g;
  document.getElementById('qr-code').src = qrImage(g.qr.url, 8);
  document.getElementById('qr-code').alt = `QR code: ${g.qr.title}`;
  document.getElementById('qr-title').textContent = g.qr.title;
  document.getElementById('qr-text').textContent = g.qr.text;
  document.getElementById('qr-how').textContent = `Scan with your phone's camera${g.qr.address ? `, or go to ${g.qr.address}` : ''}.`;
  qrOpen.href = g.url;
  track('qr', { game_id: g.id, input: input || null });
  qr.showModal();
  qrClose.focus();
  host.send(0, { type: 'opening', name: g.name, handoff: true, stays: true });
}
function actInQr(action) {
  if (action === 'back') qr.close();
  else if (action === 'ok') (document.activeElement === qrOpen ? qrOpen : qrClose).click();
  else if (action === 'right' || action === 'down') qrOpen.focus();
  else qrClose.focus();
}
qrClose.onclick = () => qr.close();
qrOpen.addEventListener('click', () => storeClick(qrGame));
qr.addEventListener('close', () => { tiles.find((t) => t.dataset.game === qrGame?.id)?.focus(); tellPhonesFocus(); });
/** A press that goes to the store counts with the websites' other wishlist clicks. */
const storeClick = (g) => { if (g?.store) window.HT?.track('wishlist_click', { placement: 'play_site', target: g.store }); };

/** Open a game on this screen; phones follow if the game takes the hand-off. */
function openGame(g, input) {
  if (!g || opening) return;
  if (g.qr && !small.matches) { showQr(g, input); return; }
  storeClick(g);
  opening = true;
  const phones = host.connected();
  const handoff = g.handoff === 'always' || (!!g.handoff && phones.length > 0);
  track('game_open', { game_id: g.id, input: input || null, phones: phones.length, handoff });
  host.send(0, { type: 'opening', name: g.name, handoff, stays: handoff && g.handoff === 'stay' });
  const go = () => {
    host.close();
    location.href = handoff ? withHandoff(g.url, room) : g.url;
  };
  // Let the 'opening' message (and the analytics event) leave before the page goes.
  setTimeout(go, phones.length || window.HT ? 150 : 0);
}

// Back from a game (browser Back restores this page from the cache): take the room again.
addEventListener('pageshow', (e) => {
  if (e.persisted) { opening = false; host.connect(); track('return', { from: 'back' }); }
});

renderQr();
host.connect();
if (handedBack) track('return', { from: 'game' });
wireOptOut();

// Opt-out is per site (localStorage), so housetandem.com's switch can't reach this page.
function wireOptOut() {
  const btn = document.getElementById('ht-optout');
  const status = document.getElementById('ht-optout-status');
  if (!window.HT || !btn) return;
  if (navigator.globalPrivacyControl === true) {
    status.textContent = "Your browser's Global Privacy Control signal keeps analytics off.";
    return;
  }
  const show = () => {
    const off = window.HT.isOptedOut();
    btn.textContent = off ? 'Turn analytics back on' : 'Turn off analytics';
    status.textContent = off ? 'Analytics are off in this browser.' : '';
  };
  btn.hidden = false;
  btn.onclick = () => { if (window.HT.isOptedOut()) window.HT.optIn(); else window.HT.optOut(); show(); };
  show();
}

// Start with the first game focused, so a remote or pad works without a click. (A phone is touched.)
if (!small.matches) tiles[0]?.focus({ preventScroll: true });
