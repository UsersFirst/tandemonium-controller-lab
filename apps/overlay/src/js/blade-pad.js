// ============================================================
// BLADE-PAD.JS — a phone as an energy-blade controller (lab #165)
// ============================================================
//
// Opened from the QR on the blade page. It connects to the room on the
// phone-pad relay (see blade-net.js for how a phone gets in, and the frames).
// Connected, this phone is an AVAILABLE phone controller: the game lists it,
// and it is not a player yet. One press on Join binds a PlayerControllerSlot to
// it (it becomes Player n) and, in Motion, sets straight ahead from the way the
// phone points at that moment. Then it sends the blade's aim and whether it is
// lit, 50 times a second. Leave unbinds the slot: Available again.
//
//   Touch:  hold a finger on the pad to light; where it is aims the blade.
//   Motion: hold to light; tilt the phone like a steering wheel to swing left
//           and right, tip it to swing up and down, relative to "straight
//           ahead" (set by Join; the small button sets it again).
//
// Touch or Motion is chosen before Join: on an iPhone the motion permission
// prompt only opens from a tap, and that tap is the Motion button.

import {
  COLORS, cssColor, PHONE_CONTROLLER_NUMBERS, SEND_MS, encodeFrame, encodeControl, parsePadLink, socketUrl, phoneControllerRole, isSecret,
} from './blade-net.js';
import { phoneQuat, motionAim, pointerAim } from './blade-motion.js';
import { isAllowedPhoneUrl } from './play-handoff.js';
import { createAccount, toast } from './blade-account.js';
import { readReport } from './blade-runs.js';

const $ = (id) => document.getElementById(id);
const ui = {
  status: $('status'), color: $('color'), seg: $('input-seg'), ahead: $('ahead'),
  pad: $('pad'), big: $('pad-big'), small: $('pad-small'), dot: $('dot'), msg: $('msg'),
  join: $('join'), joinBig: $('join-big'), joinSmall: $('join-small'), leave: $('leave'),
  menuBtn: $('menu-btn'), menu: $('menu'), menuFocus: $('menu-focus'), menuGames: $('menu-games'), menuDone: $('menu-done'),
};
const JOIN_RETRY_MS = 2000;

const link = parsePadLink(location.href);
const store = link ? `blade.pad.${link.code}` : '';
// Signing in leaves this page and comes back without the QR's key: keep it for this tab.
if (link) {
  try {
    if (link.secret) sessionStorage.setItem(`${store}.qr`, link.secret);
    else if (isSecret(sessionStorage.getItem(`${store}.qr`))) link.secret = sessionStorage.getItem(`${store}.qr`);
  } catch { /* private mode */ }
}
const S = {
  ws: null,
  phoneControllerNumber: 0,         // the relay's phone controller number for this phone's connection
  hostHere: false,
  // This phone controller's place in the game:
  //   'available'  connected, not a player
  //   'asking'     Join pressed; waiting for the game's answer
  //   'slotted'    its slot is bound: it is Player `player`
  //   'leaving'    Leave pressed; waiting for the game to say Available
  slot: 'available',
  askedAt: 0,
  full: false,          // the game said it has four players
  player: 0,
  stopped: false,       // the link is broken: don't redial
  retry: 0,
  seq: 0,
  color: 0,
  colorChosen: false,   // the player picked a colour: keep it over the game's suggestion
  mode: localStorage.getItem('blade.pad.input') === 'motion' ? 'motion' : 'touch',
  lit: false,
  fingers: new Set(),
  aim: { yaw: 0, pitch: 0 },
  aimValid: false,
  motion: { q: null, ahead: null, listening: false },
  menu: false,          // the Menu D-pad is showing instead of Join / the play pad
  hub: false,           // the game screen came from House Tandem Games: offer "← Games"
};

const account = createAccount({ box: $('account'), busy: () => S.slot === 'slotted' && S.lit });

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind;
}

// ── Joining ──

function loadKey() {
  try {
    const v = JSON.parse(sessionStorage.getItem(store) || 'null');
    // Stored as { seat, key }: `seat` is this phone controller's number on the relay. The name is
    // the one first stored; a tab that was open before a deploy still has it (lab #188).
    if (v && PHONE_CONTROLLER_NUMBERS.includes(v.seat) && isSecret(v.key)) return { n: v.seat, key: v.key };
  } catch { /* none */ }
  return null;
}

/** The attempts in order: our own phone controller number and key first, then the QR on each phone controller number. */
function attempts() {
  const list = [];
  const own = loadKey();
  if (own) list.push(own);
  if (link.secret) for (const n of PHONE_CONTROLLER_NUMBERS) list.push({ n, key: link.secret });
  return list;
}

