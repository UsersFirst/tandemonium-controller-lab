import { GAMES } from './games.js';
import { nextTile, keyAction, padActions } from './nav.js';
import { HubHost, loadRoom, COLORS } from './hub-net.js';
import { takeHandoff, withHandoff } from './handoff.js';
import qrcode from './vendor/qrcode-generator.js';

const grid = document.getElementById('games');
const ui = {
  phones: document.getElementById('phones'),
  qr: document.getElementById('phone-qr'),
  code: document.getElementById('phone-code'),
  panel: document.getElementById('phone-panel'),
  state: document.getElementById('phone-state'),
};

for (const g of GAMES) {
  const a = document.createElement('a');
  a.className = 'tile';
  a.href = g.url;
  a.dataset.game = g.id;
  a.style.setProperty('--hue', g.hue);
  a.innerHTML = `
    <span class="art" aria-hidden="true"><span class="glyph"></span></span>
    <span class="body">
      <span class="name"></span>
      <span class="blurb"></span>
      <span class="plays"></span>
    </span>`;
  a.querySelector('.glyph').textContent = g.glyph;
  a.querySelector('.name').textContent = g.name;
  a.querySelector('.blurb').textContent = g.blurb;
  const plays = a.querySelector('.plays');
  for (const p of g.plays) {
    const s = document.createElement('span');
    s.className = 'chip';
    s.textContent = p;
    plays.appendChild(s);
  }
  a.addEventListener('click', (e) => { e.preventDefault(); openGame(g); });
  a.addEventListener('focus', () => tellPhonesFocus());
  grid.appendChild(a);
}

const tiles = [...grid.querySelectorAll('.tile')];
const current = () => Math.max(0, tiles.indexOf(document.activeElement));
const focusedGame = () => GAMES[current()];
const rects = () => tiles.map((t) => {
  const r = t.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
});

function act(action) {
  if (!tiles.length) return;
  if (!tiles.includes(document.activeElement)) { tiles[0].focus(); return; }
  if (action === 'ok') { openGame(focusedGame()); return; }
  if (action === 'back') return; // the hub is the top level: nothing to go back to
  const to = nextTile(rects(), current(), action);
  tiles[to].focus();
  tiles[to].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

addEventListener('keydown', (e) => {
  const action = keyAction(e.key);
  if (!action) return;
  e.preventDefault();
  act(action);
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
    r.pressed.forEach(act);
  }
  requestAnimationFrame(poll);
}
addEventListener('gamepadconnected', () => {
  if (!polling) { polling = true; requestAnimationFrame(poll); }
});

// ── Phones as controllers ──
// A room on the phone-pad relay for this tab (kept across a reload, or handed back by a game).
const room = loadRoom(takeHandoff());
let opening = false;

const host = new HubHost(room, {
  onPhones: (list) => { renderPhones(list); for (const n of list) helloPhone(n); },
  onNav: (n, a) => { if (!opening) act(a); },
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
  const qr = qrcode(0, 'M');
  qr.addData(link);
  qr.make();
  ui.qr.src = qr.createDataURL(6, 2);
  ui.code.textContent = `${location.host}/phone · ${room.code}`;
}

/** Open a game on this screen; phones follow if the game takes the hand-off. */
function openGame(g) {
  if (!g || opening) return;
  opening = true;
  const phones = host.connected();
  host.send(0, { type: 'opening', name: g.name, handoff: !!g.handoff && phones.length > 0 });
  const go = () => {
    host.close();
    location.href = g.handoff && phones.length ? withHandoff(g.url, room) : g.url;
  };
  // Let the 'opening' message leave before the socket closes.
  if (phones.length) setTimeout(go, 150); else go();
}

// Back from a game (browser Back restores this page from the cache): take the room again.
addEventListener('pageshow', (e) => {
  if (e.persisted) { opening = false; host.connect(); }
});

renderQr();
host.connect();

// Start with the first game focused, so a remote or pad works without a click.
tiles[0]?.focus({ preventScroll: true });
