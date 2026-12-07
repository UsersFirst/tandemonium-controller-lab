// ============================================================
// Player, Controller, PlayerControllerSlot — the model of
// docs/CONTROLLERS-AND-PLAYERS.md, and the older API beside it
// ============================================================
//
// A controller is Available or Unavailable. A PlayerControllerSlot is the
// binding of one controller to one player and exists from bind to unbind. A
// player has zero or more slots and no state.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { ControllerManager, Slot, PlayerControllerSlot, Player } from '../src/manager.js';
import { readFileSync } from 'node:fs';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
/** Every manager-level event, as [type, data]. */
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
/** Every event on one pre-made place (the older per-slot listeners). */
const record = (slot) => { const log = []; slot.on((s, reason, data) => log.push([reason, data])); return log; };
const names = (log) => log.map(([r]) => r);
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);

// ── Controller: Available or Unavailable ──

test('controller.available, unavailableBecause and msSinceLastReport', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { releaseSilentSeats: false } }, (rig) => {
    rig.tick(50);
    const idle = rig.mgr.unitForDevice(rig.hid.device('idle'));
    const body = rig.mgr.unitForDevice(rig.hid.device('body-1'));
    assert.deepEqual([idle.available, idle.unavailableBecause, idle.presence], [false, 'never-reported', 'discovered']);
    assert.equal(idle.msSinceLastReport, Infinity);
    assert.deepEqual([body.available, body.unavailableBecause, body.presence], [true, null, 'present']);
    assert.ok(body.msSinceLastReport < 50, 'a controller that reports continuously reported just now');

    rig.hid.silence('body-1', true);
    rig.tick(500);
    assert.equal(body.available, true, 'inside the detection time it is still Available');
    assert.ok(body.msSinceLastReport >= 450, 'a game can read the silence sooner');
    rig.tick(rig.mgr.controllerUnavailableAfterMs);
    assert.deepEqual([body.available, body.unavailableBecause, body.presence], [false, 'stopped-reporting', 'silent']);

    rig.hid.silence('body-1', false);
    rig.tick(100);
    assert.deepEqual([body.available, body.unavailableBecause], [true, null]);
  });
});

test('a pad that reports only on change stays Available while it lies still; unplugged it is disconnected', async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const pad = rig.mgr.unitForPad(x);
    rig.tick(rig.mgr.controllerUnavailableAfterMs * 2);
    assert.equal(pad.available, true);
    assert.ok(pad.msSinceLastReport >= rig.mgr.controllerUnavailableAfterMs, 'no change for a long time is not Unavailable');
    rig.pads.unplug(x);
    rig.tick(50);
    assert.deepEqual([pad.available, pad.unavailableBecause, pad.presence], [false, 'disconnected', 'gone']);
  });
});

test("'controller-availability-changed' is sent once per change, with the cause", async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { releaseSilentSeats: false } }, (rig) => {
    const log = recordMgr(rig.mgr);
    rig.tick(50);
    const body = rig.mgr.unitForDevice(rig.hid.device('body-1'));
    assert.deepEqual(of(log, 'controller-availability-changed'), [], 'already Available before we listened; a never-reported interface says nothing');

    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const pad = rig.mgr.unitForPad(x);
    assert.deepEqual(of(log, 'controller-availability-changed'), [{ controller: pad, available: true, unavailableBecause: null }]);

    rig.hid.silence('body-1', true);
    rig.tick(rig.mgr.controllerUnavailableAfterMs + 500);
    rig.hid.silence('body-1', false);
    rig.tick(100);
    rig.pads.unplug(x);
    rig.tick(100);
    assert.deepEqual(of(log, 'controller-availability-changed').slice(1), [
      { controller: body, available: false, unavailableBecause: 'stopped-reporting' },
      { controller: body, available: true, unavailableBecause: null },
      { controller: pad, available: false, unavailableBecause: 'disconnected' },
    ]);
  });
});

test('mgr.on(type, fn) hears one event type and its return value stops it', async () => {
  await withRig({}, (rig) => {
    const seen = [];
    const off = rig.mgr.on('player-controller-slot-bound', (data) => seen.push(data.slot));
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    assert.deepEqual(seen, rig.mgr.playerControllerSlots);
    off();
    rig.mgr.unbindPlayerControllerSlot(seen[0], { now: rig.now });
    rig.tick(rig.mgr.opts.reclaimCooldownMs + 100);
    pressA(rig, x);
    assert.equal(rig.mgr.playerControllerSlots.length, 1, 'a new slot was bound');
    assert.equal(seen.length, 1, 'and the stopped listener did not hear it');
  });
});

