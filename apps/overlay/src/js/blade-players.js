// ============================================================
// BLADE-PLAYERS.JS — Energy Blade's own players (lab #176)
// ============================================================
//
// Energy Blade keeps players of its own, because its controllers come from
// three places: gyro controllers (controller-core's manager), phone
// controllers (blade-net.js) and the page itself (mouse, touch or this phone's
// motion). This file is the model of docs/CONTROLLERS-AND-PLAYERS.md for them,
// with the same names controller-core uses:
//
//   Controller            { kind, presence, playerControllerSlot }
//                         presence 'present' | 'gone'; it is Available when it
//                         is present and in no slot, Slotted when it is in one.
//   PlayerControllerSlot  { player, controller, binding: { how, boundAt } | null, connected }
//   Player                anything with a `playerControllerSlots` list (one
//                         entry today; the list is there for a second controller)
//
// Pure: no DOM, no three, no imports, so it runs in Node tests.
// ============================================================

/** @typedef {{ kind: string, presence: string, playerControllerSlot: any }} Controller */

/** An unbound slot on `player`. */
export function makePlayerControllerSlot(player = null) {
  return { player, controller: null, binding: null, connected: false };
}

/** @returns {'unavailable' | 'available' | 'slotted'} */
export function controllerAvailability(controller) {
  if (!controller || controller.presence !== 'present') return 'unavailable';
  return controller.playerControllerSlot ? 'slotted' : 'available';
}

/**
 * Bind slot: put a controller in an unbound slot. Returns the slot, or null
 * when the slot is bound or the controller is already in a slot.
 * @param {{ how?: 'press' | 'qr' | 'code', now?: number }} [opts]
 */
export function bindPlayerControllerSlot(slot, controller, { how = 'code', now = Date.now() } = {}) {
  if (!slot || !controller || slot.binding || controller.playerControllerSlot) return null;
  slot.controller = controller;
  slot.binding = { how, boundAt: now };
  slot.connected = controller.presence === 'present';
  controller.playerControllerSlot = slot;
  return slot;
}

/** Unbind slot: take its controller out. Returns true when a bound slot was unbound. */
export function unbindPlayerControllerSlot(slot, { reason = 'game' } = {}) {
  if (!slot || !slot.binding) return false;
  const c = slot.controller;
  if (c && c.playerControllerSlot === slot) c.playerControllerSlot = null;
  slot.controller = null;
  slot.binding = null;
  slot.connected = false;
  slot.unbindReason = reason;
  return true;
}

/** @returns {'joined' | 'waiting' | 'left'} */
export function participation(player) {
  if (!player || player.left) return 'left';
  return player.playerControllerSlots.some((s) => s.connected) ? 'joined' : 'waiting';
}

/**
 * The players taking part, in row order. A controller joins with
 * joinPlayerWithController (that makes its player and binds the player's slot)
 * and its player leaves when that slot is unbound.
 *
 * `screen` is the page's own controller. It plays only while nobody else does:
 * it is slotted when the table is empty and unbound when another controller
 * joins. It does not count toward `max`.
 */
export class PlayerTable {
  /**
   * @param {{ max?: number, screen?: Controller|null, createPlayer?: () => any,
   *   onPlayerJoined?: (player: any, controller: Controller) => void,
   *   onPlayerLeft?: (player: any, reason: string) => void,
   *   onChange?: () => void }} [opts]
   */
  constructor({ max = 4, screen = null, createPlayer = () => ({}), onPlayerJoined = () => {}, onPlayerLeft = () => {}, onChange = () => {} } = {}) {
    Object.assign(this, { max, screen, createPlayer, onPlayerJoined, onPlayerLeft, onChange });
    /** @type {any[]} the same array for the table's whole life */
    this.players = [];
  }

  /** The player a controller is slotted on, or null. */
  playerOf(controller) {
    const slot = controller && controller.playerControllerSlot;
    return (slot && slot.player) || null;
  }

  /** Players that are not the page itself. */
  get count() { return this.players.filter((p) => p !== this.playerOf(this.screen)).length; }
  get full() { return this.count >= this.max; }

  /** Call once at the start: with nobody else, the page itself plays. */
  start() {
    if (this._fillWithScreen()) this.onChange();
  }

  /**
   * Bind a new player's slot to this controller. Returns the player; null when
   * the game is full, or the controller is not Available.
   * @param {{ how?: 'press' | 'qr' | 'code', now?: number }} [opts]
   */
  joinPlayerWithController(controller, opts = {}) {
    if (controller === this.screen) return null;
    if (controllerAvailability(controller) !== 'available' || this.full) return null;
    const screenPlayer = this.playerOf(this.screen);
    if (screenPlayer) this._remove(screenPlayer, 'game');
    const player = this._add(controller, opts);
    this.onChange();
    return player;
  }

  /** Unbind the player's slots; the player leaves. Returns true when it was playing. */
  leavePlayer(player, { reason = 'left' } = {}) {
    if (!this.players.includes(player) || player === this.playerOf(this.screen)) return false;
    this._remove(player, reason);
    this._fillWithScreen();
    this.onChange();
    return true;
  }

  /** Unbind the slot this controller is in (its player leaves with its last slot). */
  unbindController(controller, opts = {}) {
    const player = this.playerOf(controller);
    return player ? this.leavePlayer(player, opts) : false;
  }

  /** A controller's presence changed: its slot's `connected` follows. Returns true when one changed. */
  refreshConnected() {
    let changed = false;
    for (const p of this.players) for (const s of p.playerControllerSlots) {
      const now = !!s.binding && !!s.controller && s.controller.presence === 'present';
      if (now !== s.connected) { s.connected = now; changed = true; }
    }
    return changed;
  }

  _add(controller, opts) {
    const player = this.createPlayer();
    player.left = false;
    player.playerControllerSlots = [makePlayerControllerSlot(player)];
    bindPlayerControllerSlot(player.playerControllerSlots[0], controller, opts);
    this.players.push(player);
    this.onPlayerJoined(player, controller);
    return player;
  }

  _remove(player, reason) {
    for (const s of player.playerControllerSlots) unbindPlayerControllerSlot(s, { reason });
    player.left = true;
    const i = this.players.indexOf(player);
    if (i >= 0) this.players.splice(i, 1);
    this.onPlayerLeft(player, reason);
  }

  _fillWithScreen() {
    if (this.players.length || !this.screen) return false;
    this._add(this.screen, { how: 'code' });
    return true;
  }
}
