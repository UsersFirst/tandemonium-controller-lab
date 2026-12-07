// ============================================================
// Phone controllers — a Controller whose kind is 'phone'
// (docs/CONTROLLERS-AND-PLAYERS.md, *Phones are controllers*)
// ============================================================
//
// A phone reaches the game through the game's own relay, so core cannot find
// it: the game adds it (addPhoneController), says whether it is connected
// (setPhoneControllerAvailable) and lets it go (removePhoneController). In
// between it is a controller like any other: its slot takes a place, so a
// press binds the next free one, the team limits count its player, one
// controller is in one slot, and its slot is kept while it is Unavailable as
// the slot-kept setting says.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice } from './harness/rig.js';
import { ControllerManager } from '../src/manager.js';
import { Controller } from '../src/units.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);
const places = (mgr) => mgr.playerControllerSlots.map((s) => `${s.id}:${s.controller ? s.controller.kind : '?'}`);

test('addPhoneController: an Available Controller of kind phone, listed, with its name', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4 });
  const log = recordMgr(mgr);
  const phone = mgr.addPhoneController({ name: 'Phone 2' });
  assert.ok(phone instanceof Controller);
  assert.equal(phone.kind, 'phone');
  assert.equal(phone.available, true);
  assert.equal(phone.unavailableBecause, null);
  assert.equal(phone.connection, 'phone');
  assert.equal(phone.msSinceLastReport, 0);
  assert.deepEqual([phone.identity.name, phone.identity.glyphFamily], ['Phone 2', 'generic']);
  assert.deepEqual(phone.sources, [], 'no WebHID or Gamepad API source');
  assert.ok(mgr.controllers().includes(phone));
  assert.ok(mgr.allControllers().includes(phone));
  assert.deepEqual(mgr.phoneControllers(), [phone]);
  assert.equal(mgr.playerControllerSlotOf(phone), null, 'Available with no slot');
  assert.deepEqual(of(log, 'controller-availability-changed'), [{ controller: phone, available: true, unavailableBecause: null }]);
  const off = mgr.addPhoneController({ available: false });
  assert.equal(off.available, false);
  assert.equal(off.identity.name, 'Phone controller', 'the default name');
  assert.equal(mgr.controllers().includes(off), false, 'an Unavailable controller no slot holds is not listed');
  assert.ok(mgr.allControllers().includes(off));
});

test('a phone joins (bind slot from code): its slot takes a place and holds the phone', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, maxTeams: 1, maxPlayersPerTeam: 2 });
  const log = recordMgr(mgr);
  const phone = mgr.addPhoneController();
  const player = mgr.joinPlayerWithController(phone, { how: 'qr' });
  assert.ok(player);
  const [slot] = player.playerControllerSlots;
  assert.equal(slot.id, 'P1');
  assert.equal(slot.controller, phone);
  assert.equal(slot.how, 'qr');
  assert.equal(mgr.playerControllerSlotOf(phone), slot);
  assert.deepEqual([slot.hidDevice, slot.gamepadIndex, slot.controllerLabel, slot.controllerType], [null, null, null, 'phone']);
  assert.equal(slot.effectiveGamepad([]), null, 'core reads no buttons of a phone');
  assert.equal(mgr.playerControllerSlotIdentity(slot).name, 'Phone controller');
  assert.deepEqual(of(log, 'player-controller-slot-bound').map((e) => e.slot), [slot]);
  // One controller in one slot.
  assert.equal(mgr.joinPlayerWithController(phone), null);
  const other = mgr.addPlayer();
  assert.equal(mgr.bindPlayerControllerSlot(other, phone), null, 'a phone already in a slot is not bound again');
  // A phone of another manager is not this manager's.
  const stranger = new ControllerManager().addPhoneController();
  assert.equal(mgr.bindPlayerControllerSlot(other, stranger), null);
});

test('a press never takes the place a phone holds: it binds the next free one; a full team refuses', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2 } }, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const phone = mgr.addPhoneController();
    mgr.joinPlayerWithController(phone, { how: 'qr' });
    const a = rig.pads.plug('dualsense');
    const b = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, a);
    assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad'], 'the pad joins as the next player');
    assert.equal(mgr.playerControllerSlotOf(phone).id, 'P1');
    pressA(rig, b);
    assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad'], 'the team is full: the third controller stays Available');
    assert.deepEqual(of(log, 'controller-refused').map((e) => e.reason), ['no-team-has-room']);
    assert.ok(mgr.controllers().includes(mgr.controllerForGamepad(b)));
    assert.deepEqual(mgr.teams[0].players.map((p) => p.playerControllerSlots[0].controller.kind), ['phone', 'gamepad'], 'the team counts the phone\'s player');
  });
});