function connect() {
  if (S.stopped) return;
  const list = attempts();
  if (!list.length) { stop('This link has no key. Scan the QR on the game screen again.'); return; }
  render();
  setStatus(S.retry ? 'Reconnecting…' : 'Connecting…');
  tryNext(list, 0);
}

function tryNext(list, i) {
  if (S.stopped) return;
  if (i >= list.length) {
    // Every phone controller number refused: four phones are connected, or the game made a new QR. Try again later.
    setStatus('Not connected', 'bad');
    ui.msg.textContent = 'The game did not let this phone connect. Four phones may be connected already, or its QR changed: scan it again.';
    S.retry++;
    render();
    setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(S.retry, 4)));
    return;
  }
  const { n, key } = list[i];
  const ws = new WebSocket(socketUrl(link.code, phoneControllerRole(n), key));
  ws.binaryType = 'arraybuffer';
  let opened = false;
  let ping = 0;
  ws.onopen = () => {
    opened = true;
    S.ws = ws;
    S.phoneControllerNumber = n;
    S.retry = 0;
    ui.msg.textContent = '';
    render();
    ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 5000);
  };
  ws.onmessage = (e) => onMessage(e.data);
  ws.onclose = () => {
    clearInterval(ping);
    if (!opened) { tryNext(list, i + 1); return; }
    if (S.ws === ws) S.ws = null;
    S.hostHere = false;
    setLit(false);
    render();
    if (S.stopped) return;
    setStatus('Reconnecting…', 'bad');
    S.retry++;
    setTimeout(connect, Math.min(8000, 400 * 2 ** Math.min(S.retry, 4)));
  };
  ws.onerror = () => { /* onclose follows */ };
}

function onMessage(data) {
  if (typeof data !== 'string' || data === 'pong') return;
  let m;
  try { m = JSON.parse(data); } catch { return; }
  switch (m.type) {
    // From the relay:
    case 'waiting': S.hostHere = false; setStatus('Waiting for the game…'); break;
    case 'host-ready': S.hostHere = true; showStatus(); break;
    case 'host-left': S.hostHere = false; setLit(false); setStatus('The game screen left. Waiting…', 'bad'); break;
    // From the game:
    case 'key':
      // We came in with the QR, so the game sees a phone controller it doesn't know.
      if (isSecret(m.k)) try { sessionStorage.setItem(store, JSON.stringify({ seat: S.phoneControllerNumber, key: m.k })); } catch { /* private mode */ }
      S.slot = 'available';
      S.player = 0;
      break;
    case 'available':
      // The game has us as an Available phone controller.
      S.hostHere = true;
      S.hub = !!m.hub;
      S.full = !!m.full;
      S.player = 0;
      if (S.slot === 'slotted' || S.slot === 'asking') {
        // We joined and the game doesn't know (its page was reloaded): ask again, no new press.
        S.slot = 'asking';
        sendControl('join');
      } else {
        S.slot = 'available';
      }
      showStatus();
      break;
    case 'welcome':
      // Our slot is bound: we are Player n.
      S.hostHere = true;
      S.player = Number(m.player) || 0;
      S.hub = !!m.hub;
      if (!S.colorChosen && Number.isInteger(m.color) && COLORS[m.color]) setColor(m.color);
      if (S.slot === 'leaving') { sendControl('leave'); break; }   // the Leave press didn't arrive: send it again
      S.slot = 'slotted';
      S.full = false;
      ui.msg.textContent = '';
      showStatus();
      break;
    case 'menu-focus':
      ui.menuFocus.textContent = typeof m.label === 'string' && m.label ? m.label.slice(0, 40) : 'Press an arrow';
      break;
    case 'run': {
      const run = readReport(m);
      if (run) account.report(run).then((earned) => {
        for (const a of earned) toast(a.icon, 'Achievement unlocked', a.name);
        if (earned.length) sendControl('earned');
      });
      break;
    }
    case 'hit':
      account.playing();
      try { navigator.vibrate?.(25); } catch { /* not allowed */ }
      break;
    case 'go':
      // The TV went back to House Tandem Games: follow it (play-handoff.js).
      if (isAllowedPhoneUrl(m.url, location.origin)) {
        S.stopped = true;
        try { S.ws?.close(1000); } catch { /* closed */ }
        location.href = m.url;
      }
      break;
    case 'full':
      // Join refused. We stay connected and Available.
      S.slot = 'available';
      S.full = true;
      showStatus();
      break;
  }
  render();
}

function showStatus() {
  if (!S.hostHere) return;
  if (S.slot === 'slotted' && S.player) setStatus(`Player ${S.player}`, 'ok');
  else setStatus('Phone controller connected', 'ok');
}

