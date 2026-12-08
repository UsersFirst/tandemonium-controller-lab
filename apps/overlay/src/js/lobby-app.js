// ============================================================
// LOBBY-APP.JS — Player navigator (versus / co-op / solo)
// ============================================================
//
// A controller-driven "player select" built on the controller-core
// ControllerManager (docs/CONTROLLERS-AND-PLAYERS.md). The manager makes
// players and binds and unbinds their PlayerControllerSlots; this screen
// follows its events:
//   - press any button   → 'player-controller-slot-bound'   → the player has joined
//   - hold PS/Home 2s    → 'player-controller-slot-unbound' → the player has left
//   - the controller becomes Unavailable → the slot is kept for 30 s
//     (UNAVAILABLE_SLOT_KEPT_MS, shared with the other lab apps) and its
//     card says "Reconnecting…"; back in time, the same player plays on with
//     no press; if not, the slot is unbound → the player has left
// The places are the lab's teams: a joined player is in a team (the lab's
// placement rule picks it), and its place is its order there (this screen
// calls order 0 and 1 First and Second). Each mode sets the teams
// (configureTeams); ◀▶ and ▲▼ move a player (movePlayerToTeam). When every
// place is taken, a controller's press makes no player: it stays Available.
// On top of that we add mode selection, a join→ready gate, and per-controller
// lightbar + rumble feedback (DualSense today).
// Host (lab #196): the first player to join leads; only the host's controller
// drives the mode menu (the lobby screen stays per player), and the host prompt
// (<uf-host-prompt>) shows when the host's controller has been Unavailable for
// 10 s or the host left.
//
// This is the seam that will become Tandemonium's real lobby. Fixing any
// WebHID quirk belongs in packages/core, which flows here (workspace) and
// into the game (sync-controller-core).
// ============================================================

import { ControllerManager, ControllerRegistry, MAX_CONTROLLERS } from '@usersfirst/controller-core';
// The UI kit (uf-flow / uf-step / uf-button / uf-player-controller / uf-chip).
// Importing registers the elements; lobby.html links tokens.css. Screen state
// lives in <uf-flow>, places are <uf-player-controller> elements driven from
// the manager's teams, buttons are <uf-button>.
import { UfControllerGlyph, confirmLabelFor } from '@usersfirst/ui';
import { UNAVAILABLE_SLOT_KEPT_MS } from './slot-grace.js';

// The teams limit the players (set per mode below); the slot limit is the
// shared ceiling, so it never refuses first.
const manager = new ControllerManager({
  maxPlayerControllerSlots: MAX_CONTROLLERS,
  // The mode screen starts as the first mode, Ride together: 1 team of 2.
  maxTeams: 1,
  maxPlayersPerTeam: 2,
  // A slot whose controller is Unavailable is kept for a while (its player keeps
  // its place, shown "Reconnecting…"), then unbound and the place is free.
  unbindPlayerControllerSlotAfterUnavailableMs: UNAVAILABLE_SLOT_KEPT_MS,
});
window.__manager = manager;

// This app's words for the controller lists: a player in a team, and one past
// the mode's limits.
const ROSTER_LABELS = { slots: 'places', positioned: 'IN A TEAM', beyondLimit: 'WATCHING' };

/**
 * Tell the main-process HID picker what we already hold, so a device prompt
 * grants a controller we do NOT have. Cheap; call right before prompting.
 */
function publishHeldHidDevices() {
  const api = window.electronAPI;
  if (!api || typeof api.setHeldHidDevices !== 'function') return;
  try { api.setHeldHidDevices(manager.heldHidDescriptors()); } catch { /* not fatal */ }
}

const $ = (id) => document.getElementById(id);

// ── teams per mode ──
// The lab's teams are the places (docs/CONTROLLERS-AND-PLAYERS.md, *Team*): a
// player's place is its team and its order in it. This screen only sets how
// many teams there are and how many players each holds, per mode, the way
// Tandemonium will:
//   together  1 team × 2   (one tandem: First and Second)
//   versus    2 teams × 2  (Team blue, Team red)
//   solo      1 team × 1   (the Second place is shown locked)
// A press makes a player in the team the lab's placement rule picks; when every
// team is full the controller stays Available. Changing mode never removes
// anyone (limits govern joining, never removal): a player past the new limits
// watches until there is room again.
const MODES = ['together', 'versus', 'solo'];
const TEAMS_FOR_MODE = { together: { maxTeams: 1, maxPlayersPerTeam: 2 }, versus: { maxTeams: 2, maxPlayersPerTeam: 2 }, solo: { maxTeams: 1, maxPlayersPerTeam: 1 } };
/** The places on screen per team: solo still shows the tandem's locked Second place. */
const PLACES_SHOWN = 2;
/** This screen's words for the order in a team, and for the teams. */
const PLACE_WORDS = ['First', 'Second'];
const TEAM_WORDS = ['Team blue', 'Team red'];

const state = {
  screen: 'mode',        // mode | lobby | level
  mode: null,
  /** slot id → { phase: 'joined' | 'ready', player: number }: joined = in a team, not ready yet */
  byPlayerControllerSlot: new Map(),
};