test('controllers(): every Available controller, and every Unavailable one a slot holds', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { releaseSilentSeats: false } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');   // not an XInput pad: it can't be Steam's copy of the Steam Controller
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    const idle = mgr.unitForDevice(rig.hid.device('idle'));
    const body = mgr.unitForDevice(rig.hid.device('body-1'));
    const padX = mgr.unitForPad(x);
    const padY = mgr.unitForPad(y);
    assert.deepEqual(new Set(mgr.controllers()), new Set([body, padX, padY]));
    assert.equal(mgr.allControllers().includes(idle), true, 'allControllers() is the diagnostic list');

    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    pressA(rig, x);
    assert.equal(mgr.playerControllerSlots.length, 2);

    // Unavailable with a slot: listed. Unavailable with no slot: not listed.
    rig.hid.silence('body-1', true);
    rig.pads.unplug(x);
    rig.pads.unplug(y);
    rig.tick(mgr.controllerUnavailableAfterMs + 500);
    assert.deepEqual([body.available, padX.available, padY.available], [false, false, false]);
    assert.deepEqual(new Set(mgr.controllers()), new Set([body, padX]));
    assert.equal(mgr.playerControllerSlotOf(padX).controller, padX, 'the slot still names its disconnected controller');
    assert.equal(mgr.playerControllerSlotOf(padY), null);
  });
});

// ── PlayerControllerSlot: exists from bind to unbind ──

test('no slot and no player exist until a controller is bound', async () => {
  await withRig({}, (rig) => {
    assert.deepEqual(rig.mgr.playerControllerSlots, []);
    assert.deepEqual(rig.mgr.players, []);
    assert.equal(rig.mgr.maxPlayerControllerSlots, 4);
    assert.equal(rig.mgr.slots.length, 4, 'the older list keeps the pre-made places');
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    assert.deepEqual(rig.mgr.playerControllerSlots, [], 'an Available controller has no slot');
    assert.equal(rig.mgr.playerControllerSlotOf(rig.mgr.unitForPad(x)), null);
  });
});

test('a press creates the slot and its player; the older event comes first', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const p1 = record(mgr.getSlot('P1'));
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);

    const [slot] = mgr.playerControllerSlots;
    assert.ok(slot instanceof PlayerControllerSlot);
    assert.equal(mgr.playerControllerSlots.length, 1);
    assert.equal(slot.exists, true);
    assert.equal(slot.how, 'press');
    assert.equal(slot.boundAt <= rig.now && slot.boundAt > 1000, true);
    assert.equal(slot.controller, mgr.unitForPad(x));
    assert.equal(slot.controller.available, true);
    assert.ok(slot.player instanceof Player);
    assert.deepEqual([slot.player.id, slot.player.number], ['P1', 1]);
    assert.deepEqual(mgr.players, [slot.player]);
    assert.deepEqual(slot.player.playerControllerSlots, [slot]);
    assert.deepEqual(mgr.playerControllerSlotsOf(slot.player), [slot]);
    assert.equal(mgr.playerControllerSlotOf(slot.controller), slot);
    assert.equal(Object.keys(slot.player).includes('participation'), false, 'a player has no state (participation is a deprecated getter)');
    assert.equal('state' in slot, false, 'a slot has no state');

    assert.deepEqual(of(log, 'player-controller-slot-bound'), [{ slot }]);
    assert.deepEqual(names(p1).filter((r) => r === 'claimed' || r.startsWith('player-')), ['claimed', 'player-controller-slot-bound']);
    // The pre-made place (older API) and the slot describe the same binding.
    assert.equal(mgr.getSlot('P1').state, 'claimed');
    assert.equal(mgr.getSlot('P1').playerControllerSlot, slot);
    assert.equal(slot.id, 'P1');
  });
});

test('bindPlayerControllerSlot(player, controller) creates the slot; a controller is in at most one', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    assert.equal(mgr.autoClaimSuspended, true, 'the setting is the inverse of autoClaimSuspended');
    const log = recordMgr(mgr);
    const x = rig.pads.plug('xbox');
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    assert.deepEqual(mgr.playerControllerSlots, [], 'a press binds nothing while the setting is off');

    const ann = mgr.addPlayer({ name: 'Ann' });
    const bob = mgr.addPlayer({ id: 'bob', name: 'Bob', colour: '#f00' });
    assert.deepEqual([ann.id, ann.number, ann.name], ['P1', 1, 'Ann']);
    assert.deepEqual([bob.id, bob.number, bob.colour], ['bob', 2, '#f00']);
    assert.equal(mgr.addPlayer({ id: 'bob' }), null, 'ids are unique');

    const slot = mgr.bindPlayerControllerSlot(bob, mgr.unitForPad(x), { how: 'qr' });
    assert.ok(slot instanceof PlayerControllerSlot);
    assert.deepEqual([slot.player, slot.controller, slot.how], [bob, mgr.unitForPad(x), 'qr']);
    assert.deepEqual(bob.playerControllerSlots, [slot]);
    assert.deepEqual(ann.playerControllerSlots, []);
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.deepEqual(of(log, 'player-controller-slot-bound'), [{ slot }]);

    assert.equal(mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(x)), null, 'the controller is already in a slot');
    assert.equal(mgr.bindPlayerControllerSlot('nobody', mgr.unitForPad(y)), null, 'not one of mgr.players');
    assert.equal(mgr.bindPlayerControllerSlot(new Player('ghost', 9), mgr.unitForPad(y)), null, 'not one of mgr.players');
    assert.equal(mgr.bindPlayerControllerSlot(ann, null), null);
    const byId = mgr.bindPlayerControllerSlot('P1', mgr.unitForPad(y));
    assert.equal(byId.player, ann, 'a player can be named by its id');
    assert.equal(byId.how, 'code');
  });
});

