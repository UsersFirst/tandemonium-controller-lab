// ============================================================
// Player, Controller, PlayerControllerSlot — the model of
// docs/CONTROLLERS-AND-PLAYERS.md
// ============================================================
//
// A controller is Available or Unavailable. A PlayerControllerSlot is the
// binding of one controller to one player and exists from bind to unbind. A
// player has zero or more slots and no state.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { ControllerManager, PlayerControllerSlot, Player } from '../src/manager.js';
import * as managerModule from '../src/manager.js';
import * as unitsModule from '../src/units.js';
import { readFileSync } from 'node:fs';
import { slotIn } from './helpers.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
/** Every manager-level event, as [type, data]. */
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
/** Every event a slot's own listeners hear. */
const record = (slot) => { const log = []; slot.on((s, event, data) => log.push([event, data])); return log; };
const names = (log) => log.map(([r]) => r);
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);

// ── Controller: Available or Unavailable ──

test('controller.available, unavailableBecause and msSinceLastReport', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, (rig) => {
    rig.tick(50);
    const idle = rig.mgr.controllerForHidDevice(rig.hid.device('idle'));
    const body = rig.mgr.controllerForHidDevice(rig.hid.device('body-1'));
    assert.deepEqual([idle.available, idle.unavailableBecause], [false, 'never-reported']);
    assert.equal(idle.msSinceLastReport, Infinity);
    assert.deepEqual([body.available, body.unavailableBecause], [true, null]);
    assert.ok(body.msSinceLastReport < 50, 'a controller that reports continuously reported just now');

    rig.hid.silence('body-1', true);
    rig.tick(500);
    assert.equal(body.available, true, 'inside the detection time it is still Available');
    assert.ok(body.msSinceLastReport >= 450, 'a game can read the silence sooner');
    rig.tick(rig.mgr.controllerUnavailableAfterMs);
    assert.deepEqual([body.available, body.unavailableBecause], [false, 'stopped-reporting']);

    rig.hid.silence('body-1', false);
    rig.tick(100);
    assert.deepEqual([body.available, body.unavailableBecause], [true, null]);
  });
});

test('a pad that reports only on change stays Available while it lies still; unplugged it is disconnected', async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const pad = rig.mgr.controllerForGamepad(x);
    rig.tick(rig.mgr.controllerUnavailableAfterMs * 2);
    assert.equal(pad.available, true);
    assert.ok(pad.msSinceLastReport >= rig.mgr.controllerUnavailableAfterMs, 'no change for a long time is not Unavailable');
    rig.pads.unplug(x);
    rig.tick(50);
    assert.deepEqual([pad.available, pad.unavailableBecause], [false, 'disconnected']);
  });
});

test("'controller-availability-changed' is sent once per change, with the cause", async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, (rig) => {
    const log = recordMgr(rig.mgr);
    rig.tick(50);
    const body = rig.mgr.controllerForHidDevice(rig.hid.device('body-1'));
    assert.deepEqual(of(log, 'controller-availability-changed'), [], 'already Available before we listened; a never-reported interface says nothing');

    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const pad = rig.mgr.controllerForGamepad(x);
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
    rig.tick(rig.mgr.opts.rebindCooldownMs + 100);
    pressA(rig, x);
    assert.equal(rig.mgr.playerControllerSlots.length, 1, 'a new slot was bound');
    assert.equal(seen.length, 1, 'and the stopped listener did not hear it');
  });
});

test('controllers(): every Available controller, and every Unavailable one a slot holds', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');   // not an XInput pad: it can't be Steam's copy of the Steam Controller
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    const idle = mgr.controllerForHidDevice(rig.hid.device('idle'));
    const body = mgr.controllerForHidDevice(rig.hid.device('body-1'));
    const padX = mgr.controllerForGamepad(x);
    const padY = mgr.controllerForGamepad(y);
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
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    assert.deepEqual(rig.mgr.playerControllerSlots, [], 'an Available controller has no slot');
    assert.equal(rig.mgr.playerControllerSlotOf(rig.mgr.controllerForGamepad(x)), null);
  });
});