function sendControl(op) {
  const ws = S.ws;
  if (op === 'join') S.askedAt = performance.now();
  if (!ws || ws.readyState !== 1) return;
  try { ws.send(encodeControl(op)); } catch { /* closing */ }
}

function stop(text) {
  S.stopped = true;
  try { S.ws?.close(1000); } catch { /* closed */ }
  setStatus('Not connected', 'bad');
  ui.msg.textContent = text;
  render();
}

// ── Join and Leave ──

/**
 * The one press: bind a slot to this phone controller, and in Motion take the
 * way the phone points now as straight ahead.
 */
ui.join.addEventListener('click', () => {
  if (!S.hostHere || S.slot === 'asking') return;
  if (S.mode === 'motion') {
    if (!S.motion.q) { ui.msg.textContent = 'No motion data yet.'; return; }
    S.motion.ahead = { ...S.motion.q };
    S.aimValid = false;
  }
  ui.msg.textContent = '';
  S.slot = 'asking';
  S.full = false;
  sendControl('join');
  wakeLock();
  render();
});

ui.leave.addEventListener('click', () => {
  if (S.slot !== 'slotted') return;
  S.slot = 'leaving';
  S.player = 0;
  S.fingers.clear();
  setLit(false);
  ui.dot.hidden = true;
  sendControl('leave');
  showStatus();
  render();
});

// A Join press that got no answer (the game was reconnecting) is sent again.
setInterval(() => {
  if (S.slot === 'asking' && S.hostHere && performance.now() - S.askedAt > JOIN_RETRY_MS) sendControl('join');
}, 500);

/** Join button or play pad, and what the Join button says. */
function render() {
  const slotted = S.slot === 'slotted';
  const motion = S.mode === 'motion';
  ui.menu.hidden = !S.menu;
  ui.menuBtn.classList.toggle('on', S.menu);
  ui.menuGames.hidden = !S.hub;
  ui.pad.hidden = !slotted || S.menu;
  ui.join.hidden = slotted || S.menu;
  ui.leave.hidden = !slotted;
  $('account').classList.toggle('away', slotted || S.menu);   // room for the pad while playing
  ui.ahead.hidden = !(slotted && motion);
  let big, small = '', can = false;
  if (S.stopped || !S.ws) { big = S.stopped ? 'Not connected' : 'Connecting…'; }
  else if (!S.hostHere) { big = 'Waiting for the game…'; }
  else if (S.slot === 'asking') { big = 'Joining…'; }
  else if (motion && !S.motion.q) { big = 'Waiting for motion…'; small = 'Allow motion access if your phone asks.'; }
  else if (motion) { big = 'Point at the screen and press Join'; small = 'Hold the phone the way you will play. Where it points now becomes straight ahead.'; can = true; }
  else { big = 'Join'; small = 'Then hold a finger on the pad to light your blade, and drag to swing it.'; can = true; }
  if (can && S.full) small = 'The game has four players. Press Join when one of them leaves.';
  ui.joinBig.textContent = big;
  ui.joinSmall.textContent = small;
  ui.join.disabled = !can;
  // The play pad.
  if (!motion) {
    ui.big.textContent = 'Hold to light';
    ui.small.textContent = 'Hold a finger here to light your blade. Drag to swing it.';
  } else if (!S.motion.q) {
    ui.big.textContent = 'Waiting for motion…';
    ui.small.textContent = 'Allow motion access if your phone asks.';
  } else if (!S.motion.ahead) {
    // Motion chosen after joining: Join didn't set straight ahead.
    ui.big.textContent = 'Point at the screen';
    ui.small.textContent = 'Hold the phone the way you will play, point it at the game screen, and tap “Set straight ahead”.';
  } else {
    ui.big.textContent = 'Hold to light';
    ui.small.textContent = 'Tilt the phone like a steering wheel to swing left and right; tip it to swing up and down.';
  }
}

// ── Menu: the phone's D-pad moves the focus on the TV ──

function setMenu(on) {
  S.menu = on;
  if (on) { S.fingers.clear(); setLit(false); ui.dot.hidden = true; }
  else sendControl('back');   // the TV lets go of its focus
  render();
}
ui.menuBtn.addEventListener('click', () => setMenu(!S.menu));
ui.menuDone.addEventListener('click', () => setMenu(false));
ui.menu.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-op]');
  if (!b) return;
  e.preventDefault();
  b.classList.add('held');
  setTimeout(() => b.classList.remove('held'), 120);
  sendControl(b.dataset.op);
  try { navigator.vibrate?.(12); } catch { /* not allowed */ }
});

// ── Sending ──

