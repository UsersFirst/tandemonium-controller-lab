// ============================================================
// Player, Controller, PlayerControllerSlot — the names of
// docs/CONTROLLERS-AND-PLAYERS.md, and the older names beside them
// ============================================================

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { Slot, PlayerControllerSlot, Player } from '../src/manager.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const record = (slot) => { const log = []; slot.on((s, reason, data) => log.push([reason, data])); return log; };
const names = (log) => log.map(([r]) => r);

test('Slot is the older name of PlayerControllerSlot', () => {
  assert.equal(Slot, PlayerControllerSlot);
});

test('a press binds a slot: binding, player and the bound event, with the older event first', async () => {
  await withRig({}, (rig) => {
    const slot = rig.mgr.playerControllerSlots[0];
    const log = record(slot);
    assert.equal(slot.binding, null);
    assert.equal(slot.bound, false);
    assert.deepEqual(rig.mgr.players, []);
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const controller = rig.mgr.controllers()[0];
    assert.equal(rig.mgr.isControllerAvailable(controller), true, 'present and in no slot: Available');
    assert.equal(rig.mgr.playerControllerSlotOf(controller), null);

    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
    assert.equal(slot.bound, true);
    assert.equal(slot.connected, true);
    assert.equal(slot.binding.how, 'press');
    assert.equal(slot.binding.controller, rig.mgr.unitForPad(x));
    assert.ok(slot.player instanceof Player);
    assert.equal(slot.player.id, 'P1');
    assert.equal(slot.player.number, 1);
    assert.equal(slot.player.participation, 'joined');
    assert.deepEqual(rig.mgr.players, [slot.player]);
    assert.deepEqual(rig.mgr.playerControllerSlotsOf(slot.player), [slot]);
    assert.equal(rig.mgr.playerControllerSlotOf(slot.binding.controller), slot);
    assert.equal(rig.mgr.controllerAvailability(slot.binding.controller), 'slotted', 'in a slot: Slotted, not Available');
    assert.equal(rig.mgr.isControllerAvailable(slot.binding.controller), false);
    assert.deepEqual(names(log).filter((r) => r === 'claimed' || r.startsWith('player-')), ['claimed', 'player-controller-slot-bound']);
    const bound = log.find(([r]) => r === 'player-controller-slot-bound')[1];
    assert.equal(bound.how, 'press');
    assert.equal(bound.player, slot.player);
  });
});

test('bindPlayerControllerSlot and unbindPlayerControllerSlot from code; the player leaves with its slot', async () => {
  await withRig({}, (rig) => {
    rig.mgr.bindPlayerControllerSlotOnPress = false;
    assert.equal(rig.mgr.autoClaimSuspended, true, 'the policy is the inverse of autoClaimSuspended');
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
    assert.deepEqual(rig.mgr.players, [], 'a press binds nothing while the policy is off');

    const controller = rig.mgr.unitForPad(x);
    const slot = rig.mgr.getSlot('P2');
    const log = record(slot);
    assert.equal(rig.mgr.bindPlayerControllerSlot(slot, controller, { how: 'qr' }), slot);
    assert.equal(slot.binding.how, 'qr');
    const player = slot.player;
    assert.equal(player.id, 'P2');
    assert.equal(rig.mgr.bindPlayerControllerSlot('P1', controller), null, 'a controller is in at most one slot');
    assert.equal(rig.mgr.bindPlayerControllerSlot(slot, controller), null, 'a bound slot is refused');

    assert.equal(rig.mgr.unbindPlayerControllerSlot(slot, { reason: 'left', now: rig.now }), true);
    assert.equal(slot.binding, null);
    assert.equal(slot.player, null);
    assert.equal(player.participation, 'left');
    assert.deepEqual(rig.mgr.players, []);
    const unbound = log.find(([r]) => r === 'player-controller-slot-unbound')[1];
    assert.equal(unbound.reason, 'left');
    assert.equal(unbound.player, player);
    assert.equal(names(log).indexOf('released') < names(log).indexOf('player-controller-slot-unbound'), true);
    assert.equal(rig.mgr.unbindPlayerControllerSlot(slot), false, 'nothing to unbind');
  });
});

