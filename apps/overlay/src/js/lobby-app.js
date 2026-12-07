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
//     position says "Reconnecting…"; back in time, the same player plays on with
//     no press; if not, the slot is unbound → the player has left
// A joined player then takes one of this game's positions (Tandemonium's
// Captain / Stoker, and a team in versus) with A, and steps out of it with B.
// Positions are this app's own: the manager stores none.
// On top of that we add mode selection, the positions per mode, a join→ready
// gate, and per-controller lightbar + rumble feedback (DualSense today).
//
// This is the seam that will become Tandemonium's real lobby. Fixing any
// WebHID quirk belongs in packages/core, which flows here (workspace) and
// into the game (sync-controller-core).
// ============================================================

import { ControllerManager, ControllerRegistry, MAX_CONTROLLERS } from '@usersfirst/controller-core';
// The UI kit (uf-flow / uf-step / uf-button / uf-player-controller / uf-chip).
// Importing registers the elements; lobby.html links tokens.css. Screen state
// lives in <uf-flow>, positions are <uf-player-controller> elements driven
// from `state`, buttons are <uf-button>.
import { UfControllerGlyph } from '@usersfirst/ui';
import { UNAVAILABLE_SLOT_KEPT_MS } from './slot-grace.js';

// A generous slot limit (shared core constant) so MORE controllers than there
// are positions can have a slot (their players joined) and wait for a position
// to open — the modes cap positions at 4 (versus 2v2), but a 5th+ controller
// should still be seen and queue, not silently do nothing.
const manager = new ControllerManager({
  maxPlayerControllerSlots: MAX_CONTROLLERS,
  // The lab's teams here are the players who have joined, in the order they
  // joined: one team as large as the slot limit, so a 5th+ player still joins
  // and waits. Captain / Stoker and Team Blue / Red are this screen's own
  // positions, picked after joining (the game's layer, as in Tandemonium
  // today), not the lab's teams.
  maxTeams: 1,
  maxPlayersPerTeam: MAX_CONTROLLERS,
  // A slot whose controller is Unavailable is kept for a while (its player keeps
  // its position, shown "Reconnecting…"), then unbound so the position is free.
  unbindPlayerControllerSlotAfterUnavailableMs: UNAVAILABLE_SLOT_KEPT_MS,
});
window.__manager = manager;

// This app's words for the controller lists: its places are positions.
const ROSTER_LABELS = { slots: 'positions', positioned: 'IN POSITION', takePosition: 'take a position' };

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

// ── positions per mode ──
const MODES = ['together', 'versus', 'solo'];
function makePositions(mode) {
  if (mode === 'solo') return { positions: [
      { id: 'cap', role: 'Captain', kind: 'cap', locked: false },
      { id: 'sto', role: 'Stoker', kind: 'sto', locked: true },
    ], fill: ['cap'] };
  if (mode === 'together') return { positions: [
      { id: 'cap', role: 'Captain', kind: 'cap', locked: false },
      { id: 'sto', role: 'Stoker', kind: 'sto', locked: false },
    ], fill: ['cap', 'sto'] };
  return { positions: [
      { id: 'bcap', role: 'Captain', team: 'a' }, { id: 'bsto', role: 'Stoker', team: 'a' },
      { id: 'rcap', role: 'Captain', team: 'b' }, { id: 'rsto', role: 'Stoker', team: 'b' },
    ], fill: ['bcap', 'rcap', 'bsto', 'rsto'] };
}

const state = {
  screen: 'mode',        // mode | lobby | level
  mode: null,
  positions: [], fill: [],
  occ: new Map(),        // positionId -> PlayerControllerSlot id (players in a position only)
  byPlayerControllerSlot: new Map(),   // slot id -> { positionId: string|null, phase:'no-position'|'in-position'|'ready', player }
                         //   no-position = joined the lobby (a slot exists), no position yet · in-position/ready = positionId set
                         //   player = the manager's player number (slot.player.number)
};