test('a press creates the slot and its player', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);

    const [slot] = mgr.playerControllerSlots;
    assert.ok(slot instanceof PlayerControllerSlot);
    assert.equal(mgr.playerControllerSlots.length, 1);
    assert.equal(slot.exists, true);
    assert.equal(slot.how, 'press');
    assert.equal(slot.boundAt <= rig.now && slot.boundAt > 1000, true);
    assert.equal(slot.controller, mgr.controllerForGamepad(x));
    assert.equal(slot.controller.available, true);
    assert.ok(slot.player instanceof Player);
    assert.deepEqual([slot.player.id, slot.player.number], ['P1', 1]);
    assert.deepEqual(mgr.players, [slot.player]);
    assert.deepEqual(slot.player.playerControllerSlots, [slot]);
    assert.deepEqual(mgr.playerControllerSlotsOf(slot.player), [slot]);
    assert.equal(mgr.playerControllerSlotOf(slot.controller), slot);
    assert.equal('participation' in slot.player, false, 'a player has no state');
    assert.equal('state' in slot, false, 'a slot has no state');

    assert.deepEqual(of(log, 'player-controller-slot-bound'), [{ slot }]);
    assert.equal(slotIn(mgr, 'P1'), slot);
    assert.equal(slot.id, 'P1');
  });
});

test('bindPlayerControllerSlot(player, controller) creates the slot; a controller is in at most one', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    assert.equal(mgr.bindPlayerControllerSlotOnPress, false);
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

    const slot = mgr.bindPlayerControllerSlot(bob, mgr.controllerForGamepad(x), { how: 'qr' });
    assert.ok(slot instanceof PlayerControllerSlot);
    assert.deepEqual([slot.player, slot.controller, slot.how], [bob, mgr.controllerForGamepad(x), 'qr']);
    assert.deepEqual(bob.playerControllerSlots, [slot]);
    assert.deepEqual(ann.playerControllerSlots, []);
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.deepEqual(of(log, 'player-controller-slot-bound'), [{ slot }]);

    assert.equal(mgr.bindPlayerControllerSlot(ann, mgr.controllerForGamepad(x)), null, 'the controller is already in a slot');
    assert.equal(mgr.bindPlayerControllerSlot('nobody', mgr.controllerForGamepad(y)), null, 'not one of mgr.players');
    assert.equal(mgr.bindPlayerControllerSlot(new Player('ghost', 9), mgr.controllerForGamepad(y)), null, 'not one of mgr.players');
    assert.equal(mgr.bindPlayerControllerSlot(ann, null), null);
    const byId = mgr.bindPlayerControllerSlot('P1', mgr.controllerForGamepad(y));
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
    assert.deepEqual(own, [['player-controller-slot-unbound', slot, { slot, reason: 'left' }]], "the slot's own listeners hear it");
    assert.equal(mgr.unbindPlayerControllerSlot(slot), false, 'it no longer exists');

    // A new press makes a new slot (and a new player); the old one stays as it was.
    rig.tick(mgr.opts.rebindCooldownMs + 100);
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
    rig.tick(mgr.opts.leaveGestureHoldMs + 100);
    rig.pads.hold(x, 'HOME', false);
    rig.tick(50);
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot, reason: 'gesture' }]);
    assert.ok(rings.length > 2 && rings.some((p) => p > 50), 'the slot told its listeners how far the hold was');
  });
});

test('joinPlayerWithController makes the player and binds its slot in one step', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('dualsense');
    rig.tick(50);
    const p1 = mgr.joinPlayerWithController(mgr.controllerForGamepad(a));
    const p2 = mgr.joinPlayerWithController(mgr.controllerForGamepad(b), { how: 'qr' });
    assert.deepEqual([p1.id, p2.id], ['P1', 'P2']);
    assert.deepEqual(mgr.players, [p1, p2]);
    assert.equal(p2.playerControllerSlots[0].how, 'qr');
    assert.equal(mgr.joinPlayerWithController(mgr.controllerForGamepad(a)), null, 'already in a slot');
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
    const slot = mgr.bindPlayerControllerSlot(bob, mgr.controllerForGamepad(x));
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

    const second = mgr.bindPlayerControllerSlot(player, mgr.controllerForGamepad(y));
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
    const a = mgr.bindPlayerControllerSlot(ann, mgr.controllerForGamepad(x));
    const b = mgr.bindPlayerControllerSlot(ann, mgr.controllerForGamepad(y));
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
    assert.equal(mgr.bindPlayerControllerSlot(ann, mgr.controllerForGamepad(y)), null);
    assert.equal(mgr.joinPlayerWithController(mgr.controllerForGamepad(y)), null);

    mgr.maxPlayerControllerSlots = 2;
    assert.ok(mgr.bindPlayerControllerSlot(ann, mgr.controllerForGamepad(y)));
    assert.equal(mgr.playerControllerSlots.length, 2);
  });
});