/** The player of a slot that exists. */
function playerOf(slotId) { const s = slotById(slotId); return s ? s.player : null; }
/** Order of a player in its team, or -1. */
const orderOf = (p) => (p && p.team ? p.team.players.indexOf(p) : -1);
/** Within the mode's limits: its team and its order both count. Players past them watch. */
const riding = (p) => !!(p && p.team && p.team.withinTeamLimit && p.withinPlayerLimit);
/** Players riding in team i (0-based), in order. */
const teamRiders = (i) => { const t = manager.teams[i]; return t && t.withinTeamLimit ? t.players.filter(riding) : []; };
const teamCount = (i) => teamRiders(i).length;
/** Every player past the mode's limits (they keep their slots and watch). */
const watchers = () => manager.players.filter((p) => p.team && !riding(p));

// ── hardware feedback (DualSense lightbar + rumble; others no-op) ──
const RGB = { first: { r:122, g:224, b:154 }, second: { r:255, g:158, b:107 }, a: { r:110, g:168, b:255 }, b: { r:255, g:107, b:125 }, watching: { r:34, g:36, b:44 } };
function playerRGB(p) {
  if (!riding(p)) return RGB.watching;
  if (state.mode === 'versus') return p.team.number === 1 ? RGB.a : RGB.b;
  return orderOf(p) === 0 ? RGB.first : RGB.second;
}
/** The PlayerControllerSlot with this id, while it exists. */
function slotById(slotId) { return manager.playerControllerSlots.find((s) => s.id === slotId) || null; }
function driverOf(slotId) { const s = slotById(slotId); return s ? s.driver : null; }
function feedback(slotId) {
  const d = driverOf(slotId); const L = state.byPlayerControllerSlot.get(slotId); if (!d || !L) return;
  const c = playerRGB(playerOf(slotId)); const k = L.phase === 'ready' ? 1 : 0.4;
  const lb = { r: (c.r*k)|0, g: (c.g*k)|0, b: (c.b*k)|0 };
  const pat = (d.constructor && d.constructor.PLAYER_LED_PATTERNS && d.constructor.PLAYER_LED_PATTERNS[L.player]) || 0;
  try {
    if (typeof d.setPlayerFeedback === 'function') d.setPlayerFeedback({ playerLEDs: pat, lightbar: lb });
    else if (typeof d.setLightbar === 'function') d.setLightbar(lb.r, lb.g, lb.b);
  } catch (e) {}
}
function feedbackAll() { for (const id of state.byPlayerControllerSlot.keys()) feedback(id); }
function clearFb(slotId) {
  const d = driverOf(slotId); if (!d) return;
  try {
    if (typeof d.setPlayerFeedback === 'function') d.setPlayerFeedback({ playerLEDs: 0, lightbar: { r:0, g:0, b:0 } });
    else if (typeof d.setLightbar === 'function') d.setLightbar(0, 0, 0);
  } catch (e) {}
}
function rumble(slotId, kind) {
  const d = driverOf(slotId); if (!d || typeof d.setRumble !== 'function') return;
  try { d.setRumble(0.6, 0.6, 110); if (kind === 'double') setTimeout(() => { try { d.setRumble(0.6, 0.6, 110); } catch (e) {} }, 150); } catch (e) {}
}

// ── player state machine ──
// The lobby's own steps for a player, on top of the manager's slot and team:
//   no slot (the controller is Available, listed) → joined: a slot exists and
//   the lab put the player in a team → ready. B steps back from ready.
function playerJoined(slot) {                                // a slot was bound: its player joined, in a team
  if (state.byPlayerControllerSlot.has(slot.id)) return;
  state.byPlayerControllerSlot.set(slot.id, { phase: 'joined', player: slot.player.number });
  feedback(slot.id); rumble(slot.id, 'single'); render();
}
// (B never unbinds the slot: once joined, a player stays. The slot is unbound
// by the manager's PS/Home hold gesture, or when its controller has been
// Unavailable for UNAVAILABLE_SLOT_KEPT_MS → playerLeft below. The manager then
// removes the player and the players after it in its team move up.)
function playerLeft(slot) {                                   // the manager unbound the slot
  if (!state.byPlayerControllerSlot.has(slot.id)) return;
  state.byPlayerControllerSlot.delete(slot.id); edge.delete(slot.id);
  feedbackAll(); render();
}
function readyUp(slotId) {
  const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.phase !== 'joined' || !riding(playerOf(slotId))) return;
  L.phase = 'ready'; feedback(slotId); rumble(slotId, 'double'); render();
}
function unready(slotId) { const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.phase !== 'ready') return; L.phase = 'joined'; feedback(slotId); render(); }
// ◀▶ in versus: to the other team, at the same order when it has room there
// (the lab refuses a full team). The team left behind closes the gap.
function switchTeam(slotId) {
  const p = playerOf(slotId); if (state.mode !== 'versus' || !riding(p)) return;
  const other = manager.teams.find((t) => t !== p.team && t.withinTeamLimit);
  if (!other || !manager.movePlayerToTeam(p, other, { order: orderOf(p) })) return;
  feedbackAll(); render();
}
// ▲▼: swap First ⇄ Second within your own team. With a partner you trade
// orders; alone you are First (a team has no empty places).
function switchOrder(slotId) {
  const p = playerOf(slotId); if (!riding(p) || p.team.players.length < 2) return;
  manager.movePlayerToTeam(p, p.team, { order: orderOf(p) === 0 ? 1 : 0 });
  feedbackAll(); render();
}