const position = (id) => state.positions.find((s) => s.id === id);
const teamCount = (t) => state.positions.filter((s) => s.team === t && state.occ.has(s.id)).length;
function nextOpen() { for (const id of state.fill) { const s = position(id); if (s && !s.locked && !state.occ.has(id)) return s; } return null; }

// ── hardware feedback (DualSense lightbar + rumble; others no-op) ──
const RGB = { cap: { r:122, g:224, b:154 }, sto: { r:255, g:158, b:107 }, a: { r:110, g:168, b:255 }, b: { r:255, g:107, b:125 } };
function positionRGB(positionId) { const s = position(positionId); if (!s) return RGB.cap; if (s.team) return RGB[s.team]; return s.kind === 'cap' ? RGB.cap : RGB.sto; }
/** The PlayerControllerSlot with this id, while it exists. */
function slotById(slotId) { return manager.playerControllerSlots.find((s) => s.id === slotId) || null; }
function driverOf(slotId) { const s = slotById(slotId); return s ? s.driver : null; }
function feedback(slotId, ready) {
  const d = driverOf(slotId); const L = state.byPlayerControllerSlot.get(slotId); if (!d || !L) return;
  const c = positionRGB(L.positionId); const k = ready ? 1 : 0.4;
  const lb = { r: (c.r*k)|0, g: (c.g*k)|0, b: (c.b*k)|0 };
  const pat = (d.constructor && d.constructor.PLAYER_LED_PATTERNS && d.constructor.PLAYER_LED_PATTERNS[L.player]) || 0;
  try {
    if (typeof d.setPlayerFeedback === 'function') d.setPlayerFeedback({ playerLEDs: pat, lightbar: lb });
    else if (typeof d.setLightbar === 'function') d.setLightbar(lb.r, lb.g, lb.b);
  } catch (e) {}
}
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

// Dim neutral lightbar = its player joined (a slot exists) but has no position yet.
function noPositionFb(slotId) {
  const d = driverOf(slotId); const L = state.byPlayerControllerSlot.get(slotId); if (!d || !L) return;
  const lb = { r: 34, g: 36, b: 44 };
  const pat = (d.constructor && d.constructor.PLAYER_LED_PATTERNS && d.constructor.PLAYER_LED_PATTERNS[L.player]) || 0;
  try {
    if (typeof d.setPlayerFeedback === 'function') d.setPlayerFeedback({ playerLEDs: pat, lightbar: lb });
    else if (typeof d.setLightbar === 'function') d.setLightbar(lb.r, lb.g, lb.b);
  } catch (e) {}
}