test('the …ToGamepad, …ToHidDevice and …ToFirstAvailableGamepad variants take a player and return the slot', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    const ann = mgr.addPlayer();
    const bob = mgr.addPlayer();
    const cat = mgr.addPlayer();

    const first = mgr.bindPlayerControllerSlotToFirstAvailableGamepad(ann, rig.pads.snapshot());
    assert.ok(first instanceof PlayerControllerSlot);
    assert.deepEqual([first.player, first.gamepadIndex], [ann, x]);
    assert.equal(mgr.bindPlayerControllerSlotToGamepad(bob, rig.pads.snapshot()[x], rig.pads.snapshot()), null, 'that pad is in a slot');

    const hid = mgr.bindPlayerControllerSlotToHidDevice(bob, rig.hid.device('body-1'), { how: 'qr' });
    assert.ok(hid instanceof PlayerControllerSlot);
    assert.deepEqual([hid.player, hid.hidDevice, hid.how], [bob, rig.hid.device('body-1'), 'qr']);
    assert.ok(hid.driver && hid.fusion, "the slot gives the controller's WebHID side");

    mgr.unbindPlayerControllerSlot(first, { now: rig.now });
    rig.tick(50);
    const again = mgr.bindPlayerControllerSlotToGamepad(cat, rig.pads.snapshot()[x], rig.pads.snapshot());
    assert.ok(again instanceof PlayerControllerSlot);
    assert.equal(again.player, cat);
  });
});

test('unbindPlayerControllerSlot removes the slot; it keeps saying what it was', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    const { player, controller } = slot;
    const own = [];
    slot.on((s, event, data) => own.push([event, s, data]));
    const p1 = record(mgr.getSlot('P1'));

    assert.equal(mgr.unbindPlayerControllerSlot(slot, { reason: 'left', now: rig.now }), true);
    assert.deepEqual(mgr.playerControllerSlots, []);
    assert.equal(slot.exists, false);
    assert.deepEqual([slot.player, slot.controller, slot.how], [player, controller, 'press'], 'still readable');
    assert.equal(slot.driver, null);
    assert.equal(mgr.playerControllerSlotOf(controller), null);
    assert.equal(controller.available, true, 'unbinding says nothing about the controller');
    assert.deepEqual(mgr.players, [], 'the lobby default: the player goes with its last slot');
    assert.deepEqual(player.playerControllerSlots, []);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot, reason: 'left' }]);
    assert.deepEqual(own, [['player-controller-slot-unbound', slot, { slot, reason: 'left' }]], "the slot's own listeners hear it, without the older events");
    assert.deepEqual(names(p1), ['released', 'player-controller-slot-unbound']);
    assert.equal(mgr.getSlot('P1').releaseReason, 'left');
    assert.equal(mgr.unbindPlayerControllerSlot(slot), false, 'it no longer exists');

    // A new press makes a new slot (and a new player); the old one stays as it was.
    rig.tick(mgr.opts.reclaimCooldownMs + 100);
    pressA(rig, x);
    const [next] = mgr.playerControllerSlots;
    assert.ok(next, 'a new slot');
    assert.notEqual(next, slot);
    assert.notEqual(next.player, player);
    assert.equal(slot.exists, false);
    assert.equal(own.length, 1, 'a listener of the old slot hears nothing of the new one');
  });
});

test('the leave gesture unbinds with reason gesture', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const x = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    const rings = [];
    slot.on((s, event) => { if (event === 'ring') rings.push(s.ringPct); });
    rig.pads.hold(x, 'HOME', true);
    rig.tick(mgr.opts.releaseHoldMs + 100);
    rig.pads.hold(x, 'HOME', false);
    rig.tick(50);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot, reason: 'gesture' }]);
    assert.ok(rings.length > 2 && rings.some((p) => p > 50), 'the slot told its listeners how far the hold was');
    assert.equal(mgr.getSlot('P1').releaseReason, 'gesture');
  });
});

test('joinPlayerWithController makes the player and binds its slot in one step', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('dualsense');
    rig.tick(50);
    const p1 = mgr.joinPlayerWithController(mgr.unitForPad(a));
    const p2 = mgr.joinPlayerWithController(mgr.unitForPad(b), { how: 'qr' });
    assert.deepEqual([p1.id, p2.id], ['P1', 'P2']);
    assert.deepEqual(mgr.players, [p1, p2]);
    assert.equal(p2.playerControllerSlots[0].how, 'qr');
    assert.equal(mgr.joinPlayerWithController(mgr.unitForPad(a)), null, 'already in a slot');
    assert.deepEqual(mgr.players, [p1, p2], 'a refused join makes no player');
  });
});

// ── Player: zero or more slots, no state ──