function minMet() {
  if (state.mode === 'together') return teamCount(0) === 2;
  if (state.mode === 'solo') return teamCount(0) === 1;
  return teamCount(0) >= 1 && teamCount(1) >= 1;
}
// Only riding players gate the launch: a player past the mode's limits watches
// and neither counts nor blocks.
function allReady() {
  const riders = manager.players.filter(riding);
  return riders.length > 0 && minMet() && riders.every((p) => {
    const slot = p.playerControllerSlots[0]; const L = slot && state.byPlayerControllerSlot.get(slot.id);
    return L && L.phase === 'ready';
  });
}

// ── per-slot edge detection ──
const edge = new Map();
function btns(gp) {
  const p = (i) => !!(gp && gp.buttons && gp.buttons[i] && gp.buttons[i].pressed);
  const ax = (gp && gp.axes) || [];
  return { a: p(0), b: p(1), start: p(9),
    up: p(12) || (ax[1] || 0) < -0.5, down: p(13) || (ax[1] || 0) > 0.5,
    left: p(14) || (ax[0] || 0) < -0.5, right: p(15) || (ax[0] || 0) > 0.5 };
}
function edges(slotId, gp) {
  const prev = edge.get(slotId) || {}; const cur = btns(gp); const f = {};
  for (const k in cur) f[k] = cur[k] && !prev[k];
  edge.set(slotId, cur); return f;
}

// ── device naming ──
// core's playerControllerSlotIdentity: the bound HID driver's entry first (a GameSir Super Nova
// shows up over the Gamepad API as a Sony pad, but its bound HID handle knows what
// it is), then the pad label, then the HID product string. Places and the strip
// show the short name ("DualSense"); the Controllers panel shows the full one.
function devName(slotId) { return manager.playerControllerSlotIdentity(slotId).shortName; }

/** Is the controller of this slot Unavailable (the slot is kept for a while)? */
function slotUnavailable(slotId) {
  const pcs = manager.playerControllerSlots.find((s) => s.id === slotId);
  return !!(pcs && pcs.controller && pcs.controller.available === false);
}

/** This screen's tone for a riding player: its team in versus, else its order. */
function toneOf(p) {
  if (state.mode === 'versus') return p.team.number === 1 ? 'team-a' : 'team-b';
  return orderOf(p) === 0 ? 'first' : 'second';
}

// What controllerRoster needs from the lobby: player number, the badge for its
// place, ready. The place is the lab's team and order; label / tone are this
// screen's words and colours for it (P1–P4 in versus, First / Second
// otherwise). The option is `positionOf` and the row's field `position`. A
// player past the mode's limits gets no badge: the roster says WATCHING.
function rosterInfoOf(slotId) {
  const L = state.byPlayerControllerSlot.get(slotId);
  const p = playerOf(slotId);
  if (!L || !p) return null;
  if (!riding(p)) return { player: L.player };
  return {
    player: L.player,
    position: { team: state.mode === 'versus' ? (p.team.number === 1 ? 'a' : 'b') : 'coop', role: orderOf(p) === 0 ? 'first' : 'second', label: state.mode === 'versus' ? `P${L.player}` : PLACE_WORDS[orderOf(p)], tone: toneOf(p) },
    ready: L.phase === 'ready',
  };
}

// ── screens ──
// <uf-flow id="lobby-flow"> owns which <uf-step> is visible (ids: mode | lobby |
// level). We never hide/show steps by hand; we ask the flow, and mirror its
// current id into state.screen for the per-screen input drivers in loop().
const flow = /** @type {import('@usersfirst/ui').UfFlow} */ ($('lobby-flow'));
flow.addEventListener('uf-flow:change', (e) => {
  state.screen = e.detail.to;
  edge.clear();   // re-prime every slot on the new screen (a button still held from the last screen won't fire)
});
function showScreen(name) { flow.go(name); }