test('joinPlayerWithController binds the first unbound slot and returns the player', async () => {
  await withRig({}, (rig) => {
    rig.mgr.bindPlayerControllerSlotOnPress = false;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('dualsense');
    rig.tick(50);
    const p1 = rig.mgr.joinPlayerWithController(rig.mgr.unitForPad(a));
    const p2 = rig.mgr.joinPlayerWithController(rig.mgr.unitForPad(b), { how: 'qr' });
    assert.deepEqual([p1.id, p2.id], ['P1', 'P2']);
    assert.equal(p2.playerControllerSlots[0].binding.how, 'qr');
    assert.equal(rig.mgr.joinPlayerWithController(rig.mgr.unitForPad(a)), null, 'already in a slot');
  });
});

test('a controller that goes: the slot keeps its binding, the player waits, and the same controller reconnects', async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
    const slot = rig.mgr.getSlot('P1');
    const player = slot.player;
    const log = record(slot);

    rig.pads.unplug(x);
    rig.tick(100);
    assert.equal(slot.state, 'orphan');
    assert.equal(slot.bound, true, 'binding kept');
    assert.equal(slot.connected, false);
    assert.equal(slot.binding.how, 'press');
    assert.equal(slot.player, player);
    assert.equal(player.participation, 'waiting');
    assert.deepEqual(log.find(([r]) => r === 'player-controller-slot-disconnected')[1], { presence: 'gone' });

    rig.pads.replug(x);
    rig.tick(100);
    assert.equal(slot.connected, true);
    assert.equal(slot.player, player, 'the same player');
    assert.equal(player.participation, 'joined');
    assert.ok(names(log).includes('player-controller-slot-reconnected'));
    assert.equal(names(log).includes('player-controller-slot-bound'), false, 'a return is not a new binding');
  });
});

test('a binding kept for a controller that is gone can still be unbound', async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
    const slot = rig.mgr.getSlot('P1');
    rig.pads.unplug(x);
    rig.tick(100);
    assert.equal(rig.mgr.unbindPlayerControllerSlot(slot, { reason: 'gone', now: rig.now }), true);
    assert.equal(slot.state, 'empty');
    assert.equal(slot.bound, false);
    assert.deepEqual(rig.mgr.players, []);
  });
});

test('a silent controller: unbindPlayerControllerSlotWhenSilent decides between unbind slot and keep the slot binding', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    rig.mgr.unbindPlayerControllerSlotWhenSilent = false;
    assert.equal(rig.mgr.releaseSilentSeats, false);
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const slot = rig.mgr.playerControllerSlots.find((s) => s.bound);
    assert.ok(slot, 'the Steam Controller bound a slot');
    const player = slot.player;
    const log = record(slot);

    rig.hid.silence('body-1', true);
    rig.tick(rig.mgr.opts.silentAfterMs + 500);
    assert.equal(slot.bound, true, 'binding kept');
    assert.equal(slot.connected, false);
    assert.equal(player.participation, 'waiting');
    assert.deepEqual(log.find(([r]) => r === 'player-controller-slot-disconnected')[1], { presence: 'silent' });

    rig.hid.silence('body-1', false);
    rig.tick(200);
    assert.equal(slot.connected, true);
    assert.equal(player.participation, 'joined');
    assert.ok(names(log).includes('player-controller-slot-reconnected'));

    rig.mgr.unbindPlayerControllerSlotWhenSilent = true;
    rig.hid.silence('body-1', true);
    rig.tick(rig.mgr.opts.silentAfterMs + 500);
    assert.equal(slot.bound, false, 'the policy unbinds the slot');
    assert.equal(log.filter(([r]) => r === 'player-controller-slot-unbound').pop()[1].reason, 'silent');
    assert.equal(player.participation, 'left');
  });
});

test('presence: a receiver interface that never streamed is discovered; it is not listed and not Available', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1')] }, (rig) => {
    rig.tick(50);
    const idle = rig.mgr.unitForDevice(rig.hid.device('idle'));
    const body = rig.mgr.unitForDevice(rig.hid.device('body-1'));
    assert.equal(idle.presence, 'discovered');
    assert.equal(body.presence, 'present');
    assert.equal(rig.mgr.controllers().includes(idle), false);
    assert.equal(rig.mgr.allControllers().includes(idle), true);
    assert.equal(rig.mgr.controllerAvailability(idle), 'unavailable');
    assert.equal(rig.mgr.controllerAvailability(body), 'available');
    assert.equal(rig.mgr.isControllerAvailable(body), true);
  });
});