// ── player / position state machine ──
// The lobby's own steps for a player, on top of the manager's slot:
//   no slot (the controller is Available, listed) → a slot exists, no position
//   → in a position (Captain / Stoker) → ready. B steps out one level; A steps in.
function playerJoined(slot) {                                // a slot was bound: its player joined
  if (state.byPlayerControllerSlot.has(slot.id)) return;
  state.byPlayerControllerSlot.set(slot.id, { positionId: null, phase: 'no-position', player: slot.player.number });
  noPositionFb(slot.id); rumble(slot.id, 'single'); render();
}
function takePosition(slotId) {                               // no position → in a position
  const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.phase !== 'no-position') return;
  const s = nextOpen(); if (!s) return;                      // every position taken → stay without one
  state.occ.set(s.id, slotId); L.positionId = s.id; L.phase = 'in-position';
  feedback(slotId, false); rumble(slotId, 'single'); render();
}
function leavePosition(slotId) {                              // in a position → no position
  const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.positionId == null) return;
  state.occ.delete(L.positionId); L.positionId = null; L.phase = 'no-position';
  noPositionFb(slotId); render();
}
// (B never unbinds the slot: once joined, a player stays. The slot is unbound
// by the manager's PS/Home hold gesture, or when its controller has been
// Unavailable for UNAVAILABLE_SLOT_KEPT_MS → playerLeft below.)
function playerLeft(slot) {                                   // the manager unbound the slot
  const slotId = slot.id;
  const L = state.byPlayerControllerSlot.get(slotId); if (!L) return;
  if (L.positionId != null) state.occ.delete(L.positionId);
  state.byPlayerControllerSlot.delete(slotId); edge.delete(slotId);
  // The slot no longer gives its driver; the manager has already cleared the controller's lights.
  render();
}
function readyUp(slotId) { const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.phase !== 'in-position') return; L.phase = 'ready'; feedback(slotId, true); rumble(slotId, 'double'); render(); }
function unready(slotId) { const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.phase !== 'ready') return; L.phase = 'in-position'; feedback(slotId, false); render(); }
function switchTeam(slotId, dir) {
  const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.positionId == null) return; const s = position(L.positionId); if (!s || !s.team) return;
  const other = s.team === 'a' ? 'b' : 'a';
  const target = state.positions.find((x) => x.team === other && x.role === s.role && !state.occ.has(x.id))
              || state.positions.find((x) => x.team === other && !state.occ.has(x.id));
  if (!target) return;
  state.occ.delete(s.id); state.occ.set(target.id, slotId); L.positionId = target.id;
  feedback(slotId, L.phase === 'ready'); render();
}
// ▲▼ in versus: swap Captain ⇄ Stoker within your own team. If the other position
// is taken, the two players trade places; if it's open, you just slide over.
function switchRole(slotId) {
  const L = state.byPlayerControllerSlot.get(slotId); if (!L || L.positionId == null) return; const s = position(L.positionId); if (!s || !s.team) return;
  const otherRole = s.role === 'Captain' ? 'Stoker' : 'Captain';
  const target = state.positions.find((x) => x.team === s.team && x.role === otherRole);
  if (!target) return;
  if (state.occ.has(target.id)) {
    const otherSlot = state.occ.get(target.id); const OL = state.byPlayerControllerSlot.get(otherSlot);
    state.occ.set(target.id, slotId); state.occ.set(s.id, otherSlot);
    L.positionId = target.id; if (OL) OL.positionId = s.id;
    feedback(slotId, L.phase === 'ready'); if (OL) feedback(otherSlot, OL.phase === 'ready');
  } else {
    state.occ.delete(s.id); state.occ.set(target.id, slotId); L.positionId = target.id;
    feedback(slotId, L.phase === 'ready');
  }
  render();
}