let modeIdx = 0;
const modeButtons = () => /** @type {import('@usersfirst/ui').UfButton[]} */ (Array.from(document.querySelectorAll('#mode uf-button[data-mode]')));
function setModeIdx(i) {
  modeIdx = (i + MODES.length) % MODES.length;
  modeButtons().forEach((b, k) => { b.selected = k === modeIdx; });
}
function enterMode(mode) {
  state.mode = mode;
  // The mode's teams. Growing keeps everyone where they are; shrinking removes
  // nobody (limits govern joining, never removal). This screen then moves any
  // player past the limits into a team that has room, if there is one; the
  // rest watch.
  manager.configureTeams(TEAMS_FOR_MODE[mode]);
  for (const p of watchers()) { const t = manager.teamForNewPlayer(); if (t) manager.movePlayerToTeam(p, t); }
  state.byPlayerControllerSlot.clear();
  const lobbyStep = /** @type {import('@usersfirst/ui').UfStep} */ ($('lobby'));
  // Plain titles that say where you are (House Tandem voice lives in the team box and hints).
  lobbyStep.prompt = mode === 'versus' ? 'Local versus' : mode === 'solo' ? 'Solo ride' : 'Local multiplayer';
  const g = (b) => `<uf-controller-glyph button="${b}" size="sm"></uf-controller-glyph>`;
  lobbyStep.hint = 'Press a button = joined · ' + g('confirm') + ' ready'
    + (mode === 'versus' ? ' · ' + g('dpad-h') + ' team' : '')
    + (mode !== 'solo' ? ' · ' + g('dpad-v') + ' swap First ⇄ Second' : '')
    + ' · ' + g('back') + ' not ready · hold ' + g('home') + ' to leave · all ready? ' + g('confirm') + ' → level';
  showScreen('lobby'); syncPlayers(); render();
}
function goLevel() {
  if (!allReady()) return;
  const parts = [];
  if (state.mode === 'versus') parts.push(`<span class="big">${teamCount(0)} v ${teamCount(1)}</span>Team Blue vs Team Red`);
  else if (state.mode === 'solo') parts.push(`<span class="big">Solo</span>`);
  else parts.push(`<span class="big">Co-op</span>First + Second`);
  // Who's riding: one <uf-player-card> per riding player, team by team, in
  // order (kit 0.4), the same card Tandemonium's room uses.
  const cards = manager.teams.flatMap((t, i) => teamRiders(i)).map((p) => {
    const slotId = p.playerControllerSlots[0] ? p.playerControllerSlots[0].id : null;
    const team = state.mode === 'versus' ? ` · ${TEAM_WORDS[p.team.number - 1].toLowerCase()}` : '';
    return `<uf-player-card name="${esc(slotId ? devName(slotId) : p.id)}" subtitle="${PLACE_WORDS[orderOf(p)]}${team}" tone="${toneOf(p)}" badge="P${p.number}"></uf-player-card>`;
  }).join('');
  $('level-summary').innerHTML = parts.join('') + `<div class="level-cards">${cards}</div>`;
  for (const id of state.byPlayerControllerSlot.keys()) clearFb(id);
  showScreen('level');
}