test('the maxPlayerControllerSlots option makes that many places; raising it later makes more', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 3 });
  assert.equal(mgr.maxPlayerControllerSlots, 3);
  assert.deepEqual(mgr._places.map((s) => s.id), ['P1', 'P2', 'P3'], 'private: the places slots take');
  mgr.maxPlayerControllerSlots = 5;
  assert.deepEqual(mgr._places.map((s) => s.id), ['P1', 'P2', 'P3', 'P4', 'P5']);
  assert.deepEqual(mgr.playerControllerSlots, [], 'no slot exists until one is bound');
  assert.equal(new ControllerManager().maxPlayerControllerSlots, 2, 'the default: two');
});

// ── The two timers ──

test('controllerUnavailableAfterMs is the detection time (controllerUnavailableAfterMs)', () => {
  const mgr = new ControllerManager({ controllerUnavailableAfterMs: 2500 });
  assert.equal(mgr.opts.controllerUnavailableAfterMs, 2500);
  assert.equal(mgr.controllerUnavailableAfterMs, 2500);
  mgr.controllerUnavailableAfterMs = 1000;
  assert.equal(mgr.opts.controllerUnavailableAfterMs, 1000);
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
    const steam = mgr.playerControllerSlotOf(mgr.controllerForHidDevice(rig.hid.device('body-1')));
    const pad = mgr.playerControllerSlotOf(mgr.controllerForGamepad(x));
    assert.ok(steam && pad, 'both controllers bound a slot');
    const log = recordMgr(mgr);
    /** Switch the Steam Controller off and wait until it is detected Unavailable. */
    const stopReporting = () => { rig.hid.silence('body-1', true); rig.tick(mgr.controllerUnavailableAfterMs + 100); };
    fn({ rig, mgr, x, steam, pad, log, stopReporting });
  });
}

test('unbindPlayerControllerSlotAfterUnavailableMs default: stopped-reporting unbinds at once; disconnected is kept', async () => {
  await withTwoSlots({}, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    assert.deepEqual(mgr.unbindPlayerControllerSlotAfterUnavailableMs, { stoppedReporting: 0, disconnected: Infinity });
    stopReporting();
    assert.equal(steam.exists, false, 'unbound at once');
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot: steam, reason: 'unavailable' }]);

    rig.pads.unplug(x);
    rig.tick(60_000);
    assert.equal(pad.exists, true, 'a disconnected controller keeps its slot, however long');
    assert.equal(pad.controller.available, false);
    assert.equal(pad.controller.unavailableBecause, 'disconnected');
  });
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: Infinity }, ({ rig, steam, stopReporting }) => {
    stopReporting();
    rig.tick(60_000);
    assert.equal(steam.exists, true, 'kept');
    assert.equal(steam.controller.available, false);
  });
});

test('unbindPlayerControllerSlotAfterUnavailableMs 0: both causes unbind as soon as the controller is Unavailable', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: 0 }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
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
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: 3000 }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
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
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: Infinity }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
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
    assert.equal(slot.exists, true);
    assert.equal(slot.controller.available, false);
    assert.deepEqual(mgr.players, [player], 'the player is still there');

    rig.pads.replug(x);
    rig.tick(100);
    assert.deepEqual(mgr.playerControllerSlots, [slot], 'the same slot');
    assert.equal(slot.player, player);
    assert.equal(slot.controller.available, true);
    assert.equal(slot.controller, mgr.controllerForGamepad(x));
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
    const steam = mgr.playerControllerSlotOf(mgr.controllerForHidDevice(rig.hid.device('body-1')));
    const pad = mgr.playerControllerSlotOf(mgr.controllerForGamepad(x));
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

// lab #186: a disconnected WebHID-only controller once read as connected.
test('a WebHID-only controller that disconnects is Unavailable, and its slot is kept', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, async (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const [slot] = mgr.playerControllerSlots;
    const player = slot.player;
    assert.equal(slot.controller.available, true, '(setup) playing');
    const log = record(slot);

    rig.hid.disconnect('body-1');
    rig.tick(100);
    assert.deepEqual([slot.controller.available, slot.controller.unavailableBecause], [false, 'disconnected']);
    assert.equal(rig.kept(slot.id), true);
    assert.equal(mgr.controllerRoster(rig.pads.snapshot(), { includeUnavailable: true }).find((r) => r.slotId === slot.id).available, false, 'and the roster row');
    // Only the reading changed: the slot is kept, for the same player.
    assert.equal(slot.exists, true);
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.equal(slot.player, player);
    assert.deepEqual(names(log), ['hid-unbound'], 'no new event');
    rig.tick(60000);
    assert.equal(slot.exists, true, 'kept, however long (the default for a disconnected controller)');
    assert.equal(slot.controller.available, false);

    await rig.connect('body-1');
    rig.tick(200);
    assert.deepEqual([slot.exists, slot.controller.available], [true, true], 'back, with no press');
    assert.deepEqual(mgr.playerControllerSlots, [slot]);
    assert.equal(slot.player, player);
  });
});