test('a phone holds its place in every frame: no WebHID entry or pad is attached to it', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], manager: { maxTeams: 1, maxPlayersPerTeam: 2 } }, (rig) => {
    const mgr = rig.mgr;
    const phone = mgr.addPhoneController();
    mgr.joinPlayerWithController(phone);
    const pad = rig.pads.plug('dualsense');
    rig.tick(200);
    const p1 = rig.pcs('P1');
    assert.equal(p1.controller, phone);
    assert.equal(p1.hidDevice, null, 'the DualSense\'s WebHID entry is not pulled into the phone\'s slot');
    assert.equal(p1.gamepadIndex, null, 'nor its pad');
    pressA(rig, pad);
    const p2 = rig.pcs('P2');
    assert.ok(p2 && p2.controller && p2.controller.kind !== 'phone', 'the DualSense\'s press binds its own slot');
    assert.equal(rig.pcs('P1').controller, phone);
  });
});

test('Unavailable: the slot is kept (not set, or Infinity) and plays on when the phone is back; a press still takes the next place', async () => {
  for (const keep of [undefined, Infinity]) {
    await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2, ...(keep === undefined ? {} : { unbindPlayerControllerSlotAfterUnavailableMs: keep }) } }, (rig) => {
      const mgr = rig.mgr;
      const log = recordMgr(mgr);
      const phone = mgr.addPhoneController();
      const player = mgr.joinPlayerWithController(phone);
      const slot = player.playerControllerSlots[0];
      assert.equal(mgr.setPhoneControllerAvailable(phone, false), true);
      assert.deepEqual([phone.available, phone.unavailableBecause, phone.msSinceLastReport], [false, 'disconnected', Infinity]);
      assert.deepEqual(of(log, 'controller-availability-changed').map((e) => [e.available, e.unavailableBecause]), [[true, null], [false, 'disconnected']]);
      mgr.setPhoneControllerAvailable(phone, false);
      assert.equal(of(log, 'controller-availability-changed').length, 2, 'no event when nothing changed');
      rig.tick(60000);
      assert.equal(slot.exists, true, `kept (${keep})`);
      assert.equal(slot.controller, phone);
      assert.ok(mgr.controllers().includes(phone), 'a slot holds it, so it is listed');
      const pad = rig.pads.plug('xbox');
      rig.tick(50);
      pressA(rig, pad);
      assert.deepEqual(places(mgr), ['P1:phone', 'P2:gamepad'], 'a press never takes the place of an Unavailable phone');
      mgr.setPhoneControllerAvailable(phone, true);
      assert.equal(phone.available, true);
      assert.equal(mgr.playerControllerSlotOf(phone), slot, 'the same slot, the same player, no press');
      assert.equal(of(log, 'player-controller-slot-unbound').length, 0);
    });
  }
});

test('Unavailable longer than the slot-kept time: the slot is unbound (reason unavailable), the phone stays added', async () => {
  await withRig({ manager: { unbindPlayerControllerSlotAfterUnavailableMs: 30000 } }, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const phone = mgr.addPhoneController();
    mgr.joinPlayerWithController(phone);
    mgr.setPhoneControllerAvailable(phone, false);
    rig.tick(20000);
    mgr.setPhoneControllerAvailable(phone, true);
    rig.tick(20000);
    assert.ok(mgr.playerControllerSlotOf(phone), 'back in time: the timer starts again next time');
    mgr.setPhoneControllerAvailable(phone, false);
    rig.tick(31000);
    assert.equal(mgr.playerControllerSlotOf(phone), null);
    assert.deepEqual(of(log, 'player-controller-slot-unbound').map((e) => e.reason), ['unavailable']);
    assert.deepEqual(mgr.players, [], 'a lobby removes the player with its last slot');
    assert.deepEqual(mgr.phoneControllers(), [phone]);
    mgr.setPhoneControllerAvailable(phone, true);
    assert.equal(mgr.playerControllerSlotOf(phone), null, 'Available with no slot: the game binds it again');
  });
});