// ── render ──
// One <uf-player-controller> element per place, a pure function of the teams (the element owns its look).
// The confirm glyph for the controller in a slot (its own family, not P1's).
function glyphFor(slotId, button = 'confirm') {
  const id = manager.playerControllerSlotIdentity(slotId);
  return `<uf-controller-glyph size="sm" button="${button}" family="${id.glyphFamily}"${id.swapAB ? ' swap' : ''}></uf-controller-glyph>`;
}
/** One joined player's card. */
function playerCardHTML(p, position, tone, beyond = false) {
  const slotId = p.playerControllerSlots[0] ? p.playerControllerSlots[0].id : null;
  const L = slotId ? state.byPlayerControllerSlot.get(slotId) : null; const rdy = !!(L && L.phase === 'ready');
  const hint = slotId && slotUnavailable(slotId) ? 'Reconnecting…' : beyond ? 'watching: no place in this mode' : rdy ? 'ready' : (slotId ? `press ${glyphFor(slotId)} to ready` : '');
  return `<uf-player-controller position="${position}" tone="${tone}" who="${esc(slotId ? devName(slotId) : p.id)}" hint='${hint}' state="${rdy ? 'ready' : 'joined'}" badge="P${p.number}" order="${orderOf(p)}"${beyond ? ' data-beyond-limit' : ''}></uf-player-controller>`;
}
/** The place at `order` in team `i`: its player, open, or locked (solo's Second place). */
function placeHTML(i, order) {
  const tone = state.mode === 'versus' ? (i === 0 ? 'team-a' : 'team-b') : (order === 0 ? 'first' : 'second');
  const word = PLACE_WORDS[order];
  if (order >= manager.maxPlayersPerTeam) return `<uf-player-controller position="${word}" tone="${tone}" who="LOCKED" dev="solo" state="locked"></uf-player-controller>`;
  const p = teamRiders(i)[order];
  if (p) return playerCardHTML(p, word, tone);
  return `<uf-player-controller position="${word}" tone="${tone}" who="Open" dev="press a button on any controller" state="open" order="${order}"></uf-player-controller>`;
}
const placesOf = (i) => Array.from({ length: PLACES_SHOWN }, (_, order) => placeHTML(i, order)).join('');
// The teams (uf-team + uf-player-controller elements), any player watching, and
// under them every connected controller (uf-controller-roster strip, rows from
// core's controllerRoster): Available ones that haven't pressed yet, and who
// is in which place.
function render() {
  const area = $('player-area');
  let html;
  if (state.mode === 'versus') {
    const team = (i) => `<uf-team tone="${i === 0 ? 'team-a' : 'team-b'}" heading="${TEAM_WORDS[i]}" layout="column">${placesOf(i)}</uf-team>`;
    html = `<div class="teams">${team(0)}<div class="vs">VS</div>${team(1)}</div>`;
  } else {
    html = `<uf-team tone="coop" heading="🚲 Your tandem" layout="row">${placesOf(0)}</uf-team>`;
  }
  const watching = watchers();
  if (watching.length) html += `<uf-team tone="coop" heading="Watching" layout="row">${watching.map((p) => playerCardHTML(p, 'Watching', 'first', true)).join('')}</uf-team>`;
  const places = manager.maxTeams * manager.maxPlayersPerTeam;
  area.innerHTML = html + `<uf-controller-roster id="player-roster" variant="strip" capacity="${places}"></uf-controller-roster>`;
  /** @type {any} */ ($('player-roster')).labels = ROSTER_LABELS;
  updateRoster((navigator.getGamepads && navigator.getGamepads()) || []);
  updateCTA(); updateDebug();
}
// Cheap to call every frame: the element only re-renders when a row changes.
function updateRoster(pads) {
  const el = /** @type {any} */ (document.getElementById('player-roster'));
  // includeUnavailable: a kept slot whose controller disconnected is still listed (Unavailable).
  if (el) el.rows = manager.controllerRoster(pads, { positionOf: rosterInfoOf, includeUnavailable: true });
}
function updateCTA() {
  const btn = /** @type {import('@usersfirst/ui').UfButton} */ ($('btn-choose-level')); const r = allReady();
  btn.disabled = !r; btn.selected = r;   // accent + selected = the filled, pulsing "go" look
  const mu = state.mode === 'versus' && (teamCount(0) || teamCount(1)) ? ` (${teamCount(0)} v ${teamCount(1)})` : '';
  btn.textContent = (r ? '▶ CHOOSE LEVEL' : 'CHOOSE LEVEL') + mu;
}
function updateDebug() {
  const el = $('debug'); if (!el) return;
  const parts = manager.playerControllerSlots.map((s) => {
    const L = state.byPlayerControllerSlot.get(s.id); const d = s.driver;
    return `${s.id}:${devName(s.id).split(' ')[0]}${L ? '·' + L.phase : ''}[${d ? (d.connectionType || 'hid') : 'no-hid'}]`;
  });
  const perf = `[${_frameMs.toFixed(1)}ms/f · ${_workMs.toFixed(1)}ms work · pool ${manager.hidEntriesWithoutPlayerControllerSlot().length}] `;
  el.textContent = perf + (parts.join('   ') || 'no controllers — press a button to join') + (allReady() ? '   ✓ ALL READY' : '');   // debug bar: manager names
}
let connectMsg = '', connectMsgUntil = 0;
function flashConnectMsg(m) { connectMsg = m; connectMsgUntil = performance.now() + 2600; }
function updateControllerCount() {
  const el = $('ctrl-count'); if (!el) return;
  if (connectMsg && performance.now() < connectMsgUntil) { el.textContent = connectMsg; return; }
  const slotted = manager.playerControllerSlots.length;
  // Available controllers no slot holds. (The manager lists no Unavailable
  // controller unless a slot holds it, so idle Steam Puck interfaces aren't counted.)
  const available = manager.controllers().filter((c) => c.available && !manager.playerControllerSlotOf(c)).length;
  el.textContent = (slotted === 0 && available === 0)
    ? 'no controllers — press a button or Connect →'
    : `${slotted} slotted${available ? ` · ${available} available` : ''}`;
}
// Approve/pool the next controller. requestDevice needs the click as its user
// gesture; the Steam Controller is HID-only, so it can only be recognized after
// this. Gives visible feedback: after boot auto-pools everything, there's often
// nothing new to connect.
//
// Environment-aware, so a redundant click doesn't stall (issue seen in Electron):
//   • Browser — the requestDevice picker IS the only way to grant access, so
//     always allow it (prompt: true).
//   • Electron — the app auto-grants + auto-pools, so requestDevice is only
//     needed for the FIRST grant on a fresh profile. It also enumerates every
//     system HID device and briefly blocks. So: pool an already-approved device
//     cheaply; only run the scan when nothing is approved yet (first-time setup)
//     or the user explicitly asks for it by clicking again ("force scan").
const IS_ELECTRON = navigator.userAgent.includes('Electron');
let _forceScanUntil = 0;
async function connectController() {
  const before = manager.hidEntriesWithoutPlayerControllerSlot().length;
  flashConnectMsg('connecting…'); openCtrlPanel(true);
  try {
    let dev;
    if (!IS_ELECTRON) {
      dev = await manager.connectHidDevice({ prompt: true });    // no slot named: the controller is Available, a press binds one
    } else {
      dev = await manager.connectHidDevice({ prompt: false });   // cheap: pool an already-approved device
      if (!dev) {
        const nothingApprovedYet = manager.hidEntriesWithoutPlayerControllerSlot().length === 0;            // fresh profile — scan is justified
        const armed = performance.now() < _forceScanUntil;              // user clicked again to force it
        if (nothingApprovedYet || armed) {
          _forceScanUntil = 0;
          dev = await manager.connectHidDevice({ prompt: true }); // the (blocking) system HID scan
        } else {
          const n = manager.availableHidEntriesWithoutPlayerControllerSlot().length;
          _forceScanUntil = performance.now() + 5000;
          flashConnectMsg(n ? `✓ ${n} connected — click again to scan for a new one` : 'no controller found — click again to scan');
          return;
        }
      }
    }
    const after = manager.hidEntriesWithoutPlayerControllerSlot().length;
    if (dev) flashConnectMsg('connected ✓ ' + (dev.productName || 'controller'));
    else if (after > before) flashConnectMsg('connected ✓');
    else flashConnectMsg(after ? `nothing new — ${after} already connected` : 'no controller found to connect');
  } catch (err) {
    flashConnectMsg('connect failed: ' + (err && err.message ? err.message : String(err)));
  }
}