test('a player can exist with zero slots: addPlayer, removePlayer', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const ann = mgr.addPlayer({ name: 'Ann' });
    assert.deepEqual(mgr.players, [ann]);
    assert.deepEqual(ann.playerControllerSlots, []);
    assert.deepEqual(mgr.playerControllerSlots, []);
    assert.equal(mgr.removePlayer(ann), true);
    assert.deepEqual(mgr.players, []);
    assert.equal(mgr.removePlayer(ann), false);

    // Removing a player unbinds its slots first.
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const bob = mgr.addPlayer();
    const slot = mgr.bindPlayerControllerSlot(bob, mgr.unitForPad(x));
    assert.equal(mgr.removePlayer(bob, { now: rig.now }), true);
    assert.equal(slot.exists, false);
    assert.deepEqual(mgr.playerControllerSlots, []);
    assert.deepEqual(mgr.players, []);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot, reason: 'game' }]);
  });
});

test('removePlayerWhenLastPlayerControllerSlotUnbound false: the player outlasts its slot and takes a new controller', async () => {
  await withRig({ manager: { removePlayerWhenLastPlayerControllerSlotUnbound: false } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    const [first] = mgr.playerControllerSlots;
    const player = first.player;
    player.score = 7;

    mgr.unbindPlayerControllerSlot(first, { now: rig.now });
    assert.deepEqual(mgr.players, [player], 'kept, with no slots');
    assert.deepEqual(player.playerControllerSlots, []);

    const second = mgr.bindPlayerControllerSlot(player, mgr.unitForPad(y));
    assert.ok(second, 'the same player binds another controller');
    assert.notEqual(second, first);
    assert.equal(second.player.score, 7);
    assert.deepEqual(mgr.players, [player]);
  });
});

test('a player can hold more than one slot; each controller is still in at most one', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    const ann = mgr.addPlayer();
    const a = mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(x));
    const b = mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(y));
    assert.deepEqual(ann.playerControllerSlots, [a, b]);
    assert.deepEqual(mgr.players, [ann]);
    mgr.unbindPlayerControllerSlot(a, { now: rig.now });
    assert.deepEqual(mgr.players, [ann], 'not its last slot');
    mgr.unbindPlayerControllerSlot(b, { now: rig.now });
    assert.deepEqual(mgr.players, []);
  });
});

test('maxPlayerControllerSlots is the limit: a bind past it is refused, by code or by press', async () => {
  await withRig({ manager: { maxPlayerControllerSlots: 1 } }, (rig) => {
    const mgr = rig.mgr;
    assert.equal(mgr.maxPlayerControllerSlots, 1);
    const x = rig.pads.plug('xbox');
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    pressA(rig, y);
    assert.equal(mgr.playerControllerSlots.length, 1, 'the second press binds nothing');
    const ann = mgr.addPlayer();
    assert.equal(mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(y)), null);
    assert.equal(mgr.joinPlayerWithController(mgr.unitForPad(y)), null);

    mgr.maxPlayerControllerSlots = 2;
    assert.ok(mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(y)));
    assert.equal(mgr.playerControllerSlots.length, 2);
  });
});

test('the maxPlayerControllerSlots option makes that many places; raising it later makes more', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 3 });
  assert.deepEqual(mgr.slots.map((s) => s.id), ['P1', 'P2', 'P3']);
  mgr.maxPlayerControllerSlots = 5;
  assert.deepEqual(mgr.slots.map((s) => s.id), ['P1', 'P2', 'P3', 'P4', 'P5']);
  assert.equal(new ControllerManager().maxPlayerControllerSlots, 2, 'the older default: two places');
});

// ── The two timers ──

test('controllerUnavailableAfterMs is the detection time (silentAfterMs)', () => {
  const mgr = new ControllerManager({ controllerUnavailableAfterMs: 2500 });
  assert.equal(mgr.opts.silentAfterMs, 2500);
  assert.equal(mgr.controllerUnavailableAfterMs, 2500);
  mgr.controllerUnavailableAfterMs = 1000;
  assert.equal(mgr.opts.silentAfterMs, 1000);
  assert.equal(new ControllerManager().controllerUnavailableAfterMs, 4000);
});

/** One Steam Controller (reports continuously) and one Switch Pro pad (reports on change), each in a slot. */
async function withTwoSlots(manager, fn) {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    pressA(rig, x);
    const steam = mgr.playerControllerSlotOf(mgr.unitForDevice(rig.hid.device('body-1')));
    const pad = mgr.playerControllerSlotOf(mgr.unitForPad(x));
    assert.ok(steam && pad, 'both controllers bound a slot');
    const log = recordMgr(mgr);
    /** Switch the Steam Controller off and wait until it is detected Unavailable. */
    const stopReporting = () => { rig.hid.silence('body-1', true); rig.tick(mgr.controllerUnavailableAfterMs + 100); };
    fn({ rig, mgr, x, steam, pad, log, stopReporting });
  });
}

