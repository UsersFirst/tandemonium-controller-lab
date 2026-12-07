// ============================================================
// MULTI-APP.JS — Dynamic multi-controller overlay view layer
// ============================================================
//
// Thin view on top of controller-core's ControllerManager
// (docs/CONTROLLERS-AND-PLAYERS.md). The manager owns the controllers, the
// players and the PlayerControllerSlots that bind one to the other, WebHID
// access, and sensor fusion. This file only renders them.
//
// DESIGN (dynamic roster): there are no fixed "Press to join" panels. A
// PLAYER n panel is created when a PlayerControllerSlot is bound (the manager's
// 'player-controller-slot-bound' event) and disposed when it is unbound — so
// the grid grows/shrinks with the number of players, up to MAX_PLAYERS slots.
// Every Available controller with no slot shows in the AVAILABLE list (toggled
// by the List button); pressing a button on one binds a slot and gives it its
// own PLAYER panel. A slot whose controller becomes Unavailable is kept for
// UNAVAILABLE_SLOT_KEPT_MS (30 s, the lab apps' shared value): the panel stays,
// marked Unavailable, and the same player plays on if the controller is
// Available again in time. After that the slot is unbound and the panel goes.
//
// WebHID-first: controllers are pooled over WebHID (autoPoolApprovedHid, gate-
// free) and the manager's ingestFrame binds a slot to them on a press; the Gamepad API / XInput is
// the fallback for pads without a WebHID driver (Xbox). A periodic re-pool picks
// up a controller powered on AFTER launch. See [[multi-steam-controller]].
// ============================================================

import { ControllerOverlay, detectControllerType } from '@usersfirst/controller-visualizer';
import { ControllerRegistry, ControllerManager, MAX_CONTROLLERS } from '@usersfirst/controller-core';
import { UNAVAILABLE_SLOT_KEPT_MS } from './slot-grace.js';

// The most PlayerControllerSlots that can exist (shared core constant).
// Panels/canvases are only created for slots that exist, so the real cost
// scales with the players, not this number.
const MAX_PLAYERS = MAX_CONTROLLERS;

// Re-pool interval: a controller powered on after launch streams into an
// already-enumerated interface (no WebHID 'connect' event), so we periodically
// re-run autoPoolApprovedHid to pick it up. Cheap (getDevices + a set check).
const RESCAN_MS = 3000;

const manager = new ControllerManager({
  maxPlayerControllerSlots: MAX_PLAYERS,
  // Every controller's panel is a player of its own and there are no sides:
  // one team that holds as many players as there are slots.
  maxTeams: 1,
  maxPlayersPerTeam: MAX_PLAYERS,
  // Both causes of Unavailable keep the slot for a while: a controller that is
  // switched off or disconnected keeps its player panel for 30 s, then the slot
  // is unbound (a Steam Controller switched off on its Puck no longer keeps a
  // panel forever).
  unbindPlayerControllerSlotAfterUnavailableMs: UNAVAILABLE_SLOT_KEPT_MS,
});
window.__manager = manager;   // DevTools

// ── Per-player accent color (generated for all MAX_PLAYERS) ──
// Golden-angle hue spacing keeps 16 players visually distinct. Applied inline so
// we don't need a CSS class per player.
function playerHue(playerNum) { return Math.round(((playerNum - 1) * 137.508) % 360); }
function applyPlayerColor(root, titleEl, playerNum) {
  const h = playerHue(playerNum);
  root.style.borderColor = `hsla(${h}, 72%, 62%, 0.45)`;
  root.style.boxShadow = `0 0 30px hsla(${h}, 72%, 52%, 0.18) inset`;
  if (titleEl) titleEl.style.color = `hsl(${h}, 72%, 72%)`;
}

/**
 * Tell the main-process HID picker what we already hold, so a device prompt
 * grants a controller we do NOT have. Cheap; call right before prompting.
 */
function publishHeldHidDevices() {
  const api = window.electronAPI;
  if (!api || typeof api.setHeldHidDevices !== 'function') return;
  try { api.setHeldHidDevices(manager.heldHidDescriptors()); } catch { /* not fatal */ }
}

// ── View: one PlayerControllerSlot's panel (created when the slot is bound, disposed when it is unbound) ──

/** Is the slot's controller Available? (Not yet named by the manager: yes.) */
function slotAvailable(slot) { return slot.controller ? slot.controller.available : true; }