// ── controllers panel (Available with no slot vs slotted, + live "in use" dot) ──
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// vid:pid string — the definitive identity, so a row that reads "DualSense" over
// the Gamepad API vs its true WebHID handle is unambiguous.
function vpStr(vp) { return vp ? ((vp.vendorId || 0).toString(16).padStart(4, '0') + ':' + (vp.productId || 0).toString(16).padStart(4, '0')) : '—'; }

// ── per-controller identity (Electron main process; empty on the web build) ──
// The renderer's WebHID handle carries no serial (Chromium blocklists it), but
// the Electron main process sees it on the HID device events — over Bluetooth
// that serial is the controller's MAC (a stable per-controller id whose OUI even outs
// a spoofed clone). main.js pushes that inventory here via `hid-controllers-
// snapshot`. We match it to panel rows by vid:pid.
let hidInventory = [];
function setInventory(list) { hidInventory = Array.isArray(list) ? list : []; }
function controllersForVp(vp) {
  if (!vp) return [];
  return hidInventory.filter((u) => u.vendorId === vp.vendorId && u.productId === vp.productId);
}
// One line of per-controller identity for a panel row. Unique vid:pid → the serial.
// Electron's main HIDDevice has no `collections`, so a descriptor fingerprint is
// impossible; instead we disambiguate two identical-vid:pid controllers by connection
// type (a Bluetooth controller carries a MAC serial, a USB DS4 carries none).
function identityLine(vp, connType) {
  const found = controllersForVp(vp);
  if (!found.length) return '';
  if (found.length === 1) return found[0].serialNumber ? '# ' + found[0].serialNumber : '# no serial (USB)';
  const withSerial = found.filter((u) => u.serialNumber);
  if (connType === 'bluetooth' && withSerial.length === 1) return '# ' + withSerial[0].serialNumber;
  if (connType === 'usb' && found.some((u) => !u.serialNumber)) return '# no serial (USB)';
  return '⚠ ' + found.length + ' controllers — ' + found.map((u) => u.serialNumber || 'no-serial').join(' · ');
}
// The Controllers panel: core's controllerRoster (slots that exist, pooled WebHID
// entries with idle Puck interfaces hidden, pads in no slot minus BT ghosts) shown
// by <uf-controller-roster variant="list">, with this app's diagnostics (place,
// vid:pid, the raw HID string, the per-controller serial) on each row's detail line.
// (`r.position` is the place this app gave core, passed through.)
function rosterSub(r) {
  if (r.position) return `P${r.player ?? '?'} · ${r.position.role === 'second' ? PLACE_WORDS[1] : PLACE_WORDS[0]}${r.position.team && r.position.team !== 'coop' ? ` · team ${r.position.team === 'a' ? 'blue' : 'red'}` : ''}`;
  if (r.slotted) return r.player != null ? `P${r.player} · watching` : 'watching';
  return r.kind === 'pool' ? 'WebHID · press a button to join' : 'Gamepad · press a button to join';
}
function ctrlRows(pads) {
  return manager.controllerRoster(pads, { positionOf: rosterInfoOf, includeUnavailable: true }).map((r) => {
    const vp = r.vendorId != null ? { vendorId: r.vendorId, productId: r.productId } : null;
    // The list prints the place badge itself; rows in a team add only the player and team here.
    const lead = r.position ? `P${r.player ?? '?'}${r.position.team && r.position.team !== 'coop' ? ` · team ${r.position.team === 'a' ? 'blue' : 'red'}` : ''}` : rosterSub(r);
    const parts = [lead, vpStr(vp)];
    if (r.hwName) parts.push('▪ ' + r.hwName);   // real HID string — the ONLY way to tell apart two same-vid:pid pads
    const idLine = identityLine(vp, r.connection); if (idLine) parts.push(idLine);
    return { ...r, detail: parts.join(' · ') };
  });
}
function renderCtrlPanel(pads) {
  const panel = $('ctrl-panel'); if (!panel || panel.hidden) return;
  const list = $('cp-list'); if (!list) return;
  let el = /** @type {any} */ (list.querySelector('uf-controller-roster'));
  if (!el) { list.innerHTML = '<uf-controller-roster variant="list" heading="All controllers"></uf-controller-roster>'; el = list.firstElementChild; el.labels = ROSTER_LABELS; }
  const rows = ctrlRows(pads);
  el.rows = rows;
  const n = (f) => rows.filter(f).length;
  const note = $('cp-note'); if (note) note.textContent = `${n((r) => r.slotted)} slotted · ${n((r) => !r.slotted)} available · ${n((r) => !!r.position)} in a team · ${n((r) => r.ready)} ready`;
}
function openCtrlPanel(open) {
  const panel = $('ctrl-panel'); if (!panel) return;
  panel.hidden = !open;
  const btn = $('btn-ctrl-list');
  if (btn) { btn.setAttribute('aria-expanded', String(open)); btn.textContent = 'Controllers ' + (open ? '▴' : '▾'); }
  if (open) { renderCtrlPanel((navigator.getGamepads && navigator.getGamepads()) || []); }
}
function toggleCtrlPanel() {
  const panel = $('ctrl-panel'); if (!panel) return;
  const opening = panel.hidden;
  // Gesture-backed serial scan (requestDevice needs user activation): opening the
  // panel refreshes every present device's serial into the inventory.
  if (opening && navigator.hid && navigator.userAgent.includes('Electron')) {
    navigator.hid.requestDevice({ filters: ControllerRegistry.getHIDFilters() }).catch(() => {});
  }
  openCtrlPanel(opening);
}