test('unbindPlayerControllerSlotAfterUnavailableMs null (default): stopped-reporting follows releaseSilentSeats; disconnected is kept', async () => {
  await withTwoSlots({}, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    assert.equal(mgr.unbindPlayerControllerSlotAfterUnavailableMs, null);
    assert.equal(mgr.releaseSilentSeats, true);
    stopReporting();
    assert.equal(steam.exists, false, 'releaseSilentSeats true: unbound at once');
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot: steam, reason: 'unavailable' }]);
    assert.equal(rig.mgr.getSlot(steam.id).releaseReason, 'silent', 'the older reason is unchanged');

    rig.pads.unplug(x);
    rig.tick(60_000);
    assert.equal(pad.exists, true, 'a disconnected controller keeps its slot, however long');
    assert.equal(pad.controller.available, false);
    assert.equal(pad.controller.unavailableBecause, 'disconnected');
  });
  await withTwoSlots({ releaseSilentSeats: false }, ({ rig, steam, stopReporting }) => {
    stopReporting();
    rig.tick(60_000);
    assert.equal(steam.exists, true, 'releaseSilentSeats false: kept');
    assert.equal(steam.controller.available, false);
  });
});

test('unbindPlayerControllerSlotAfterUnavailableMs 0: both causes unbind as soon as the controller is Unavailable', async () => {
  // releaseSilentSeats false shows the number overrides the older flag.
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: 0, releaseSilentSeats: false }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    stopReporting();
    assert.equal(steam.exists, false);
    rig.pads.unplug(x);
    rig.tick(50);
    assert.equal(pad.exists, false);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot: steam, reason: 'unavailable' }, { slot: pad, reason: 'unavailable' }]);
    assert.deepEqual(mgr.players, []);

    // Available again with no slot: it needs a press to bind a new one.
    rig.pads.replug(x);
    rig.tick(200);
    assert.deepEqual(mgr.playerControllerSlots, []);
    pressA(rig, x);
    assert.equal(mgr.playerControllerSlots.length, 1);
  });
});

test('unbindPlayerControllerSlotAfterUnavailableMs a duration: kept that long, then unbound; back in time keeps the slot', async () => {
  // releaseSilentSeats true shows the number overrides the older flag the other way too.
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: 3000, releaseSilentSeats: true }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    // Back in time: the same slot, the same player, no press.
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(1500);
    assert.deepEqual([steam.exists, pad.exists], [true, true]);
    assert.deepEqual([steam.controller.available, pad.controller.available], [false, false]);
    rig.hid.silence('body-1', false);
    rig.pads.replug(x);
    rig.tick(200);
    assert.deepEqual([steam.exists, pad.exists], [true, true]);
    assert.deepEqual([steam.controller.available, pad.controller.available], [true, true]);
    assert.deepEqual(mgr.playerControllerSlots.length, 2);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), []);
    assert.deepEqual(of(log, 'player-controller-slot-bound'), [], 'coming back is not a new slot');

    // The timer starts again from the next time it is Unavailable.
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(2000);
    assert.deepEqual([steam.exists, pad.exists], [true, true]);
    rig.tick(1500);
    assert.deepEqual([steam.exists, pad.exists], [false, false]);
    assert.deepEqual(of(log, 'player-controller-slot-unbound').map((d) => d.reason), ['unavailable', 'unavailable']);
  });
});

test('unbindPlayerControllerSlotAfterUnavailableMs Infinity: both causes keep the slot until the game unbinds it', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: Infinity, releaseSilentSeats: true }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(120_000);
    assert.deepEqual([steam.exists, pad.exists], [true, true]);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), []);
    // The setting is writable: a game going back to its lobby frees them.
    mgr.unbindPlayerControllerSlotAfterUnavailableMs = 0;
    rig.tick(50);
    assert.deepEqual([steam.exists, pad.exists], [false, false]);
  });
});

test('a WebHID controller that disconnects: its slot is kept and names it; the time setting unbinds it', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: 2000 } }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const [slot] = mgr.playerControllerSlots;
    const controller = slot.controller;
    const log = recordMgr(mgr);
    rig.hid.disconnect('body-1');
    rig.tick(100);
    assert.equal(slot.exists, true);
    assert.equal(slot.controller, controller);
    assert.deepEqual([controller.available, controller.unavailableBecause], [false, 'disconnected']);
    assert.deepEqual(of(log, 'controller-availability-changed'), [{ controller, available: false, unavailableBecause: 'disconnected' }]);
    assert.equal(mgr.controllers().includes(controller), true);
    rig.tick(2000);
    assert.equal(slot.exists, false);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot, reason: 'unavailable' }]);
  });
});

test('a disconnected controller that returns plays on in the same slot, for the same player, with no press', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    const player = slot.player;
    const log = recordMgr(mgr);

    rig.pads.unplug(x);
    rig.tick(100);
    assert.equal(mgr.getSlot('P1').state, 'orphan', 'the older state of the pre-made place');
    assert.equal(slot.exists, true);
    assert.equal(slot.controller.available, false);
    assert.deepEqual(mgr.players, [player], 'the player is still there');

    rig.pads.replug(x);
    rig.tick(100);
    assert.deepEqual(mgr.playerControllerSlots, [slot], 'the same slot');
    assert.equal(slot.player, player);
    assert.equal(slot.controller.available, true);
    assert.equal(slot.controller, mgr.unitForPad(x));
    assert.deepEqual(names(log), ['controller-availability-changed', 'controller-availability-changed'], 'no bound or unbound event');
    assert.deepEqual(of(log, 'controller-availability-changed').map((d) => d.available), [false, true]);
  });
});

