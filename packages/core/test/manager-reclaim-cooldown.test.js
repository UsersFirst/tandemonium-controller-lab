// ============================================================
// The re-bind cooldown follows the unbind reason
// ============================================================
//
// After a player leaves on purpose (the PS/Home hold, B in a lobby) the button
// is often still down, so for reclaimCooldownMs a press from that controller
// binds no new slot. That is the cooldown's only job. When the game or the
// slot-kept timer unbinds a slot whose controller went Unavailable, nothing is
// holding a button, and the controller's first press back must bind a slot at
// once. The cooldown belongs to the controller that left, never to the slot:
// it doesn't stop another controller's press binding a free slot.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const TWO = { hid: [hidDevice.dualsenseUsb('ds-a'), hidDevice.dualsenseUsb('ds-b')] };
const slotOf = (rig, key) => rig.mgr.playerControllerSlotOf(rig.mgr.unitForDevice(rig.hid.device(key)));

for (const reason of ['unavailable', 'duplicate', 'game']) {
  test(`unbound with reason '${reason}': the WebHID controller's next press binds a slot at once`, async () => {
    await withRig(TWO, (rig) => {
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
      const slot = slotOf(rig, 'ds-a');
      assert.ok(slot, '(setup) slotted');
      const t0 = rig.now;
      rig.mgr.unbindPlayerControllerSlot(slot, { reason, now: t0 });
      rig.tick(100);
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
      assert.ok(rig.now - t0 < rig.mgr.opts.reclaimCooldownMs, '(the press is inside reclaimCooldownMs)');
      assert.ok(slotOf(rig, 'ds-a'), 'bound again with no wait');
    });
  });
}

test("the game's default unbind of a Gamepad API pad: its next press binds a slot at once", async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
    const [slot] = rig.mgr.playerControllerSlots;
    rig.mgr.unbindPlayerControllerSlot(slot, { now: rig.now });
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(50);
    assert.equal(rig.mgr.playerControllerSlots.length, 1, 'bound again with no wait');
  });
});

for (const reason of ['gesture', 'left']) {
  test(`a deliberate leave ('${reason}') arms the cooldown on that controller`, async () => {
    await withRig(TWO, (rig) => {
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
      rig.mgr.unbindPlayerControllerSlot(slotOf(rig, 'ds-a'), { reason, now: rig.now });
      rig.tick(100);
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
      assert.equal(slotOf(rig, 'ds-a'), null, 'a press inside the cooldown binds nothing');
      rig.tick(rig.mgr.opts.reclaimCooldownMs);
      rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
      assert.ok(slotOf(rig, 'ds-a'), 'after the cooldown it binds');
    });
  });
}

test('cooldown: true asks for the cooldown whatever the reason; cooldown: false skips it', async () => {
  await withRig(TWO, (rig) => {
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
    rig.mgr.unbindPlayerControllerSlot(slotOf(rig, 'ds-a'), { reason: 'game', cooldown: true, now: rig.now });
    rig.tick(100);
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
    assert.equal(slotOf(rig, 'ds-a'), null, 'cooldown: true holds it off');
    rig.tick(rig.mgr.opts.reclaimCooldownMs);
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
    const slot = slotOf(rig, 'ds-a');
    assert.ok(slot);
    rig.mgr.unbindPlayerControllerSlot(slot, { reason: 'left', cooldown: false, now: rig.now });
    rig.tick(100);
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
    assert.ok(slotOf(rig, 'ds-a'), 'cooldown: false: bound again with no wait');
  });
});

test("one controller's cooldown never stops another controller's press binding the free slot", async () => {
  await withRig(TWO, (rig) => {
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
    assert.deepEqual(rig.slotsHolding('ds-a'), ['P1']);
    rig.mgr.unbindPlayerControllerSlot(slotOf(rig, 'ds-a'), { reason: 'left', now: rig.now });
    rig.tick(100);
    rig.tapHid('ds-b', FACE_A.ds5Usb, 70).tick(50);   // inside ds-a's cooldown
    assert.ok(slotOf(rig, 'ds-b'), 'the other DualSense binds a slot straight away');
    assert.equal(slotOf(rig, 'ds-a'), null, 'the one that left is still cooling down');
  });
});

test('releaseSlotToPool (the older lobby leave) keeps its cooldown', async () => {
  await withRig(TWO, (rig) => {
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
    assert.equal(rig.mgr.releaseSlotToPool('P1', rig.now), true);
    rig.tick(100);
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(50);
    assert.equal(slotOf(rig, 'ds-a'), null, 'held off for reclaimCooldownMs');
  });
});
