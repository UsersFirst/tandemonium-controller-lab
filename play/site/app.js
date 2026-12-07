import { GAMES } from './games.js';
import { nextTile, keyAction, padActions } from './nav.js';

const grid = document.getElementById('games');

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
  grid.appendChild(a);
}

const tiles = [...grid.querySelectorAll('.tile')];
const current = () => Math.max(0, tiles.indexOf(document.activeElement));
const rects = () => tiles.map((t) => {
  const r = t.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
});

function act(action) {
  if (!tiles.length) return;
  if (!tiles.includes(document.activeElement)) { tiles[0].focus(); return; }
  if (action === 'ok') { document.activeElement.click(); return; }
  if (action === 'back') return; // the hub is the top level: nothing to go back to
  const to = nextTile(rects(), current(), action);
  tiles[to].focus();
  tiles[to].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

addEventListener('keydown', (e) => {
  const action = keyAction(e.key);
  if (!action) return;
  // Enter on a focused link already opens it; let the browser do that.
  if (action === 'ok' && e.key === 'Enter' && tiles.includes(document.activeElement)) return;
  e.preventDefault();
  act(action);
});

// Gamepads: poll only while one is connected.
let held = new Map();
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
  document.body.classList.add('has-pad');
  if (!polling) { polling = true; requestAnimationFrame(poll); }
});

// Start with the first game focused, so a remote or pad works without a click.
tiles[0]?.focus({ preventScroll: true });