function minMet() {
  if (state.mode === 'solo') return state.occ.has('cap');
  if (state.mode === 'together') return state.occ.has('cap') && state.occ.has('sto');
  return teamCount('a') >= 1 && teamCount('b') >= 1;
}
// Only players in a position gate the launch — a player who joined but has no
// position is a bystander and neither counts nor blocks.
function allReady() {
  const placed = [...state.byPlayerControllerSlot.keys()].filter((id) => state.byPlayerControllerSlot.get(id).positionId != null);
  return placed.length > 0 && minMet() && placed.every((id) => state.byPlayerControllerSlot.get(id).phase === 'ready');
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
// core's slotIdentity: the bound HID driver's entry first (a GameSir Super Nova
// shows up over the Gamepad API as a Sony pad, but its bound HID handle knows what
// it is), then the pad label, then the HID product string. Positions and the strip
// show the short name ("DualSense"); the Controllers panel shows the full one.
function devName(slotId) { return manager.slotIdentity(slotId).shortName; }

/** Is the controller of this slot Unavailable (the slot is kept for a while)? */
function slotUnavailable(slotId) {
  const pcs = manager.getSlot(slotId)?.playerControllerSlot;
  return !!(pcs && pcs.controller && pcs.controller.available === false);
}

// What controllerRoster needs from the lobby: player number, position, ready.
// The position is in this app's words (Tandemonium's captain / stoker, teams
// a / b); core passes it through, and label / tone tell the roster UI what to
// show. controller-core still calls this option `seatOf` and the field `seat`
// (older names, kept until the end of lab #176).
function rosterInfoOf(slotId) {
  const L = state.byPlayerControllerSlot.get(slotId);
  if (!L) return null;
  const s = L.positionId != null ? position(L.positionId) : null;
  if (!s) return { player: L.player, ready: L.phase === 'ready' };
  const tone = s.team ? (s.team === 'a' ? 'team-a' : 'team-b') : (s.role === 'Stoker' ? 'stoker' : 'captain');
  return {
    player: L.player,
    seat: { team: s.team || 'coop', role: s.role.toLowerCase(), label: s.team ? `P${L.player}` : s.role, tone },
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
  state.mode = mode; const m = makePositions(mode); state.positions = m.positions; state.fill = m.fill;
  state.occ.clear(); state.byPlayerControllerSlot.clear();
  const lobbyStep = /** @type {import('@usersfirst/ui').UfStep} */ ($('lobby'));
  // Plain titles that say where you are (House Tandem voice lives in the team box and hints).
  lobbyStep.prompt = mode === 'versus' ? 'Local versus' : mode === 'solo' ? 'Solo ride' : 'Local multiplayer';
  lobbyStep.hint = mode === 'versus'
    ? 'Press a button = joined · <uf-controller-glyph button="confirm" size="sm"></uf-controller-glyph> take a position → ready · <uf-controller-glyph button="dpad-h" size="sm"></uf-controller-glyph> team · <uf-controller-glyph button="dpad-v" size="sm"></uf-controller-glyph> swap · <uf-controller-glyph button="back" size="sm"></uf-controller-glyph> back · hold <uf-controller-glyph button="home" size="sm"></uf-controller-glyph> to leave · all ready? <uf-controller-glyph button="confirm" size="sm"></uf-controller-glyph> → level'
    : 'Press a button = joined · <uf-controller-glyph button="confirm" size="sm"></uf-controller-glyph> take a position → ready · <uf-controller-glyph button="back" size="sm"></uf-controller-glyph> back · hold <uf-controller-glyph button="home" size="sm"></uf-controller-glyph> to leave · all ready? <uf-controller-glyph button="confirm" size="sm"></uf-controller-glyph> → level';
  showScreen('lobby'); syncPlayers(); render();
}
function goLevel() {
  if (!allReady()) return;
  const parts = [];
  if (state.mode === 'versus') parts.push(`<span class="big">${teamCount('a')} v ${teamCount('b')}</span>Team Blue vs Team Red`);
  else if (state.mode === 'solo') parts.push(`<span class="big">Solo</span>`);
  else parts.push(`<span class="big">Co-op</span>Captain + Stoker`);
  // Who's riding: one <uf-player-card> per player in a position (kit 0.4) — the
  // same card Tandemonium's room uses. Position words are this app's.
  const cards = state.positions.filter((s) => state.occ.has(s.id)).map((s) => {
    const slotId = state.occ.get(s.id); const L = state.byPlayerControllerSlot.get(slotId);
    const tone = s.team ? (s.team === 'a' ? 'team-a' : 'team-b') : (s.kind === 'sto' ? 'stoker' : 'captain');
    return `<uf-player-card name="${esc(devName(slotId))}" subtitle="${s.role}${s.team ? ' · team ' + (s.team === 'a' ? 'blue' : 'red') : ''}" tone="${tone}" badge="P${L ? L.player : '?'}"></uf-player-card>`;
  }).join('');
  $('level-summary').innerHTML = parts.join('') + `<div class="level-cards">${cards}</div>`;
  for (const id of state.byPlayerControllerSlot.keys()) clearFb(id);
  showScreen('level');
}

// ── render ──
// One <uf-player-controller> element per position, a pure function of state (the element owns its look).
// The confirm glyph for the controller in a slot (its own family, not P1's).
function glyphFor(slotId, button = 'confirm') {
  const id = manager.slotIdentity(slotId);
  return `<uf-controller-glyph size="sm" button="${button}" family="${id.glyphFamily}"${id.swapAB ? ' swap' : ''}></uf-controller-glyph>`;
}
function cardHTML(s) {
  const tone = s.team ? (s.team === 'a' ? 'team-a' : 'team-b') : (s.kind === 'cap' ? 'captain' : 'stoker');
  if (s.locked) return `<uf-player-controller position="${s.role}" tone="${tone}" who="LOCKED" dev="solo" state="locked"></uf-player-controller>`;
  const slotId = state.occ.get(s.id);
  if (slotId) {
    const L = state.byPlayerControllerSlot.get(slotId); const rdy = L && L.phase === 'ready';
    const hint = slotUnavailable(slotId) ? 'Reconnecting…' : rdy ? 'ready' : `press ${glyphFor(slotId)} to ready`;
    return `<uf-player-controller position="${s.role}" tone="${tone}" who="${esc(devName(slotId))}" hint='${hint}' state="${rdy ? 'ready' : 'joined'}" badge="P${L ? L.player : '?'}"></uf-player-controller>`;
  }
  return `<uf-player-controller position="${s.role}" tone="${tone}" who="Open" dev="press a button on any controller" state="open" data-position="${s.id}"></uf-player-controller>`;
}
// Positions (uf-team + uf-player-controller elements) and, under them, every
// connected controller (uf-controller-roster strip, rows from core's
// controllerRoster). The strip shows every controller: ones with a slot whose
// player has no position yet, Available ones that haven't pressed yet, and who
// is in which position.
function render() {
  const area = $('player-area');
  let html;
  if (state.mode === 'versus') {
    const team = (t, title) => `<uf-team tone="${t === 'a' ? 'team-a' : 'team-b'}" heading="${title}" layout="column">${state.positions.filter((s) => s.team === t).map(cardHTML).join('')}</uf-team>`;
    html = `<div class="teams">${team('a', 'Team blue')}<div class="vs">VS</div>${team('b', 'Team red')}</div>`;
  } else {
    html = `<uf-team tone="coop" heading="🚲 Your tandem" layout="row">${state.positions.map(cardHTML).join('')}</uf-team>`;
  }
  const open = state.positions.filter((s) => !s.locked).length;
  area.innerHTML = html + `<uf-controller-roster id="player-roster" variant="strip" capacity="${open}"></uf-controller-roster>`;
  /** @type {any} */ ($('player-roster')).labels = ROSTER_LABELS;
  updateRoster((navigator.getGamepads && navigator.getGamepads()) || []);
  updateCTA(); updateDebug();
}
// Cheap to call every frame: the element only re-renders when a row changes.
function updateRoster(pads) {
  const el = /** @type {any} */ (document.getElementById('player-roster'));
  // includeUnavailable: a kept slot whose controller disconnected is still listed (Unavailable).
  if (el) el.rows = manager.controllerRoster(pads, { seatOf: rosterInfoOf, includeUnavailable: true });
}
function updateCTA() {
  const btn = /** @type {import('@usersfirst/ui').UfButton} */ ($('btn-choose-level')); const r = allReady();
  btn.disabled = !r; btn.selected = r;   // accent + selected = the filled, pulsing "go" look
  const mu = state.mode === 'versus' && (teamCount('a') || teamCount('b')) ? ` (${teamCount('a')} v ${teamCount('b')})` : '';
  btn.textContent = (r ? '▶ CHOOSE LEVEL' : 'CHOOSE LEVEL') + mu;
}
function updateDebug() {
  const el = $('debug'); if (!el) return;
  const parts = manager.playerControllerSlots.map((s) => {
    const L = state.byPlayerControllerSlot.get(s.id); const d = s.driver;
    return `${s.id}:${devName(s.id).split(' ')[0]}${L ? '·' + L.phase : ''}[${d ? (d.connectionType || 'hid') : 'no-hid'}]`;
  });
  const perf = `[${_frameMs.toFixed(1)}ms/f · ${_workMs.toFixed(1)}ms work · pool ${manager._hidPool.size}] `;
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
  const before = manager._hidPool.size;
  flashConnectMsg('connecting…'); openCtrlPanel(true);
  try {
    let dev;
    if (!IS_ELECTRON) {
      dev = await manager.connectHidForSlot(null, { prompt: true });    // no slot named: the controller is Available, a press binds one
    } else {
      dev = await manager.connectHidForSlot(null, { prompt: false });   // cheap: pool an already-approved device
      if (!dev) {
        const nothingApprovedYet = manager._hidPool.size === 0;            // fresh profile — scan is justified
        const armed = performance.now() < _forceScanUntil;              // user clicked again to force it
        if (nothingApprovedYet || armed) {
          _forceScanUntil = 0;
          dev = await manager.connectHidForSlot(null, { prompt: true }); // the (blocking) system HID scan
        } else {
          const n = manager.presentablePoolEntries().length;
          _forceScanUntil = performance.now() + 5000;
          flashConnectMsg(n ? `✓ ${n} connected — click again to scan for a new one` : 'no controller found — click again to scan');
          return;
        }
      }
    }
    const after = manager._hidPool.size;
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
// by <uf-controller-roster variant="list">, with this app's diagnostics (position,
// vid:pid, the raw HID string, the per-controller serial) on each row's detail line.
// (`r.seat` is core's older name for the position the app passes through.)
function rosterSub(r) {
  if (r.seat) return `P${r.player ?? '?'} · ${r.seat.role === 'stoker' ? 'Stoker' : 'Captain'}${r.seat.team && r.seat.team !== 'coop' ? ` · team ${r.seat.team === 'a' ? 'blue' : 'red'}` : ''}`;
  if (r.slotted) return r.player != null ? `P${r.player} · no position yet` : 'no position yet';
  return r.kind === 'pool' ? 'WebHID · press a button to join' : 'Gamepad · press a button to join';
}
function ctrlRows(pads) {
  return manager.controllerRoster(pads, { seatOf: rosterInfoOf, includeUnavailable: true }).map((r) => {
    const vp = r.vendorId != null ? { vendorId: r.vendorId, productId: r.productId } : null;
    // The list prints the position badge itself; rows in a position add only the player and team here.
    const lead = r.seat ? `P${r.player ?? '?'}${r.seat.team && r.seat.team !== 'coop' ? ` · team ${r.seat.team === 'a' ? 'blue' : 'red'}` : ''}` : rosterSub(r);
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
  const note = $('cp-note'); if (note) note.textContent = `${n((r) => r.slotted)} slotted · ${n((r) => !r.slotted)} available · ${n((r) => !!r.seat)} in a position · ${n((r) => r.state === 'ready')} ready`;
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
  // A new slot means its player has joined the lobby; it is not put in a position.
  if (type === 'player-controller-slot-bound') { if (state.screen === 'lobby') playerJoined(data.slot); }
  else if (type === 'player-controller-slot-unbound') playerLeft(data.slot);
  // A kept slot's controller became Unavailable or Available again: its position says so.
  else if (type === 'controller-availability-changed' && manager.playerControllerSlotOf(data.controller) && state.screen === 'lobby') render();
});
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
function driveMode(pads) {
  for (const s of manager.playerControllerSlots) {
    const e = primeOrEdges(s, s.effectiveGamepad(pads)); if (!e) continue;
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
    if (L.phase === 'no-position') {            // joined, no position yet (it stays joined)
      if (e.a) takePosition(s.id);                  // A takes a position; only a PS/Home hold unbinds the slot
    } else if (L.phase === 'in-position') {     // in a position
      if (e.a) readyUp(s.id);
      else if (e.b) leavePosition(s.id);            // step out of the position (the slot stays)
      else if (e.left) switchTeam(s.id, -1);
      else if (e.right) switchTeam(s.id, 1);
      else if (e.up || e.down) switchRole(s.id);
    } else if (L.phase === 'ready') {
      if (e.a && allReady()) { goLevel(); return; }   // last confirm — A again launches
      else if (e.b) unready(s.id);
    }
  }
  if (start && allReady()) goLevel();
}

// Every family=auto button prompt follows P1's controller (core identity).
let _glyphKey = '';
function syncGlyphFamily() {
  const p1 = manager.playerControllerSlots[0];
  const id = p1 ? manager.slotIdentity(p1) : null;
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
    // the "Connect" button (connectHidForSlot needs a user gesture); hot-plug
    // of approved devices is handled by wireHidHotplug.
    await manager.autoPoolApprovedHid();
    manager.wireHidHotplug();
  }
  loop();
}

boot();