class SlotView {
  /** @param {import('@usersfirst/controller-core').PlayerControllerSlot} slot */
  constructor(slot, root) {
    this.slot = slot;
    this.root = root;
    this.playerNum = slot.player.number;
    const playerNum = this.playerNum;
    this._wasCalibrating = false;
    this.canvas = root.querySelector('[data-role="canvas"]');
    this.promptEl = root.querySelector('[data-role="prompt"]');
    this.hintEl = root.querySelector('[data-role="hint"]');
    this.subEl = root.querySelector('[data-role="sub"]');
    this.ringEl = root.querySelector('[data-role="ring"]');
    this.connectBtn = root.querySelector('[data-role="connect-hid"]');
    this.calibBtn = root.querySelector('[data-role="calibrate"]');
    this.diagBtn = root.querySelector('[data-role="diag-toggle"]');
    this.diagEl = root.querySelector('[data-role="diag"]');

    this.overlay = null;
    this.controllerType = 'dualsense';
    this._diagLastUpdate = 0;
    this._unsub = null;

    root.setAttribute('data-slot', slot.id);
    const titleEl = root.querySelector('.slot-title');
    this.titleEl = titleEl;
    if (titleEl) titleEl.textContent = `Player ${playerNum}`;
    applyPlayerColor(root, titleEl, playerNum);

    if (this.connectBtn) {
      this.connectBtn.addEventListener('click', () => {
        publishHeldHidDevices();
        manager.connectHidDevice({ playerControllerSlot: slot }).catch((err) => {
          this.hintEl.textContent = `HID error: ${err.message}`;
        });
      });
    }
    if (this.diagBtn) {
      this.diagBtn.addEventListener('click', () => {
        if (!this.diagEl) return;
        if (this.diagEl.hasAttribute('hidden')) this.diagEl.removeAttribute('hidden');
        else this.diagEl.setAttribute('hidden', '');
      });
    }
    if (this.calibBtn) {
      this.calibBtn.addEventListener('click', () => {
        if (slot.fusion) {
          slot.startGyroCalibration();
          this.hintEl.textContent = 'Calibrating gyro — hold still…';
        }
      });
    }

    // Resize the WebGL renderer whenever THIS panel's canvas changes size. The
    // grid reflows when a player joins/leaves, which resizes every other panel's
    // canvas (CSS) but not its drawing buffer — leaving the 3D model stretched
    // until a manual window nudge. Observing the canvas fixes each panel the
    // instant it reflows. (renderer.setSize(w,h,false) doesn't touch CSS size,
    // so this can't feed back into a ResizeObserver loop.)
    this._resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined' && this.canvas) {
      this._resizeObserver = new ResizeObserver(() => this._resize());
      this._resizeObserver.observe(this.canvas);
    }