test("inside a 'controller-availability-changed' listener the slot of the controller can be found, both ways", async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    pressA(rig, x);
    const steam = mgr.playerControllerSlotOf(mgr.unitForDevice(rig.hid.device('body-1')));
    const pad = mgr.playerControllerSlotOf(mgr.unitForPad(x));
    const seen = [];
    mgr.on('controller-availability-changed', ({ controller, available }) => {
      const slot = mgr.playerControllerSlotOf(controller);
      seen.push([slot === steam ? 'steam' : slot === pad ? 'pad' : null, available]);
    });

    rig.hid.silence('body-1', true);                 // stopped reporting, then back
    rig.tick(mgr.controllerUnavailableAfterMs + 100);
    rig.hid.silence('body-1', false);
    rig.tick(100);
    rig.pads.unplug(x);                              // disconnected, then back as a new record
    rig.tick(100);
    rig.pads.replug(x);
    rig.tick(100);
    assert.deepEqual(seen, [['steam', false], ['steam', true], ['pad', false], ['pad', true]]);
  });
});

test('a WebHID controller that disconnects and returns: the same slot, found from the event', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, async (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const [slot] = mgr.playerControllerSlots;
    const seen = [];
    mgr.on('controller-availability-changed', ({ controller, available }) => seen.push([mgr.playerControllerSlotOf(controller) === slot, available]));
    rig.hid.disconnect('body-1');
    rig.tick(100);
    assert.equal(slot.exists, true);
    assert.equal(slot.controller.available, false);
    await rig.connect('body-1');
    rig.tick(200);
    assert.equal(slot.exists, true);
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.equal(slot.controller.available, true, 'it plays on with no press');
    assert.equal(slot.hidDevice, rig.hid.device('body-1'));
    assert.deepEqual(seen, [[true, false], [true, true]]);
  });
});

// lab #186: the older API read a disconnected WebHID-only controller as connected.
test('the older API agrees: a WebHID-only controller that disconnects reads not connected, its place kept', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, async (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const [slot] = mgr.playerControllerSlots;
    const place = mgr.getSlot(slot.id);
    const player = slot.player;
    assert.deepEqual([place.state, place.connected, slot.connected, slot.controller.available], ['claimed', true, true, true], '(setup) playing');
    const log = record(place);

    rig.hid.disconnect('body-1');
    assert.equal(place.connected, false, 'at once, before the next frame');
    rig.tick(100);
    assert.deepEqual([slot.controller.available, slot.controller.unavailableBecause], [false, 'disconnected'], 'the new API');
    assert.equal(place.connected, false, 'slot.connected, which an app’s disconnect pause reads');
    assert.equal(slot.connected, false, 'and the 0.10 name on the PlayerControllerSlot');
    assert.equal(rig.roster().find((r) => r.slotId === place.id).connected, false, 'and the roster row');
    // Only the reading changed: the place and its slot are kept, for the same player.
    assert.equal(place.state, 'claimed');
    assert.equal(slot.exists, true);
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.equal(slot.player, player);
    assert.deepEqual(names(log), ['hid-unbound'], 'no new event');
    rig.tick(60000);
    assert.equal(slot.exists, true, 'kept, however long (no slot-kept time set)');
    assert.equal(place.connected, false);

    await rig.connect('body-1');
    rig.tick(200);
    assert.deepEqual([place.state, place.connected, slot.connected, slot.controller.available], ['claimed', true, true, true], 'back, with no press');
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.equal(slot.player, player);
  });
});

test('the older API: a WebHID controller with a Gamepad pad of its own reads as its controller does when WebHID leaves', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')] }, (rig) => {
    const mgr = rig.mgr;
    const i = rig.pads.plug('dualsense');
    rig.tick(100);
    rig.tapHid('ds', FACE_A.ds5Usb, 70).tick(200);
    const [slot] = mgr.playerControllerSlots;
    const place = mgr.getSlot(slot.id);
    assert.equal(place.gamepadIndex, i, '(setup) the slot has the controller’s own pad');
    rig.hid.disconnect('ds');                        // the WebHID handle leaves, the pad stays
    rig.tick(100);
    assert.equal(place.connected, slot.controller.available);
    assert.equal(place.connected, true, 'still read through its pad');
    rig.pads.unplug(i);
    rig.tick(100);
    assert.deepEqual([place.state, place.connected, slot.controller.available], ['orphan', false, false]);
  });
});

// ── Removed in 0.11 ──

// The names 0.10 added are deprecated aliases onto the model, removed in step 8 of #176.