test('removePhoneController: its slot is unbound (reason game) and it is forgotten', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const log = recordMgr(mgr);
  const phone = mgr.addPhoneController();
  const player = mgr.joinPlayerWithController(phone);
  const slot = player.playerControllerSlots[0];
  assert.equal(mgr.removePhoneController(phone), true);
  assert.equal(slot.exists, false);
  assert.deepEqual(of(log, 'player-controller-slot-unbound').map((e) => [e.slot, e.reason]), [[slot, 'game']]);
  assert.equal(phone.available, false);
  assert.deepEqual([mgr.controllers(), mgr.phoneControllers(), mgr.allControllers()], [[], [], []]);
  assert.equal(mgr.removePhoneController(phone), false);
  assert.equal(mgr.setPhoneControllerAvailable(phone, true), false, 'a phone the manager let go is not changed');
  // The place is free for the next controller at once (no cooldown: nobody holds a button on a phone that left).
  const again = mgr.addPhoneController();
  assert.equal(mgr.joinPlayerWithController(again).playerControllerSlots[0].id, 'P1');
});

test('unbind and bind from code, the player kept: a phone can move to another player', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, removePlayerWhenLastPlayerControllerSlotUnbound: false });
  const phone = mgr.addPhoneController();
  const a = mgr.joinPlayerWithController(phone);
  assert.equal(mgr.unbindPlayerControllerSlot(a.playerControllerSlots[0], { reason: 'left' }), true);
  assert.deepEqual(mgr.players, [a]);
  assert.equal(mgr.playerControllerSlotOf(phone), null);
  const b = mgr.addPlayer();
  const s = mgr.bindPlayerControllerSlot(b, phone, { how: 'code' });
  assert.equal(s.player, b);
  assert.equal(s.id, 'P2', "player 2's place");
});

test('controllerRoster: an Available phone in no slot is a phone row; a phone in a slot is that slot\'s row', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4 });
  const p1 = mgr.addPhoneController({ name: 'Phone 1' });
  const p2 = mgr.addPhoneController({ name: 'Phone 2' });
  mgr.joinPlayerWithController(p1);
  let rows = mgr.controllerRoster([]);
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.slotted, r.available, r.connection, r.controllerKey]),
    [['slot', 'Phone 1', true, true, 'phone', p1.key], ['phone', 'Phone 2', false, true, 'phone', p2.key]]);
  mgr.setPhoneControllerAvailable(p1, false);
  mgr.setPhoneControllerAvailable(p2, false);
  rows = mgr.controllerRoster([]);
  assert.deepEqual(rows, [], 'a disconnected phone has a row only with includeUnavailable');
  rows = mgr.controllerRoster([], { includeUnavailable: true });
  assert.deepEqual(rows.map((r) => [r.kind, r.name, r.available]), [['slot', 'Phone 1', false]]);
});

test('connectHidDevice never attaches a WebHID device to a phone\'s place (review of #195)', async () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const phone = mgr.addPhoneController();
  const [p1] = mgr.joinPlayerWithController(phone).playerControllerSlots;
  const ds = { vendorId: 0x054c, productId: 0x0ce6, productName: 'DualSense Wireless Controller', opened: true };
  mgr.poolDevice = async (d) => ({ device: d, driver: null, synthetic: null });
  const orig = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { hid: { getDevices: async () => [ds], requestDevice: async () => [] } } });
  try {
    await mgr.connectHidDevice({ prompt: false, playerControllerSlot: p1 });
  } finally {
    if (orig) Object.defineProperty(globalThis, 'navigator', orig); else delete globalThis.navigator;
  }
  assert.equal(p1.controller, phone);
  assert.equal(p1.controller.kind, 'phone');
  assert.equal(p1.hidDevice, null, 'the phone\'s place holds no WebHID device');
});

test('a phone away defers no pad\'s "now Available" to the end of the frame', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2 } }, (rig) => {
    const mgr = rig.mgr;
    const phone = mgr.addPhoneController();
    mgr.joinPlayerWithController(phone);
    mgr.setPhoneControllerAvailable(phone, false);
    rig.tick(50);
    assert.equal(mgr._availabilityDeferred, false);
  });
});