test('a WebHID controller with a Gamepad pad of its own stays Available through its pad when WebHID leaves', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')] }, (rig) => {
    const mgr = rig.mgr;
    const i = rig.pads.plug('dualsense');
    rig.tick(100);
    rig.tapHid('ds', FACE_A.ds5Usb, 70).tick(200);
    const [slot] = mgr.playerControllerSlots;
    assert.equal(slot.gamepadIndex, i, '(setup) the slot has the controller’s own pad');
    rig.hid.disconnect('ds');                        // the WebHID handle leaves, the pad stays
    rig.tick(100);
    assert.equal(slot.controller.available, true, 'still read through its pad');
    rig.pads.unplug(i);
    rig.tick(100);
    assert.deepEqual([slot.exists, slot.controller.available], [true, false]);
  });
});

// ── The older names are gone (step 8 of lab #176) ──

test('the manager, a slot, a player and a controller have none of the older names', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    for (const name of ['slots', 'getSlot', 'autoClaimSuspended', 'releaseSilentSeats', 'unbindPlayerControllerSlotWhenSilent',
      'controllerAvailability', 'isControllerAvailable', 'releaseSlotToPool', 'claimFirstAvailable', 'claimPadForSlot',
      'claimHidDeviceForSlot', 'claimUnitForSlot', 'unitForPad', 'unitForDevice', 'unitForSlot', 'units', 'allUnits',
      'presentablePoolEntries', 'connectHidForSlot', 'slotIdentity', 'electronAutoRequestDevice', '_hidPool',
      '_attachEntryToSlot', '_findClaimedUnboundSlotForEntry']) {
      assert.equal(name in mgr, false, 'mgr.' + name);
    }
    for (const name of ['state', 'connected', 'unit', 'bound', 'binding', 'releaseReason', 'claim', 'release', 'orphan']) assert.equal(name in slot, false, 'slot.' + name);
    for (const name of ['participation']) assert.equal(name in slot.player, false, 'player.' + name);
    for (const name of ['presence', 'presenceSince', 'connected', 'slot']) assert.equal(name in slot.controller, false, 'controller.' + name);
    for (const name of ['releaseHoldMs', 'reclaimCooldownMs', 'twinClaimHoldMs', 'silentAfterMs']) assert.equal(name in mgr.opts, false, 'opts.' + name);
    const frame = rig.frame();
    assert.deepEqual(Object.keys(frame).sort(), ['bound', 'unbound'], 'ingestFrame answers with slots only');
  });
});

test('a slot hears no older event; the modules export no older name', async () => {
  await withRig({ manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, (rig) => {
    const mgr = rig.mgr;
    const mgrLog = recordMgr(mgr);
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = mgr.playerControllerSlots;
    const log = record(slot);
    rig.pads.unplug(x);
    rig.tick(100);
    rig.pads.replug(x);
    rig.tick(100);
    mgr.unbindPlayerControllerSlot(slot, { now: rig.now });
    const older = new Set(['claimed', 'released', 'orphaned', 'presence', 'player-controller-slot-disconnected', 'player-controller-slot-reconnected']);
    assert.deepEqual(names(log).filter((n) => older.has(n)), []);
    assert.deepEqual(names(mgrLog).filter((n) => older.has(n)), []);
    assert.deepEqual(Object.keys(of(mgrLog, 'player-controller-slot-bound')[0]), ['slot']);
    assert.deepEqual(Object.keys(of(mgrLog, 'player-controller-slot-unbound')[0]).sort(), ['reason', 'slot']);
  });
  for (const name of ['Slot', 'playerSlotIds', 'isPresentableEntry']) assert.equal(name in managerModule, false, 'manager.js ' + name);
  for (const name of ['ControllerUnit', 'DEFAULT_SILENT_AFTER_MS', 'hidPresence']) assert.equal(name in unitsModule, false, 'units.js ' + name);
  const barrel = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
  for (const name of ['Slot', 'playerSlotIds', 'isPresentableEntry', 'ControllerUnit', 'DEFAULT_SILENT_AFTER_MS', 'hidPresence']) {
    assert.equal(barrel.includes('  ' + name + ','), false, 'index.js ' + name);
  }
  for (const name of ['PlayerControllerSlot', 'Player', 'Controller']) assert.equal(barrel.includes('  ' + name + ','), true, 'index.js ' + name);
});
