// ============================================================
// Controller units — public API and the edges of the twin rules
// ============================================================
//
// The acceptance and bug-table tests cover what the TV saw. These pin the API
// apps build on (units(), unit.frame(), steamSlot, slot presence events,
// ingestFrame's `why`) and the cases the twin rules must NOT break: a real Xbox
// pad next to a Steam Controller still joins, and a pad wrongly taken for a
// twin is let go on its first press of its own.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}

test('a real Xbox pad beside a pooled Steam Controller (no Steam) still joins: its first press waits twinBindHoldMs, then binds a slot', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const id0 = rig.mgr.controllerForGamepad(x).id;
    rig.tapPad(x, 'A', 40);                   // a quick tap, released before the hold ends
    assert.equal(rig.slot('P1').state, 'none', 'held while the Steam Controller might report the same press');
    assert.equal(rig.mgr.controllerForGamepad(x).id, id0, 'the pad keeps its unit (and roster row) while it waits');
    rig.tick(rig.mgr.opts.twinBindHoldMs + 50);
    assert.deepEqual(rig.slot('P1'), { id: 'P1', state: 'bound', hid: null, pad: x }, 'then the tap claims, released or not');
    assert.equal(rig.mgr.isTwinPad(x), false);
  });
});

test('a pad taken for a twin (pressed with the Steam Controller) is let go on its first press of its own', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    const x = rig.pads.plug('xbox', { hidden: true });
    rig.tick(50);
    // Two players hit A in the same instant.
    rig.hid.hold('body-1', FACE_A.steam, true); rig.pads.hold(x, 'A', true);
    rig.tick(80);
    rig.hid.hold('body-1', FACE_A.steam, false); rig.pads.hold(x, 'A', false);
    rig.tick(100);
    assert.equal(rig.mgr.isTwinPad(x), true, 'indistinguishable from a twin on that press');
    rig.tick(rig.mgr.opts.twinWindowMs + 100);
    rig.tapPad(x, 'B', 60);                   // the Xbox alone: no hardware press to mirror
    rig.tick(rig.mgr.opts.twinBindHoldMs + 50);
    assert.equal(rig.mgr.isTwinPad(x), false, 'not a twin after all');
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);
    assert.equal(rig.mgr.playerControllerSlots.filter((s) => s.gamepadIndex === x).length, 1, 'and it joins like any pad');
  });
});

test('units(): one per physical controller with sources, identity and a merged frame; twins are sources, not units', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds'), hidDevice.steamPuck('body-1')], steam: [{ index: 0, handle: '100', type: '14' }] }, (rig) => {
    rig.mgr.bindPlayerControllerSlotOnPress = false;
    const dsPad = rig.pads.plug('dualsense');
    const twin = rig.pads.plug('xbox', { hidden: true });
    rig.tick(50);
    rig.hid.hold('body-1', FACE_A.steam, true); rig.tick(8); rig.pads.hold(twin, 'A', true); rig.tick(60);
    const units = rig.mgr.controllers();
    assert.equal(units.length, 2);
    const ds = rig.mgr.controllerForHidDevice(rig.hid.device('ds'));
    const sc = rig.mgr.controllerForHidDevice(rig.hid.device('body-1'));
    assert.deepEqual(ds.sources.map((x) => x.kind), ['webhid', 'gamepad']);
    assert.equal(ds.padIndex, dsPad);
    assert.equal(ds.identity.name, 'Sony DualSense');
    assert.deepEqual(sc.sources.map((x) => x.kind), ['webhid', 'steam-xinput']);
    assert.equal(rig.mgr.controllerForGamepad(twin), sc, 'the twin index resolves to its controller');
    assert.equal(sc.frame().buttons[0].pressed, true, 'frame reads the hardware');
    rig.hid.hold('body-1', FACE_A.steam, false); rig.tick(16);
    assert.equal(sc.frame().buttons[0].pressed, false, 'and not the twin\'s late echo');
    assert.ok(units.every((u) => typeof u.key === 'string' && u.available && u.unavailableBecause === null));
  });
});

test('a pad-only Steam-captured controller carries its Steam slot (so an app can tell its stick is Steam\'s gyro)', async () => {
  await withRig({ steam: [{ index: 0, handle: '100', type: '14' }, { index: 1, handle: '101', type: '13' }] }, (rig) => {
    rig.pads.plug('xbox'); rig.pads.plug('xbox');
    rig.tick(50);
    assert.deepEqual(rig.mgr.controllerForGamepad(0).steamSlot, { index: 0, handle: '100', type: '14' });
    assert.equal(rig.mgr.controllerForGamepad(1).steamSlot.type, '13');
    assert.equal(rig.mgr.controllers().length, 2);
  });
});

test('bindPlayerControllerSlotToGamepad on a twin binds the slot to its controller over WebHID', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], steam: [{ index: 0, handle: '100', type: '14' }] }, (rig) => {
    rig.mgr.bindPlayerControllerSlotOnPress = false;
    const twin = rig.pads.plug('xbox');
    rig.tick(50);
    assert.equal(rig.mgr.isTwinPad(twin), true, 'Steam\'s map names it (counts agree), before any press');
    assert.ok(rig.bindGamepad('P2', rig.pads.snapshot()[twin], rig.pads.snapshot()));
    assert.deepEqual(rig.slot('P2'), { id: 'P2', state: 'bound', hid: 'body-1', pad: null });
  });
});

test('availability: the manager says when a slotted controller stops reporting and returns; ingestFrame says why a slot was unbound', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    rig.tapHid('body-1', FACE_A.steam, 60).tick(100);
    const slot = rig.pcs('P1');
    const events = [];
    rig.mgr.on('controller-availability-changed', (d) => { if (d.controller === slot.controller) events.push([d.available, d.unavailableBecause]); });
    rig.mgr.unbindPlayerControllerSlotAfterUnavailableMs = Infinity;
    rig.hid.silence('body-1', true); rig.tick(4200);
    rig.hid.silence('body-1', false); rig.tick(50);
    assert.deepEqual(events, [[false, 'stopped-reporting'], [true, null]]);
    assert.equal(slot.exists, true, 'kept through it');
    rig.mgr.unbindPlayerControllerSlotAfterUnavailableMs = null;
    rig.hid.silence('body-1', true);
    let unbound = null;
    for (let i = 0; i < 300 && !unbound; i++) { rig.tick(16); unbound = rig.lastResult.unbound[0] || null; }
    assert.deepEqual(unbound, { slot, reason: 'unavailable' });
    assert.equal(slot.exists, false);
  });
});
test('bind at boot (bindPlayerControllerSlotToFirstAvailableGamepad) never takes a pad that may be Steam\'s twin, before any press', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], steam: [] }, (rig) => {
    const x = rig.pads.plug('xbox');            // under Steam: maybe body 1's echo, maybe a real pad
    rig.tick(50);
    assert.equal(rig.bindFirstGamepad('P1', rig.pads.snapshot()), null, 'no evidence either way: defer to a press');
    assert.equal(rig.slot('P1').state, 'none');
    rig.tapHid('body-1', FACE_A.steam, 8); rig.tapPad(x, 'A', 60); rig.tick(300);
    assert.equal(rig.mgr.isTwinPad(x), true);
    assert.equal(rig.slot('P1').hid, 'body-1', 'the press seats the controller itself');
  });
});

test('bind at boot still takes a lone real pad when nothing could be mirrored', async () => {
  await withRig({}, (rig) => {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    assert.ok(rig.bindFirstGamepad('P1', rig.pads.snapshot()));
    assert.equal(rig.slot('P1').pad, x);
  });
});