    // The slot's own events (ring, WebHID side), until it is unbound.
    this._unsub = slot.on((s, event, data) => this._onSlotEvent(event, data));
    // The view is created from 'player-controller-slot-bound', after the slot's
    // 'hid-bound' — render the current state directly.
    this._renderBound();
    this._renderHidBadge(!!slot.hidDevice);
    this.setAvailable(slotAvailable(slot));
  }

  /** The slot's controller became Unavailable (the slot is kept) or Available again. */
  setAvailable(available) {
    this.root.classList.toggle('unavailable', !available);
    this.hintEl.textContent = available ? 'Hold PS/Home 2s to leave' : 'Unavailable: switch the controller on or reconnect it';
  }

  async initOverlay(controllerType) {
    this.controllerType = controllerType || 'dualsense';
    this.overlay = new ControllerOverlay({
      canvas: this.canvas,
      transparent: true,
      controllerType: this.controllerType,
    });
    await this.overlay.init();
    this._resize();
  }

  dispose() {
    if (this._resizeObserver) { try { this._resizeObserver.disconnect(); } catch {} this._resizeObserver = null; }
    if (this._unsub) { try { this._unsub(); } catch {} this._unsub = null; }
    try { this.overlay?.dispose?.(); } catch {}
    this.overlay = null;
    this.root.remove();
  }

  _resize() {
    if (!this.overlay || !this.canvas) return;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    if (w > 0 && h > 0) this.overlay.resize(w, h);
  }

  _onSlotEvent(event, data) {
    const s = this.slot;
    switch (event) {
      case 'hid-bound':
        this._renderHidBadge(true);
        break;
      case 'hid-unbound':
        this._renderHidBadge(false);
        break;
      case 'ring':
        this._renderRing(s.ringPct);
        break;
      case 'hid-report':
        if (data?.touchpad && this.overlay?.updateTouchpad) {
          this.overlay.updateTouchpad(data.touchpad, data.touchpadButton);
        }
        break;
      // 'player-controller-slot-unbound' is handled by the manager listener below (disposes us).
    }
  }

  _renderBound() {
    const s = this.slot;
    this.root.classList.remove('unbound', 'unavailable');
    this.root.classList.add('bound');
    this.promptEl.textContent = labelForGamepad(s.controllerLabel);
    this.hintEl.textContent = 'Hold PS/Home 2s to leave';
    this.subEl.textContent = (s.controllerId || '').slice(0, 28);

    const idInfo = ControllerRegistry.identifyFromGamepadId(s.controllerLabel || '');
    const desired = idInfo?.controllerProfile || detectControllerType(s.controllerLabel || '') || 'dualsense';
    if (desired !== this.controllerType && this.overlay) {
      this.controllerType = desired;
      this.overlay.setControllerType(desired);
    }
  }

  _renderRing(pct) {
    if (!this.ringEl) return;
    if (pct > 0) {
      this.ringEl.classList.add('visible');
      this.ringEl.style.setProperty('--p', String(pct));
    } else {
      this.ringEl.classList.remove('visible');
      this.ringEl.style.setProperty('--p', '0');
    }
  }

  _renderHidBadge(on) {
    if (!this.connectBtn) return;
    this.connectBtn.classList.toggle('status', on);
    this.connectBtn.textContent = on ? 'Gyro Connected' : 'Connect Gyro (WebHID)';
    if (this.calibBtn) this.calibBtn.style.display = on ? '' : 'none';
  }

  tick(pads) {
    const s = this.slot;
    const available = slotAvailable(s);
    const isCalibrating = !!(s.fusion && s.fusion.calibrating);
    if (this._wasCalibrating && !isCalibrating) {
      s.fusion?.reset();
      this.setAvailable(available);
    }
    this._wasCalibrating = isCalibrating;

    const gp = s.effectiveGamepad(pads);
    const gyroQ = (available && s.fusion) ? s.fusion.orientation : null;
    if (this.overlay) this.overlay.update(gp, gyroQ);
  }
}

function labelForGamepad(gamepadIdString) {
  const idInfo = ControllerRegistry.identifyFromGamepadId(gamepadIdString || '');
  const type = idInfo?.protocol || detectControllerType(gamepadIdString || '');
  if (type === 'steam-controller') return 'Steam Controller connected';
  if (type === 'dualsense') return 'DualSense connected';
  if (type === 'switch-pro') return 'Switch Pro connected';
  if (type === 'xbox') return 'Xbox Controller connected';
  return 'Controller connected';
}

// ── Dynamic view lifecycle ──
// A PLAYER panel exists iff its PlayerControllerSlot does. The manager says
// when: 'player-controller-slot-bound' makes the panel, '-unbound' disposes it
// (however the slot was unbound: PS-hold, or the game), and
// 'controller-availability-changed' marks a kept slot's panel Unavailable.

const slotsContainer = document.getElementById('slots');
const slotTemplate = document.getElementById('slot-template');
const emptyState = document.getElementById('empty-state');
const views = new Map(); // PlayerControllerSlot -> SlotView

function ensureView(slot) {
  if (views.has(slot)) return views.get(slot);
  const fragment = slotTemplate.content.cloneNode(true);
  const root = fragment.querySelector('.slot');
  // Keep the panels in player order, whatever order the slots were bound in.
  const after = [...views.values()].filter((v) => v.playerNum < slot.player.number).pop();
  if (after && after.root.nextSibling) slotsContainer.insertBefore(fragment, after.root.nextSibling);
  else if (!after && slotsContainer.firstChild) slotsContainer.insertBefore(fragment, slotsContainer.firstChild);
  else slotsContainer.appendChild(fragment);
  const view = new SlotView(slot, root);
  views.set(slot, view);
  // Model + gyro: derive the profile from the controller the slot was just bound to.
  const idInfo = ControllerRegistry.identifyFromGamepadId(slot.controllerLabel || '');
  const type = idInfo?.controllerProfile || detectControllerType(slot.controllerLabel || '') || 'dualsense';
  view.initOverlay(type).catch((err) => console.error(`[${slot.id}] overlay init failed`, err));
  return view;
}

