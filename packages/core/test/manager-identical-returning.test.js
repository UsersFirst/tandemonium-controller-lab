// ============================================================
// A controller coming back to its slot while identical controllers are about
// ============================================================
//
// The browser can't tell two identical controllers apart (WebHID gives no
// serial number). Tandemonium's versus join screen, three DualSenses: P2's
// drops off Bluetooth while a third one, that nobody joined with, is
// connected; the third was pulled into P2's slot.
//
// The rule: a controller goes back to its slot WITHOUT a press only when it is
// the one controller of its model not in use. When identical spares are
// present, the returning controller presses a button to come back. A
// controller that was already there when the slot's controller went away is
// never the one coming back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { slotIn } from './helpers.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);

/** Three DualSenses on WebHID only (Bluetooth, invisible to the Gamepad API): P1 and P2 joined, the third a spare. */
async function threeDualSenses(rig) {
  rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
  rig.tapHid('ds-b', FACE_A.ds5Usb, 70).tick(100);
  assert.deepEqual(rig.slotsHolding('ds-a'), ['P1'], '(setup) P1 is the first DualSense');
  assert.deepEqual(rig.slotsHolding('ds-b'), ['P2'], '(setup) P2 is the second');
  assert.deepEqual(rig.slotsHolding('ds-c'), [], '(setup) the third is a spare');
  return rig.mgr.playerControllerSlots.find((s) => s.id === 'P2');
}
const THREE = { hid: [hidDevice.dualsenseUsb('ds-a'), hidDevice.dualsenseUsb('ds-b'), hidDevice.dualsenseUsb('ds-c')] };

for (const onPress of [false, true]) {
  const mode = onPress ? 'presses bind new slots' : 'presses bind no new slot';
  test(`${mode}: three identical DualSenses, P2's drops; the spare is not taken, and P2's own comes back by a press`, async () => {
    await withRig({ ...THREE, manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, async (rig) => {
      const p2 = await threeDualSenses(rig);
      rig.mgr.bindPlayerControllerSlotOnPress = onPress;

      rig.hid.disconnect('ds-b');
      rig.tick(500);
      assert.equal(p2.exists, true, 'P2 is kept while its controller is Unavailable');
      assert.deepEqual(rig.slotsHolding('ds-c'), [], 'the spare is not pulled into P2');
      assert.equal(rig.slot('P2').hid, null);

      // The spare's press doesn't take P2 either (with presses on it binds its own slot).
      rig.tapHid('ds-c', FACE_A.ds5Usb, 70).tick(100);
      assert.notDeepEqual(rig.slotsHolding('ds-c'), ['P2'], "the spare's press does not take P2");
      if (onPress) assert.deepEqual(rig.slotsHolding('ds-c'), ['P3'], 'it binds a new slot of its own');
      else assert.deepEqual(rig.slotsHolding('ds-c'), [], 'and binds nothing');

      // P2's own DualSense comes back (a new HIDDevice). With an identical spare
      // about it doesn't go back on its own ...
      await rig.connect('ds-b');
      rig.tick(300);
      if (!onPress) assert.equal(rig.slot('P2').hid, null, 'with an identical spare present, no press: not back yet');
      // ... a press brings it back.
      rig.tapHid('ds-b', FACE_A.ds5Usb, 70).tick(100);
      assert.deepEqual(rig.slotsHolding('ds-b'), ['P2'], "P2's own DualSense is back in P2");
      assert.equal(p2.exists, true, 'the same PlayerControllerSlot');
      assert.notDeepEqual(rig.slotsHolding('ds-c'), ['P2']);
    });
  });

  test(`${mode}: the spare unjoined, P2's own comes back with no press only once the spare is gone`, async () => {
    await withRig({ ...THREE, manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, async (rig) => {
      await threeDualSenses(rig);
      rig.mgr.bindPlayerControllerSlotOnPress = onPress;
      rig.hid.disconnect('ds-b');
      rig.tick(300);
      rig.hid.disconnect('ds-c');   // the spare is switched off
      rig.tick(300);
      await rig.connect('ds-b');
      rig.tick(300);
      assert.deepEqual(rig.slotsHolding('ds-b'), ['P2'], 'the only DualSense not in use: back with no press');
    });
  });

  test(`${mode}: one controller of its model: it comes back to its slot with no press`, async () => {
    await withRig({ hid: [hidDevice.dualsenseUsb('ds-a'), hidDevice.dualsenseUsb('ds-b')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, async (rig) => {
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
      rig.tapHid('ds-b', FACE_A.ds5Usb, 70).tick(100);
      rig.mgr.bindPlayerControllerSlotOnPress = onPress;
      rig.hid.disconnect('ds-b');
      rig.tick(500);
      await rig.connect('ds-b');
      rig.tick(300);
      assert.deepEqual(rig.slotsHolding('ds-b'), ['P2'], 'back in P2, no press');
      assert.deepEqual(rig.slotsHolding('ds-a'), ['P1']);
    });
  });

  test(`${mode}: identical Gamepad API pads: the spare pad is not taken when P2's pad leaves; P2's comes back by a press`, async () => {
    await withRig({ manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } }, async (rig) => {
      const mgr = rig.mgr;
      const a = rig.pads.plug('switchpro');
      const b = rig.pads.plug('switchpro');
      rig.tick(100);
      pressA(rig, a);
      pressA(rig, b);
      const p2 = mgr.playerControllerSlots[1];
      assert.equal(slotIn(mgr, 'P2').gamepadIndex, b, '(setup) P2 holds the second pad');
      mgr.bindPlayerControllerSlotOnPress = onPress;
      const c = rig.pads.plug('switchpro');   // an identical spare nobody joined with
      rig.tick(100);

      rig.pads.unplug(b);
      rig.tick(300);
      assert.equal(p2.exists, true);
      assert.notEqual(slotIn(mgr, 'P2').gamepadIndex, c, 'the spare pad is not pulled into P2');

      rig.pads.replug(b);
      rig.tick(300);
      assert.equal(slotIn(mgr, 'P2').gamepadIndex, null, 'with an identical spare present, no press: not back yet');
      pressA(rig, b);
      assert.equal(slotIn(mgr, 'P2').gamepadIndex, b, "a press brings P2's own pad back");
      assert.equal(mgr.playerControllerSlotOf(mgr.controllerForGamepad(c)), null, 'the spare is still in no slot');
    });
  });
}