// ── follow the manager (slot bound → player joined, slot unbound → player left) ──
manager.on((type, data) => {
  // A new slot means its player has joined the lobby, in the team the lab picked.
  if (type === 'player-controller-slot-bound') { if (state.screen === 'lobby') playerJoined(data.slot); }
  else if (type === 'player-controller-slot-unbound') playerLeft(data.slot);
  // Every place is taken: the controller stays Available. Say why in the bar.
  else if (type === 'controller-refused') flashConnectMsg('every place is taken');
  // A kept slot's controller became Unavailable or Available again: its card says so.
  else if (type === 'controller-availability-changed' && manager.playerControllerSlotOf(data.controller) && state.screen === 'lobby') render();
  // Host (lab #196): the host prompt follows core; a press that took the role is not also a menu press.
  else if (type === 'host-prompt-changed') syncHostPrompt();
  else if (type === 'host-changed' && data.reason === 'prompt' && data.host) {
    for (const s of data.host.playerControllerSlots) edge.delete(s.id);
  }
});

// ── Host prompt (docs/CONTROLLERS-AND-PLAYERS.md, *Host*) ──
// The host's controller has been Unavailable for 10 s, or the host left, while another
// controller is here: the prompt says connect it again, or press the confirm button
// (A, ✕) on another controller (core then makes that controller's player the host).
// DONE, Escape, or a pad's back / Start dismiss the "unavailable" prompt; "left" has no DONE.
const hostPromptEl = /** @type {any} */ ($('host-prompt'));
/** The host the prompt is about: kept when core removed it (the 'left' case has no host). */
let _promptWho = null;
function syncHostPrompt() {
  const prompt = manager.hostPrompt;
  if (!hostPromptEl) return;
  if (!prompt) { hostPromptEl.open = false; _promptWho = null; return; }
  const host = prompt.host || _promptWho;
  if (host) _promptWho = host;
  const c = host && host.playerControllerSlots[0] ? host.playerControllerSlots[0].controller : null;
  hostPromptEl.who = host ? `Player ${host.number}` : 'The host';
  hostPromptEl.controller = c && c.kind === 'phone' ? 'phone' : 'controller';
  hostPromptEl.reason = prompt.reason;
  hostPromptEl.confirm = hostConfirmLabel();
  hostPromptEl.open = true;
}
manager.on('host-changed', ({ previous, host }) => { if (!host && previous) _promptWho = previous; });
if (hostPromptEl) hostPromptEl.addEventListener('uf-host-prompt:done', () => { manager.dismissHostPrompt(); syncHostPrompt(); });

/** The confirm button's label for the controllers that could take the role (A, ✕, or both). */
function hostConfirmLabel() {
  const mine = new Set(manager.hostControllers());
  return confirmLabelFor(manager.controllers().filter((c) => c.available && c.kind !== 'phone' && !mine.has(c)).map((c) => c.identity.glyphFamily));
}
/** A pad's back button or Start closes the "unavailable" prompt like DONE (a pad's confirm takes the role). */
const _hostCloseHeld = new Map();
function pollHostPromptClose(pads) {
  const p = manager.hostPrompt;
  if (!p || p.reason !== 'unavailable') { _hostCloseHeld.clear(); return; }
  for (const c of manager.controllers()) {
    if (!c.available || c.kind === 'phone') continue;
    const gp = c.frame(pads);
    const b = gp && gp.buttons ? gp.buttons : [];
    const down = !!((b[c.backButton] && b[c.backButton].pressed) || (b[9] && b[9].pressed));
    const was = _hostCloseHeld.get(c);
    _hostCloseHeld.set(c, down);
    if (was === false && down) { manager.dismissHostPrompt(); syncHostPrompt(); return; }
  }
}

// Entering the lobby: every slot that already exists (bound on the mode screen) is a player who has joined.
function syncPlayers() {
  for (const s of manager.playerControllerSlots) playerJoined(s);
}