function disposeView(slot) {
  const view = views.get(slot);
  if (!view) return;
  view.dispose();
  views.delete(slot);
}

function showEmptyState() { if (emptyState) emptyState.classList.toggle('hidden', views.size > 0); }

manager.on((type, data) => {
  if (type === 'player-controller-slot-bound') ensureView(data.slot);
  else if (type === 'player-controller-slot-unbound') disposeView(data.slot);
  else if (type === 'controller-availability-changed') {
    const slot = manager.playerControllerSlotOf(data.controller);
    const view = slot && views.get(slot);
    if (view) view.setAvailable(data.available);
  }
  showEmptyState();
});

// ── AVAILABLE / PLAYER roster (forwarded to the detached List popout) ──
//
// The List is an independent always-on-top window (kind 'multi-controllers'):
// the button opens it, and rosterRows() is forwarded each frame over IPC. The
// window renders read-only — players join by pressing a button, not by clicking.

const listToggle = document.getElementById('list-toggle');
if (listToggle) {
  listToggle.addEventListener('click', () => {
    if (window.electronAPI && window.electronAPI.openHudWindow) {
      window.electronAPI.openHudWindow('multi-controllers').catch(() => {});
      listToggle.classList.add('open');
    } else {
      console.warn('[multi] List popout needs Electron (window.electronAPI unavailable)');
    }
  });
}

