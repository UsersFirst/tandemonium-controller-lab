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
//   Controller            { kind, available, playerControllerSlot }
//                         Available or Unavailable, nothing else. A phone that
//                         locks is an Unavailable controller. Whether a slot
//                         holds it is a separate fact (playerControllerSlot).
//   PlayerControllerSlot  { player, controller, how, boundAt }
//                         It exists from bind to unbind. There is no empty
//                         slot and a slot has no state.
//   Player                anything with a `playerControllerSlots` list: the
//                         slots that exist for it (one today; a list, so a
//                         player can later have two controllers). No state.
//
// How long a slot is kept while its controller is Unavailable is the caller's
// timer (blade-app.js: BINDING_GRACE_MS for every kind of controller); when it
// runs out the caller unbinds the slot.
//
// Pure: no DOM, no three, no imports, so it runs in Node tests.
// ============================================================

/** @typedef {{ kind: string, available: boolean, playerControllerSlot: PlayerControllerSlot|null }} Controller */
/** @typedef {{ player: any, controller: Controller, how: 'press' | 'qr' | 'code', boundAt: number }} PlayerControllerSlot */

/**
 * Bind slot: a new PlayerControllerSlot of this player and this controller.
 * Returns the slot; null when the controller is Unavailable or a slot already
 * holds it.
 * @param {{ how?: 'press' | 'qr' | 'code', now?: number }} [opts]
 * @returns {PlayerControllerSlot|null}
 */
export function bindPlayerControllerSlot(player, controller, { how = 'code', now = Date.now() } = {}) {
  if (!player || !controller || !controller.available || controller.playerControllerSlot) return null;
  const slot = { player, controller, how, boundAt: now };
  if (!player.playerControllerSlots) player.playerControllerSlots = [];
  player.playerControllerSlots.push(slot);
  controller.playerControllerSlot = slot;
  return slot;
}

/** Unbind slot: the slot stops existing. Returns true when it existed. */
export function unbindPlayerControllerSlot(slot) {
  if (!slot || !slot.controller || slot.controller.playerControllerSlot !== slot) return false;
  slot.controller.playerControllerSlot = null;
  const list = slot.player.playerControllerSlots;
  const i = list.indexOf(slot);
  if (i >= 0) list.splice(i, 1);
  return true;
}

/**
 * The players, in row order. A controller joins with joinPlayerWithController
 * (that makes a player and binds its slot) and the player is removed when its
 * last slot is unbound.
 *
 * `screen` is the page's own controller. It plays only while nobody else does:
 * it gets a slot when the table is empty and loses it when another controller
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

  /** The player whose slot holds this controller, or null. */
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
   * Make a player and bind its slot to this controller. Returns the player;
   * null when the game is full, the controller is Unavailable, or a slot
   * already holds it.
   * @param {{ how?: 'press' | 'qr' | 'code', now?: number }} [opts]
   */
  joinPlayerWithController(controller, opts = {}) {
    if (!controller || controller === this.screen) return null;
    if (!controller.available || controller.playerControllerSlot || this.full) return null;
    const screenPlayer = this.playerOf(this.screen);
    if (screenPlayer) this._remove(screenPlayer, 'game');
    const player = this._add(controller, opts);
    this.onChange();
    return player;
  }

  /** Unbind the player's slots and remove the player. Returns true when it was playing. */
  removePlayer(player, { reason = 'game' } = {}) {
    if (!this.players.includes(player) || player === this.playerOf(this.screen)) return false;
    this._remove(player, reason);
    this._fillWithScreen();
    this.onChange();
    return true;
  }

  /**
   * Unbind the slot that holds this controller. The player is removed with its
   * last slot. `reason`: 'game' | 'gesture' | 'unavailable'. Returns true when a slot was unbound.
   */
  unbindController(controller, { reason = 'game' } = {}) {
    const slot = controller && controller.playerControllerSlot;
    if (!slot || controller === this.screen) return false;
    const player = slot.player;
    if (player.playerControllerSlots.length <= 1) return this.removePlayer(player, { reason });
    unbindPlayerControllerSlot(slot);
    this.onChange();
    return true;
  }

  _add(controller, opts) {
    const player = this.createPlayer();
    player.playerControllerSlots = [];
    bindPlayerControllerSlot(player, controller, opts);
    this.players.push(player);
    this.onPlayerJoined(player, controller);
    return player;
  }

  _remove(player, reason) {
    for (const s of [...player.playerControllerSlots]) unbindPlayerControllerSlot(s);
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