// ── per-screen input drivers ──
// Every slot that exists is read (a kept slot whose controller is Unavailable
// gives no input until it is Available again). Prime-and-skip: a slot with no edge history (just bound, or
// first frame on a screen) records its current button state and takes no
// action this frame, so the press that BOUND the slot can't also trigger
// select/ready.
function primeOrEdges(slot, gp) {
  if (!edge.has(slot.id)) { edge.set(slot.id, btns(gp)); return null; }
  return edges(slot.id, gp);
}
// The mode menu is the game's menu: only the host's controller drives it (the
// mouse too). Every slot is still primed, so a player who becomes the host
// mid-screen does not act on a button already held. The lobby screen is a
// per-player screen: each player readies and moves their own place.
function driveMode(pads) {
  for (const s of manager.playerControllerSlots) {
    const e = primeOrEdges(s, s.effectiveGamepad(pads)); if (!e) continue;
    if (!manager.isHostController(s.controller)) continue;
    if (e.a) { enterMode(MODES[modeIdx]); return; }
    if (e.up) setModeIdx(modeIdx - 1); else if (e.down) setModeIdx(modeIdx + 1);
  }
}
function driveLobby(pads) {
  let start = false;
  for (const s of manager.playerControllerSlots) {
    const L = state.byPlayerControllerSlot.get(s.id); if (!L) continue;
    const e = primeOrEdges(s, s.effectiveGamepad(pads)); if (!e) continue;
    if (e.start) start = true;
    if (L.phase === 'joined') {                 // in a team (or watching); only a PS/Home hold unbinds the slot
      if (e.a) readyUp(s.id);
      else if (e.left || e.right) switchTeam(s.id);
      else if (e.up || e.down) switchOrder(s.id);
    } else if (L.phase === 'ready') {
      if (e.a && allReady()) { goLevel(); return; }   // last confirm — A again launches
      else if (e.b) unready(s.id);
    }
  }
  if (start && allReady()) goLevel();
}

// Every family=auto button prompt follows the host's controller (core identity),
// else the first slot's.
let _glyphKey = '';
function syncGlyphFamily() {
  const host = manager.host;
  const p1 = (host && host.playerControllerSlots[0]) || manager.playerControllerSlots[0];
  const id = p1 ? manager.playerControllerSlotIdentity(p1) : null;
  const key = id ? id.glyphFamily + (id.swapAB ? '/swap' : '') : 'generic';
  if (key === _glyphKey) return;
  _glyphKey = key;
  UfControllerGlyph.setDefault({ family: id ? id.glyphFamily : 'generic', swap: !!(id && id.swapAB) });
}

// ── boot + loop ──
// Perf meters surfaced in the debug bar: _frameMs = wall time between frames
// (≈16.7 at a healthy 60fps); _workMs = synchronous work per frame. If input
// feels laggy but _workMs stays small, the cost is in HID/driver/main, not here.
let _lastTs = 0, _frameMs = 0, _workMs = 0, _lastPanel = 0;
function loop() {
  const now = performance.now();
  const pads = (navigator.getGamepads && navigator.getGamepads()) || [];
  if (_lastTs) { const dt = now - _lastTs; if (dt > 0 && dt < 500) _frameMs = _frameMs ? _frameMs * 0.9 + dt * 0.1 : dt; }
  _lastTs = now;
  try {
    manager.ingestFrame(pads, now);
    pollHostPromptClose(pads);
    if (state.screen === 'mode') driveMode(pads);
    else if (state.screen === 'lobby') { driveLobby(pads); updateRoster(pads); }
    syncGlyphFamily();
    updateDebug();
    updateControllerCount();
    if (now - _lastPanel > 80) { _lastPanel = now; renderCtrlPanel(pads); }   // ~12Hz, not every frame
  } catch (e) {
    console.error('[lobby] frame error (recovered):', e);
    const el = $('debug'); if (el) el.textContent = 'ERROR: ' + (e && e.message ? e.message : String(e));
  }
  const wm = performance.now() - now; _workMs = _workMs ? _workMs * 0.9 + wm * 0.1 : wm;
  requestAnimationFrame(loop);
}

async function boot() {
  // Mode buttons: click + controller.
  modeButtons().forEach((b, k) => {
    b.addEventListener('click', () => { setModeIdx(k); enterMode(b.dataset.mode); });
    b.addEventListener('mouseenter', () => setModeIdx(k));
  });
  $('btn-back-mode').addEventListener('click', () => { for (const id of state.byPlayerControllerSlot.keys()) clearFb(id); if (!flow.back()) flow.go('mode'); });
  $('btn-choose-level').addEventListener('click', goLevel);
  $('btn-restart').addEventListener('click', () => { flow.back(); enterMode(state.mode); });
  $('btn-connect').addEventListener('click', connectController);
  $('btn-connect-global').addEventListener('click', connectController);
  $('btn-ctrl-list').addEventListener('click', toggleCtrlPanel);
  $('btn-close-app').addEventListener('click', () => {
    if (window.electronAPI && window.electronAPI.quit) window.electronAPI.quit();
    else if (window.close) window.close();
  });

  // Per-controller serial/MAC inventory from the Electron main process (no-op on web).
  if (window.electronAPI) {
    try {
      if (electronAPI.listHidControllers) electronAPI.listHidControllers().then(setInventory).catch(() => {});
      if (electronAPI.onHidControllersSnapshot) electronAPI.onHidControllersSnapshot(setInventory);
      // Serial scan happens on a gesture (opening the Controllers panel / Connect) —
      // requestDevice needs user activation, so a boot timer can't populate it.
    } catch (e) { /* web build / API absent */ }
  }

  setModeIdx(0);

  if (navigator.hid) {
    // Pool already-approved controllers (gesture-free). New ones are approved via
    // the "Connect" button (connectHidDevice needs a user gesture); hot-plug
    // of approved devices is handled by wireHidHotplug.
    await manager.autoPoolApprovedHid();
    manager.wireHidHotplug();
  }
  loop();
}

boot();