function ctrlName(device) {
  const e = ControllerRegistry.getEntry(device.vendorId, device.productId);
  if (e && e.name) return e.name;
  return device.productName || 'Controller';
}
function vpStr(d) {
  return `${(d.vendorId || 0).toString(16).padStart(4, '0')}:${(d.productId || 0).toString(16).padStart(4, '0')}`;
}
function synthActive(gp) {
  if (!gp) return false;
  for (const b of (gp.buttons || [])) if (b && (b.pressed || (b.value || 0) > 0.5)) return true;
  for (const a of (gp.axes || [])) if (Math.abs(a) > 0.5) return true;
  return false;
}
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Build the roster: every slot that exists (as PLAYER n; "(Unavailable)" while
// its controller is) + every Available WebHID controller with no slot (as
// AVAILABLE). Steam Puck receiver interfaces that never reported are hidden.
function rosterRows() {
  const rows = [];
  for (const slot of manager.playerControllerSlots) {
    const d = slot.hidDevice;
    const n = slot.player.number;
    rows.push({
      name: d ? ctrlName(d) : (labelForGamepad(slot.controllerLabel) || 'Controller'),
      vp: d ? vpStr(d) : '—',
      state: slotAvailable(slot) ? `PLAYER ${n}` : `PLAYER ${n} (Unavailable)`,
      active: synthActive(slot.synthetic),
      sort: n,
    });
  }
  let avail = 1000;
  for (const entry of manager.availableHidEntriesWithoutPlayerControllerSlot()) {   // Available, no slot (core hides idle Puck interfaces)
    const d = entry.device;
    rows.push({
      name: ctrlName(d),
      vp: vpStr(d),
      state: 'AVAILABLE',
      active: synthActive(entry.synthetic),
      sort: avail++,
    });
  }
  rows.sort((a, b) => a.sort - b.sort);
  // Disambiguate identical names (two Steam bodies share name+vid:pid).
  const counts = new Map();
  for (const r of rows) counts.set(r.name, (counts.get(r.name) || 0) + 1);
  const seen = new Map();
  for (const r of rows) {
    if (counts.get(r.name) > 1) { const n = (seen.get(r.name) || 0) + 1; seen.set(r.name, n); r.name = `${r.name} #${n}`; }
  }
  return rows;
}

// Forward the roster to the detached List window each frame (throttled). main.js
// drops the message if the window isn't open, so this is a cheap no-op when the
// popout is closed.
let _listLastUpdate = 0;
function forwardRoster(now) {
  if (!(window.electronAPI && window.electronAPI.sendHudState)) return;
  if (now - _listLastUpdate < 200) return;   // ~5Hz
  _listLastUpdate = now;
  try { window.electronAPI.sendHudState('multi-controllers', rosterRows()); } catch { /* window closed */ }
}

// ── Diagnostics panel (per PLAYER) ──

function hex4(n) { return n != null ? '0x' + n.toString(16).padStart(4, '0') : '—'; }

function renderSlotDiagnostics(view, pads) {
  if (!view.diagEl || view.diagEl.hasAttribute('hidden')) return;
  const now = performance.now();
  if (now - view._diagLastUpdate < 160) return;
  view._diagLastUpdate = now;

  const s = view.slot;
  const gp = s.gamepadIndex != null ? pads[s.gamepadIndex] : null;
  const synth = s.synthetic;
  const hid = s.hidDevice;
  const driver = s.driver;

  const pressedSynth = synth ? synth.buttons.map((b, i) => b.pressed ? i : -1).filter((i) => i >= 0) : [];
  const axesSynth = synth ? synth.axes.map((a) => a.toFixed(2)).join(', ') : '';

  const lines = [];
  lines.push(`<span class="k">── WebHID ──</span>`);
  if (hid) {
    lines.push(`<span class="k">product  </span> <span class="v">${escapeHtml(hid.productName || '(unnamed)')}</span>`);
    lines.push(`<span class="k">vid:pid  </span> <span class="v">${hex4(hid.vendorId)}:${hex4(hid.productId)}</span>`);
    lines.push(`<span class="k">driver   </span> <span class="ok">${escapeHtml(driver?.entry?.name || '?')}</span>  <span class="k">conn</span> <span class="v">${escapeHtml(driver?.connectionType || '?')}</span>`);
    const gyroOk = s.fusion && s.fusion._lastGyroTime > 0 && !s.fusion.calibrating;
    lines.push(`<span class="k">gyro     </span> ${gyroOk ? '<span class="ok">integrating</span>' : (s.fusion?.calibrating ? '<span class="warn">calibrating…</span>' : '<span class="warn">idle</span>')}`);
    lines.push(`<span class="k">synth    </span> pressed=[<span class="v">${pressedSynth.join(',')}</span>] axes=[<span class="v">${escapeHtml(axesSynth)}</span>]`);
  } else {
    lines.push(`<span class="warn">no HID bound</span>`);
  }
  if (gp) lines.push(`<span class="k">gamepad  </span> <span class="v">${escapeHtml(gp.id)}</span>`);

  view.diagEl.innerHTML = lines.join('\n');
}

// ── Debug strip ──

const debugEl = document.getElementById('debug-readout');

function renderDebugStrip(pads) {
  if (!debugEl || debugEl.classList.contains('hidden')) return;
  const lines = [`player controller slots: ${manager.playerControllerSlots.length}/${manager.maxPlayerControllerSlots}`];
  for (const v of views.values()) {
    const s = v.slot;
    const pressed = [];
    if (s.synthetic) for (let b = 0; b < s.synthetic.buttons.length; b++) if (s.synthetic.buttons[b].pressed) pressed.push(b);
    lines.push(`  Player ${v.playerNum} [${slotAvailable(s) ? 'Available' : 'Unavailable: ' + (s.controller ? s.controller.unavailableBecause : '?')}] ${s.hidDevice?.productName || '?'} pressed=[${pressed.join(',')}]`);
  }
  lines.push(`WebHID pool (no slot): ${manager.hidEntriesWithoutPlayerControllerSlot().length}`);
  for (const entry of manager.hidEntriesWithoutPlayerControllerSlot()) {
    const streaming = entry.hidActiveSince > 0;
    const fan = entry.driver?.constructor?.needsSiblingFanout ? ' fanout' : '';
    lines.push(`  [pool] ${entry.device.productName || '?'} ${vpStr(entry.device)}${fan} streaming=${streaming}`);
  }
  const seen = pads.filter(Boolean).length;
  lines.push(`gamepad-api pads: ${seen}`);
  debugEl.textContent = lines.join('\n');
}

// ── Wiring ──

async function boot() {
  window.addEventListener('resize', () => views.forEach((v) => v._resize()));

  if (navigator.hid) {
    // WebHID-first: pool every approved, known device (gate-free). Hot-plug of
    // approved devices + the periodic rescan keep the pool fresh.
    await manager.autoPoolApprovedHid();
    manager.wireHidHotplug();
    setInterval(() => { manager.autoPoolApprovedHid().catch(() => {}); }, RESCAN_MS);
  }

  loop();
}

function loop() {
  const now = performance.now();
  const pads = (navigator.getGamepads && navigator.getGamepads()) || [];

  manager.ingestFrame(pads, now);   // binds and unbinds slots; the manager listener above follows

  for (const v of views.values()) {
    v.tick(pads);
    renderSlotDiagnostics(v, pads);
  }

  forwardRoster(now);
  renderDebugStrip(pads);

  requestAnimationFrame(loop);
}

boot();