test('0.10 names: player.participation, slot.bound and slot.binding read the model', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const p1 = mgr.getSlot('P1');
    assert.deepEqual([p1.bound, p1.binding], [false, null]);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    const player = slot.player;
    assert.equal(player.participation, 'joined');
    assert.equal(slot.bound, true);
    assert.equal(p1.bound, true);
    assert.deepEqual(slot.binding, { controller: slot.controller, how: 'press', boundAt: slot.boundAt });
    assert.deepEqual(p1.binding, slot.binding);
    assert.equal(slot.connected, true);

    rig.pads.unplug(x);
    rig.tick(100);
    assert.equal(player.participation, 'waiting', 'its only controller is Unavailable');
    assert.equal(slot.bound, true, 'the slot is kept');
    assert.equal(slot.connected, false);
    rig.pads.replug(x);
    rig.tick(100);
    assert.equal(player.participation, 'joined');

    mgr.unbindPlayerControllerSlot(slot, { now: rig.now });
    assert.deepEqual([slot.bound, slot.binding, p1.bound, p1.binding], [false, null, false, null]);
    assert.equal(player.participation, 'left', 'removed with its last slot');
    const kept = mgr.addPlayer();
    assert.equal(kept.participation, 'waiting', 'a player with no slot');
    mgr.removePlayer(kept);
    assert.equal(kept.participation, 'left');
  });
});

test('0.10 names: controllerAvailability(), isControllerAvailable() and unbindPlayerControllerSlotWhenSilent', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')] }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    const idle = mgr.unitForDevice(rig.hid.device('idle'));
    const body = mgr.unitForDevice(rig.hid.device('body-1'));
    assert.equal(mgr.controllerAvailability(idle), 'unavailable');
    assert.equal(mgr.controllerAvailability(body), 'available');
    assert.equal(mgr.isControllerAvailable(body), true);
    assert.equal(mgr.controllerAvailability(null), 'unavailable');
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    assert.equal(mgr.controllerAvailability(body), 'slotted');
    assert.equal(mgr.isControllerAvailable(body), false, 'the older meaning: Available AND in no slot');
    assert.equal(body.available, true, 'unlike controller.available');

    assert.equal(mgr.unbindPlayerControllerSlotWhenSilent, true);
    mgr.unbindPlayerControllerSlotWhenSilent = false;
    assert.equal(mgr.releaseSilentSeats, false, 'the older name of releaseSilentSeats');
    mgr.releaseSilentSeats = true;
    assert.equal(mgr.unbindPlayerControllerSlotWhenSilent, true);
  });
});

test("0.10 names: a slot's own listeners hear '-disconnected' and '-reconnected'; the manager does not", async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { releaseSilentSeats: false } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    pressA(rig, x);
    const p1 = mgr.getSlot('P1');
    const own = [];
    p1.playerControllerSlot.on((s, event, data) => own.push([event, data]));
    const log = record(p1);
    const mgrLog = recordMgr(mgr);
    rig.pads.unplug(x);
    rig.tick(100);
    rig.pads.replug(x);
    rig.tick(100);
    assert.deepEqual(of(log, 'player-controller-slot-disconnected'), [{ presence: 'gone' }]);
    assert.deepEqual(of(log, 'player-controller-slot-reconnected'), [{ presence: 'present' }]);
    assert.deepEqual(own.map(([e]) => e).filter((e) => e.startsWith('player-')), ['player-controller-slot-disconnected', 'player-controller-slot-reconnected']);
    assert.equal(names(log).includes('player-controller-slot-bound'), false, 'a return is no new slot');

    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const p2 = mgr.getSlot('P2');
    const log2 = record(p2);
    rig.hid.silence('body-1', true);
    rig.tick(mgr.controllerUnavailableAfterMs + 500);
    rig.hid.silence('body-1', false);
    rig.tick(200);
    assert.deepEqual(of(log2, 'player-controller-slot-disconnected'), [{ presence: 'silent' }]);
    assert.deepEqual(of(log2, 'player-controller-slot-reconnected'), [{ presence: 'present' }]);
    assert.equal(mgrLog.some(([t]) => t === 'player-controller-slot-disconnected' || t === 'player-controller-slot-reconnected'), false);
  });
});

test('0.10 names: bindPlayerControllerSlot(slot, controller) binds that place; the events carry how and player', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    mgr.bindPlayerControllerSlotOnPress = false;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const controller = mgr.unitForPad(x);
    const p2 = mgr.getSlot('P2');
    const log = record(p2);
    assert.equal(mgr.bindPlayerControllerSlot(p2, controller, { how: 'qr' }), p2, 'returns the place, as 0.10 did');
    assert.equal(p2.binding.how, 'qr');
    const player = p2.player;
    assert.equal(player.id, 'P2');
    assert.equal(mgr.bindPlayerControllerSlot(p2, controller), null, 'the controller is in a slot');
    const bound = of(log, 'player-controller-slot-bound')[0];
    assert.deepEqual(bound, { slot: p2.playerControllerSlot }, 'the model shape');
    assert.deepEqual([bound.how, bound.player], ['qr', player], 'plus the older fields, not enumerable');
    assert.equal(mgr.unbindPlayerControllerSlot(p2, { reason: 'left', now: rig.now }), true);
    const unbound = of(log, 'player-controller-slot-unbound')[0];
    assert.deepEqual([unbound.reason, unbound.player], ['left', player]);
    assert.equal(player.participation, 'left');
  });
});