setInterval(() => {
  const ws = S.ws;
  if (!ws || ws.readyState !== 1 || !S.hostHere || S.slot !== 'slotted') return;   // only a slotted controller plays
  if (S.mode === 'motion' && S.motion.q && S.motion.ahead) {
    S.aim = motionAim(S.motion.q, S.motion.ahead);
    S.aimValid = true;
  }
  S.seq = (S.seq + 1) & 0xff;
  ws.send(encodeFrame({ seq: S.seq, yaw: S.aim.yaw, pitch: S.aim.pitch, lit: S.lit, valid: S.aimValid, color: S.color }));
}, SEND_MS);

// ── Pad: hold to light, and in Touch mode where the finger is aims ──

function aimFromPointer(e) {
  if (S.mode !== 'touch') return;
  const r = ui.pad.getBoundingClientRect();
  const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
  const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
  S.aim = pointerAim(x, y, true);
  S.aimValid = true;
  ui.dot.hidden = false;
  ui.dot.style.left = `${x * 100}%`;
  ui.dot.style.top = `${y * 100}%`;
}
function setLit(on) {
  S.lit = on;
  ui.pad.classList.toggle('lit', on);
}
ui.pad.addEventListener('pointerdown', (e) => {
  if (S.slot !== 'slotted') return;
  S.fingers.add(e.pointerId);
  try { ui.pad.setPointerCapture(e.pointerId); } catch { /* fine */ }
  aimFromPointer(e);
  setLit(true);
  wakeLock();
});
ui.pad.addEventListener('pointermove', (e) => { if (S.fingers.has(e.pointerId)) aimFromPointer(e); });
const lift = (e) => {
  S.fingers.delete(e.pointerId);
  if (!S.fingers.size) { setLit(false); ui.dot.hidden = true; }
};
ui.pad.addEventListener('pointerup', lift);
ui.pad.addEventListener('pointercancel', lift);
ui.pad.addEventListener('contextmenu', (e) => e.preventDefault());

// ── Colour ──

function setColor(i) {
  S.color = (i + COLORS.length) % COLORS.length;
  const c = COLORS[S.color];
  ui.color.querySelector('span').textContent = c.name;
  ui.color.querySelector('i').style.background = cssColor(c.hex);
  document.documentElement.style.setProperty('--_blade', cssColor(c.hex));
}
ui.color.addEventListener('click', () => { S.colorChosen = true; setColor(S.color + 1); });

// ── Touch or Motion ──

function renderMode() {
  for (const b of ui.seg.querySelectorAll('button')) b.classList.toggle('on', b.dataset.mode === S.mode);
  render();
}

/** From a tap, so iOS can show its motion permission prompt. */
function setMode(mode) {
  if (mode === 'motion') {
    const ask = typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function'
      ? DeviceOrientationEvent.requestPermission() : Promise.resolve('granted');
    ask.then((state) => {
      if (state !== 'granted') { ui.msg.textContent = 'Motion access was not allowed, so Touch stays on.'; return; }
      listenMotion();
      S.mode = 'motion';
      ui.msg.textContent = '';
      S.motion.ahead = null;
      S.aimValid = false;
      try { localStorage.setItem('blade.pad.input', 'motion'); } catch { /* private mode */ }
      renderMode();
    }).catch(() => { ui.msg.textContent = 'Motion is not available here, so Touch stays on.'; });
    return;
  }
  S.mode = 'touch';
  try { localStorage.setItem('blade.pad.input', 'touch'); } catch { /* private mode */ }
  renderMode();
}
for (const b of ui.seg.querySelectorAll('button')) b.addEventListener('click', () => setMode(b.dataset.mode));

function listenMotion() {
  if (S.motion.listening) return;
  S.motion.listening = true;
  window.addEventListener('deviceorientation', (e) => {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    const angle = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : (window.orientation || 0);
    const first = !S.motion.q;
    S.motion.q = phoneQuat(e.alpha, e.beta, e.gamma, angle);
    if (first) renderMode();
  });
}
ui.ahead.addEventListener('click', () => {
  if (!S.motion.q) { ui.msg.textContent = 'No motion data yet.'; return; }
  S.motion.ahead = { ...S.motion.q };
  ui.msg.textContent = '';
  renderMode();
});

// ── Keep the screen on while playing ──

let lock = null;
async function wakeLock() {
  if (lock || !navigator.wakeLock) return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
  } catch { /* not allowed now */ }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lit) wakeLock(); });

// ── Boot ──

account.start();
setColor(0);
if (S.mode === 'motion') {
  // Android needs no permission; iOS asks again from a tap on Motion.
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') S.mode = 'touch';
  else listenMotion();
}
renderMode();
if (!link) {
  S.stopped = true;
  setStatus('Not connected', 'bad');
  ui.msg.textContent = 'Open this page from the QR on the Carnival Saber screen.';
  render();
} else {
  connect();
}
