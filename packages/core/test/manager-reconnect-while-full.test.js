// ============================================================
// A controller returning to its own slot while presses bind no new slot
// ============================================================
//
// `bindPlayerControllerSlotOnPress` decides one thing: does a fresh press on
// an Available controller that no slot holds bind a NEW slot? It must never
// stop a controller from going back to the slot it already has. Energy Blade
// turns it off when its table is full (4 players), so a gyro controller that
// dropped out and came back had to find its own slot with the setting off:
// it got its buttons back but its WebHID source (the gyro) was never
// re-attached, and the player lost its blade.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { slotIn } from './helpers.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);

/** Four players, the fourth on a DualSense (Gamepad pad + WebHID gyro); then presses bind no new slot. */
async function fullTable(rig) {
  const mgr = rig.mgr;
  const others = ['switchpro', 'switchpro', 'switchpro'].map((m) => rig.pads.plug(m));
  const ds = rig.pads.plug('dualsense');
  rig.tick(100);
  for (const i of others) pressA(rig, i);
  pressA(rig, ds);
  assert.equal(mgr.playerControllerSlots.length, 4, '(setup) four players');
  const slot = mgr.playerControllerSlotOf(mgr.controllerForGamepad(ds));
  assert.ok(slot, '(setup) the DualSense is in a slot');
  assert.equal(rig.keyOf(slot.hidDevice), 'ds', '(setup) with its WebHID source (the gyro)');
  mgr.bindPlayerControllerSlotOnPress = false;   // the table is full
  return { slot, ds };
}

test('table full: a gyro controller that drops out and returns (pad first) gets its gyro back and keeps its slot', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], manager: { maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: 30000 } }, async (rig) => {
    const mgr = rig.mgr;
    const { slot, ds } = await fullTable(rig);
    const player = slot.player;

    rig.pads.unplug(ds);
    rig.hid.disconnect('ds');
    rig.tick(500);
    assert.equal(slot.exists, true, 'kept while Unavailable');
    assert.equal(slot.controller.available, false);

    rig.pads.replug(ds);           // the Gamepad pad comes back first ...
    rig.tick(100);
    await rig.connect('ds');       // ... then its WebHID handle, as a new HIDDevice
    rig.tick(200);
    assert.equal(slot.exists, true);
    assert.equal(rig.keyOf(slot.hidDevice), 'ds', 'its gyro is attached again, with presses binding no new slot');
    assert.equal(slot.controller.available, true);

    rig.tick(31000);               // past the grace: nothing unbinds it
    assert.equal(slot.exists, true, 'the slot outlives the grace');
    assert.deepEqual(mgr.players.includes(player), true, 'and so does its player');
    assert.equal(mgr.playerControllerSlots.length, 4);
  });
});

test('table full: a gyro controller that returns WebHID first also gets its own slot back', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], manager: { maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: 30000 } }, async (rig) => {
    const mgr = rig.mgr;
    const { slot, ds } = await fullTable(rig);

    rig.pads.unplug(ds);
    rig.hid.disconnect('ds');
    rig.tick(500);
    await rig.connect('ds');
    rig.tick(100);
    rig.pads.replug(ds);
    rig.tick(200);
    assert.equal(slot.exists, true);
    assert.equal(rig.keyOf(slot.hidDevice), 'ds');
    assert.equal(slot.controller.available, true);
    rig.tick(31000);
    assert.equal(slot.exists, true);
    assert.equal(mgr.playerControllerSlots.length, 4);
  });
});

test('table full: a Steam Controller (WebHID only) that disconnects and returns keeps its slot', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: 30000 } }, async (rig) => {
    const mgr = rig.mgr;
    const others = ['switchpro', 'switchpro', 'switchpro'].map((m) => rig.pads.plug(m));
    rig.tick(100);
    for (const i of others) pressA(rig, i);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    assert.equal(mgr.playerControllerSlots.length, 4, '(setup) four players');
    const slot = mgr.playerControllerSlotOf(mgr.controllerForHidDevice(rig.hid.device('body-1')));
    mgr.bindPlayerControllerSlotOnPress = false;

    rig.hid.disconnect('body-1');
    rig.tick(500);
    await rig.connect('body-1');
    rig.tick(200);
    assert.equal(slot.exists, true);
    assert.equal(slot.controller.available, true);
    assert.equal(rig.keyOf(slot.hidDevice), 'body-1');
    rig.tick(31000);
    assert.equal(slot.exists, true);
  });
});

test("presses binding no new slot: a WebHID slot still adopts its own controller's Gamepad pad", async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], manager: { maxPlayerControllerSlots: 4 } }, async (rig) => {
    const mgr = rig.mgr;
    const i = rig.pads.plug('dualsense', { hidden: true });   // the browser hasn't shown the pad yet
    rig.tick(100);
    rig.tapHid('ds', FACE_A.ds5Usb, 70).tick(100);            // ✕ over WebHID binds the slot
    const [slot] = mgr.playerControllerSlots;
    assert.equal(rig.keyOf(slot.hidDevice), 'ds', '(setup) slotted over WebHID');
    assert.equal(slotIn(mgr, slot.id).gamepadIndex, null, '(setup) no pad yet');
    mgr.bindPlayerControllerSlotOnPress = false;
    rig.pads.slots[i]._hidden = false;                         // now it shows the page its pad
    rig.tick(300);
    assert.equal(slotIn(mgr, slot.id).gamepadIndex, i, 'its own pad is adopted into its slot');
    assert.equal(mgr.playerControllerSlots.length, 1);
  });
});