test('older private names: _attachEntryToSlot and _findClaimedUnboundSlotForEntry', () => {
  const mgr = new ControllerManager({ slotIds: ['P1'] });
  assert.equal(typeof mgr._attachEntryToSlot, 'function');
  assert.equal(typeof mgr._findClaimedUnboundSlotForEntry, 'function');
});

// ── The older API still works, on the same bindings ──

test('Slot is the pre-made place; the barrel exports both', () => {
  assert.notEqual(Slot, PlayerControllerSlot);
  // (The barrel imports sensor-fusion, which needs `three`; CI does not install it, so read the source.)
  const barrel = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  for (const name of ['Slot', 'PlayerControllerSlot', 'Player']) assert.match(barrel, new RegExp('^  ' + name + ',$', 'm'));
  const mgr = new ControllerManager({ slotIds: ['P1', 'P2'] });
  assert.ok(mgr.slots.every((s) => s instanceof Slot));
  assert.equal(mgr.getSlot('P2'), mgr.slots[1]);
});

test('autoClaimSuspended and releaseSilentSeats keep their meaning', async () => {
  await withRig({ manager: { releaseSilentSeats: false } }, (rig) => {
    const mgr = rig.mgr;
    assert.equal(mgr.bindPlayerControllerSlotOnPress, true);
    assert.equal(mgr.autoClaimSuspended, false);
    mgr.autoClaimSuspended = true;
    assert.equal(mgr.bindPlayerControllerSlotOnPress, false);
    mgr.bindPlayerControllerSlotOnPress = true;
    assert.equal(mgr.autoClaimSuspended, false);
    assert.equal(mgr.releaseSilentSeats, false, 'starts from opts.releaseSilentSeats');
    mgr.releaseSilentSeats = true;
    assert.equal(mgr.releaseSilentSeats, true);
  });
});

test('the older bind and unbind calls give the same state, events and reasons as before, and make slots of the model', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    mgr.autoClaimSuspended = true;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('dualsense');
    rig.tick(50);
    const p1 = mgr.getSlot('P1');
    const p2 = mgr.getSlot('P2');
    const log1 = record(p1);
    const log2 = record(p2);

    assert.equal(mgr.claimUnitForSlot('P1', mgr.unitForPad(a)), p1);
    assert.equal(mgr.claimUnitForSlot('nope', mgr.unitForPad(b)), null);
    assert.equal(mgr.claimPadForSlot('P2', rig.pads.snapshot()[b], rig.pads.snapshot()), true);
    assert.equal(mgr.claimPadForSlot('nope', rig.pads.snapshot()[b]), false);
    assert.deepEqual([p1.state, p2.state], ['claimed', 'claimed']);
    assert.deepEqual([p1.connected, p2.connected], [true, true]);
    assert.deepEqual(mgr.playerControllerSlots.map((s) => [s.id, s.how, s.player.id]), [['P1', 'code', 'P1'], ['P2', 'code', 'P2']], 'an older call binds with how: code and makes the player');
    assert.equal(mgr.unitForPad(a).slot, p1, 'unit.slot is still the pre-made place');
    assert.deepEqual(names(log1).filter((r) => r === 'claimed' || r.startsWith('player-')), ['claimed', 'player-controller-slot-bound']);

    assert.equal(mgr.releaseSlotToPool('P1', rig.now), true);
    assert.equal(p1.state, 'empty');
    assert.equal(p1.releaseReason, 'released', 'the older default reason is kept on the place');
    assert.equal(log1.find(([r]) => r === 'player-controller-slot-unbound')[1].reason, 'game');
    assert.equal(mgr.releaseSlotToPool('P1', rig.now), false, 'nothing to unbind');

    assert.equal(mgr.unbindPlayerControllerSlot('P2', { now: rig.now }), true, 'a place id is accepted too');
    assert.equal(p2.releaseReason, 'game');
    assert.deepEqual(names(log2).filter((r) => r === 'released' || r.startsWith('player-')), ['player-controller-slot-bound', 'released', 'player-controller-slot-unbound']);
    assert.deepEqual(mgr.playerControllerSlots, []);
  });
});

test('slot.claim(), slot.release() and slot.orphan() still work on a Slot with no manager', () => {
  const slot = new Slot('P1');
  const log = record(slot);
  const pad = { index: 3, id: 'Pad (STANDARD GAMEPAD Vendor: 045e Product: 0b13)', mapping: 'standard' };
  slot.claim(pad);
  assert.deepEqual([slot.state, slot.gamepadIndex, slot.connected], ['claimed', 3, true]);
  slot.orphan();
  assert.deepEqual([slot.state, slot.gamepadIndex, slot.connected], ['orphan', null, false]);
  slot.release('gesture');
  assert.deepEqual([slot.state, slot.releaseReason], ['empty', 'gesture']);
  assert.deepEqual(names(log), ['claimed', 'orphaned', 'released']);
});
