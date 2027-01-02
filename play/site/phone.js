// The phone page: a phone as controller for the games hub (lab #174). Opened from the
// hub's QR. A D-pad, OK and Back move the TV's focus and open games; when the TV opens a
// game that takes the hand-off, the game sends this page where to go next.
import { PHONE_NUMBERS, NAV_ACTIONS, socketUrl } from './hub-net.js';
import { isAllowedPhoneUrl } from './handoff.js';

const $ = (id) => document.getElementById(id);
const ui = { status: $('status'), who: $('who'), focus: $('focus'), msg: $('msg'), pad: $('pad') };

const url = new URL(location.href);
const code = (url.searchParams.get('code') || '').toUpperCase();
const shared = (/(?:^#|&)k=([0-9a-f]{32})/.exec(location.hash) || [])[1] || null;
/** A game sends its phones back together, each with a number to try first. */
const first = Number((/&n=([1-8])(?:&|$)/.exec(location.hash) || [])[1]) || 1;
const store = `play.pad.${code}`;
const S = { ws: null, n: 0, retry: 0, hostHere: false, stopped: false };

function setStatus(text, kind = '') { ui.status.textContent = text; ui.status.className = kind; }

function ownKey() {
  try {
    const v = JSON.parse(sessionStorage.getItem(store) || 'null');
    if (v && PHONE_NUMBERS.includes(v.n) && /^[0-9a-f]{32}$/.test(v.key)) return v;
  } catch { /* none */ }
  return null;
}

function attempts() {
  const list = [];
  const own = ownKey();
  if (own) list.push(own);
  if (shared) for (const n of [...PHONE_NUMBERS.slice(first - 1), ...PHONE_NUMBERS.slice(0, first - 1)]) list.push({ n, key: shared });
  return list;
}

function connect() {
  if (S.stopped) return;
  if (!/^[A-Z2-9]{4,10}$/.test(code)) { setStatus('This link is not complete. Scan the QR on the TV again.', 'bad'); return; }
  const list = attempts();
  if (!list.length) { setStatus('This link has no key. Scan the QR on the TV again.', 'bad'); return; }
  setStatus(S.retry ? 'Reconnecting…' : 'Connecting…');
  tryNext(list, 0);
}

function tryNext(list, i) {
  if (S.stopped) return;
  if (i >= list.length) {
    setStatus('Not connected', 'bad');
    ui.msg.textContent = 'The TV did not let this phone in. Eight phones may be connected already, or the QR changed: scan it again.';
    S.retry++;
    setTimeout(connect, Math.min(15000, 1000 * 2 ** Math.min(S.retry, 4)));
    return;
  }
  const { n, key } = list[i];
  const ws = new WebSocket(socketUrl(code, `phone-controller-${n}`, key));
  let opened = false;
  let ping = 0;
  ws.onopen = () => {
    opened = true;
    S.ws = ws; S.n = n; S.retry = 0;
    ui.msg.textContent = '';
    ping = setInterval(() => { try { ws.send('ping'); } catch { /* closing */ } }, 5000);
  };
  ws.onmessage = (e) => onMessage(e.data);
  ws.onclose = () => {
    clearInterval(ping);
    if (!opened) { tryNext(list, i + 1); return; }
    if (S.ws === ws) S.ws = null;
    S.hostHere = false;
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
  if (!m) return;
  switch (m.type) {
    case 'waiting': S.hostHere = false; setStatus('Waiting for the TV…'); break;
    case 'host-ready': S.hostHere = true; setStatus('Connected', 'ok'); break;
    case 'host-left': S.hostHere = false; setStatus('The TV left. Waiting for it…'); break;
    case 'key':
      if (/^[0-9a-f]{32}$/.test(m.k)) try { sessionStorage.setItem(store, JSON.stringify({ n: S.n, key: m.k })); } catch { /* private mode */ }
      break;
    case 'hub':
      S.hostHere = true;
      setStatus('Connected', 'ok');
      ui.who.textContent = `Phone ${Number(m.phone) || S.n}`;
      if (typeof m.color === 'string' && /^#[0-9a-f]{6}$/i.test(m.color)) document.documentElement.style.setProperty('--me', m.color);
      if (typeof m.focus === 'string') ui.focus.textContent = m.focus;
      ui.msg.textContent = '';
      break;
    case 'opening':
      ui.focus.textContent = String(m.name || '');
      ui.msg.textContent = m.stays
        ? 'Opening on the TV. Keep using this phone: the arrows move around the game, Back comes back here.'
        : m.handoff
        ? 'Opening on the TV. The phones the game uses follow in a moment; any others stay here.'
        : 'Open on the TV now. This game has its own way to connect a phone: follow the TV.';
      break;
    case 'go':
      if (isAllowedPhoneUrl(m.url, location.origin)) {
        S.stopped = true;
        setStatus('Opening…', 'ok');
        try { S.ws?.close(1000); } catch { /* closed */ }
        location.href = m.url;
      }
      break;
    default:
  }
  render();
}

function render() {
  document.body.classList.toggle('live', !!(S.ws && S.hostHere));
}

function send(a) {
  if (!NAV_ACTIONS.includes(a) || !S.ws || S.ws.readyState !== 1) return;
  S.ws.send(JSON.stringify({ type: 'nav', a }));
  if (navigator.vibrate) try { navigator.vibrate(12); } catch { /* not allowed */ }
}

ui.pad.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  e.preventDefault();
  b.classList.add('held');
  send(b.dataset.a);
});
for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) {
  ui.pad.addEventListener(ev, (e) => e.target.closest?.('[data-a]')?.classList.remove('held'));
}
// A phone with a keyboard (or a desktop test): the same keys as the TV.
addEventListener('keydown', (e) => {
  const a = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'ok', Escape: 'back' }[e.key];
  if (a) { e.preventDefault(); send(a); }
});

connect();
