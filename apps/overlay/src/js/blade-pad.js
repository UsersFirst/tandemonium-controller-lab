// ============================================================
// BLADE-PAD.JS — a phone as an energy-blade controller (lab #165)
// ============================================================
//
// Opened from the QR on the blade page. Joins the room on the phone-pad relay
// (see blade-net.js for how a phone gets in, and the frame), then sends the blade's aim
// and whether it is lit, 50 times a second.
//
//   Touch:  hold a finger on the pad to light; where it is aims the blade.
//   Motion: hold to light; tilt the phone like a steering wheel to swing left
//           and right, tip it to swing up and down, relative to "straight
//           ahead" (set once; the button sets it again).

import {
  COLORS, cssColor, RELAY_SEATS, SEND_MS, encodeFrame, parsePadLink, socketUrl, isSecret,
} from './blade-net.js';
import { phoneQuat, motionAim, pointerAim } from './blade-motion.js';

const $ = (id) => document.getElementById(id);
const ui = {
  status: $('status'), color: $('color'), seg: $('input-seg'), ahead: $('ahead'),
  pad: $('pad'), big: $('pad-big'), small: $('pad-small'), dot: $('dot'), msg: $('msg'),
};

const link = parsePadLink(location.href);
const store = link ? `blade.pad.${link.code}` : '';
const S = {
  ws: null,
  seat: 0,
  key: null,            // this phone's own key for its seat, once the game gave one
  hostHere: false,
  player: 0,
  stopped: false,       // full, or the link is broken: don't redial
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
};

function setStatus(text, kind = '') {
  ui.status.textContent = text;
  ui.status.className = kind;
}

// ── Joining ──

function loadKey() {
  try {
    const v = JSON.parse(sessionStorage.getItem(store) || 'null');
    if (v && RELAY_SEATS.includes(v.seat) && isSecret(v.key)) return v;
  } catch { /* none */ }
  return null;
}

/** The attempts in order: our own seat and key first, then the QR on each seat. */
function attempts() {
  const list = [];
  const own = loadKey();
  if (own) list.push({ seat: own.seat, key: own.key });
  if (link.secret) for (const seat of RELAY_SEATS) list.push({ seat, key: link.secret });
  return list;
}

function join() {
  if (S.stopped) return;
  const list = attempts();
  if (!list.length) { stop('This link has no key. Scan the QR on the game screen again.'); return; }
  setStatus(S.retry ? 'Reconnecting…' : 'Connecting…');
  tryNext(list, 0);
}

function tryNext(list, i) {
  if (S.stopped) return;
  if (i >= list.length) {
    // Every seat refused: full, or the game made a new QR. Try again later.
    setStatus('Not joined', 'bad');
    ui.msg.textContent = 'The game did not let this phone in. It may be full, or its QR changed: scan it again.';
    S.retry++;
    setTimeout(join, Math.min(15000, 1000 * 2 ** Math.min(S.retry, 4)));
    return;
  }
  const { seat, key } = list[i];
  const ws = new WebSocket(socketUrl(link.code, `pad-${seat}`, key));
  ws.binaryType = 'arraybuffer';
  let opened = false;
  let ping = 0;
  ws.onopen = () => {
    opened = true;
    S.ws = ws;
    S.seat = seat;
    S.retry = 0;
    ui.msg.textContent = '';
    ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 5000);
  };
  ws.onmessage = (e) => onMessage(e.data);
  ws.onclose = () => {
    clearInterval(ping);
    if (!opened) { tryNext(list, i + 1); return; }
    if (S.ws === ws) S.ws = null;
    S.hostHere = false;
    if (S.stopped) return;
    setStatus('Reconnecting…', 'bad');
    S.retry++;
    setTimeout(join, Math.min(8000, 400 * 2 ** Math.min(S.retry, 4)));
  };
  ws.onerror = () => { /* onclose follows */ };
}

function onMessage(data) {
  if (typeof data !== 'string' || data === 'pong') return;
  let m;
  try { m = JSON.parse(data); } catch { return; }
  switch (m.type) {
    case 'waiting': S.hostHere = false; setStatus('Waiting for the game…'); break;
    case 'host-ready': S.hostHere = true; setStatus(S.player ? `Player ${S.player}` : 'Connected', 'ok'); break;
    case 'host-left': S.hostHere = false; setStatus('The game screen left. Waiting…', 'bad'); break;
    case 'key':
      if (isSecret(m.k)) try { sessionStorage.setItem(store, JSON.stringify({ seat: S.seat, key: m.k })); } catch { /* private mode */ }
      break;
    case 'welcome':
      S.player = Number(m.player) || 0;
      if (!S.colorChosen && Number.isInteger(m.color) && COLORS[m.color]) setColor(m.color);
      setStatus(`Player ${S.player}`, 'ok');
      break;
    case 'hit':
      try { navigator.vibrate?.(25); } catch { /* not allowed */ }
      break;
    case 'full':
      stop('The game already has four players.');
      break;
  }
}

function stop(text) {
  S.stopped = true;
  try { S.ws?.close(1000); } catch { /* closed */ }
  setStatus('Not joined', 'bad');
  ui.msg.textContent = text;
}

// ── Sending ──

setInterval(() => {
  const ws = S.ws;
  if (!ws || ws.readyState !== 1 || !S.hostHere) return;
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
  const motion = S.mode === 'motion';
  ui.ahead.hidden = !motion;
  if (!motion) {
    ui.big.textContent = 'Hold to light';
    ui.small.textContent = 'Hold a finger here to light your blade. Drag to swing it.';
  } else if (!S.motion.q) {
    ui.big.textContent = 'Waiting for motion…';
    ui.small.textContent = 'Allow motion access if your phone asks.';
  } else if (!S.motion.ahead) {
    ui.big.textContent = 'Point at the screen';
    ui.small.textContent = 'Hold the phone the way you will play, point it at the game screen, and tap “Set straight ahead”.';
  } else {
    ui.big.textContent = 'Hold to light';
    ui.small.textContent = 'Tilt the phone like a steering wheel to swing left and right; tip it to swing up and down.';
  }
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

setColor(0);
if (S.mode === 'motion') {
  // Android needs no permission; iOS asks again from a tap on Motion.
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') S.mode = 'touch';
  else listenMotion();
}
renderMode();
if (!link) {
  S.stopped = true;
  setStatus('Not joined', 'bad');
  ui.msg.textContent = 'Open this page from the QR on the Energy Blade screen.';
} else {
  join();
}
