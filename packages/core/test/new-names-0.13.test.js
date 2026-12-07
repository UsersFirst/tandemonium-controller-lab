// ============================================================
// controller-core 0.13: the model's names for the last older calls
// ============================================================
//
// lab #176. Every name here came in 0.13 for a call that had only an older
// name. One setting grew a value: the slot-kept time can be given for each
// cause of Unavailable.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { readFileSync } from 'node:fs';
import { ControllerManager, isHidEntryAvailable } from '../src/manager.js';
import * as units from '../src/units.js';

// The barrel (src/index.js) loads SensorFusion, which needs `three`; CI runs
// these tests with no install. Its export list is read as text instead.
const barrel = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const exported = (name) => barrel.includes('  ' + name + ',');

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);

// ── 1. Which controller is this pad, this device? ──

test('controllerForGamepad(index) and controllerForHidDevice(device) name the controller', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    const pad = mgr.controllerForGamepad(x);
    const body = mgr.controllerForHidDevice(rig.hid.device('body-1'));
    assert.ok(pad && body && pad !== body);
    assert.equal(pad.available, true);
    assert.equal(mgr.controllers().includes(pad), true);
    assert.equal(mgr.controllers().includes(body), true);
    assert.equal(mgr.playerControllerSlotOf(pad), mgr.playerControllerSlots[0], 'the pad that pressed is in the slot');
    assert.equal(mgr.playerControllerSlotOf(body), null);
    assert.equal(mgr.controllerForGamepad(7), null, 'no pad at that index');
    assert.equal(mgr.controllerForHidDevice(null), null);
    assert.equal(mgr.controllerForHidDevice({}), null, 'a device the manager does not hold');
  });
});

test('Controller is the exported class of a controller', async () => {
  assert.equal(units.DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS, 4000);
  assert.equal(new ControllerManager().controllerUnavailableAfterMs, units.DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS);
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    rig.tick(50);
    assert.ok(rig.mgr.controllerForHidDevice(rig.hid.device('body-1')) instanceof units.Controller);
  });
  for (const name of ['Controller', 'DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS', 'isHidEntryAvailable']) {
    assert.equal(exported(name), true, `the package exports ${name}`);
  }
});

// ── 5. Connect a WebHID controller; what a slot's controller is called ──

test('connectHidDevice() holds an approved device: Available with no slot, and a press binds one', async () => {
  await withRig({}, async (rig) => {
    const mgr = rig.mgr;
    rig.hid.add({ ...hidDevice.dualsenseUsb('ds-a'), connected: true });
    await rig.settle();
    const dev = rig.hid.device('ds-a');
    // The hot-plug listener already holds it: nothing new to connect, no prompt.
    assert.equal(await mgr.connectHidDevice({ prompt: false }), null);
    assert.equal(mgr.hidEntryWithoutPlayerControllerSlot(dev).device, dev);
    rig.tick(100);
    rig.tapHid('ds-a', FACE_A.ds5Usb, 70).tick(100);
    assert.equal(mgr.playerControllerSlots.length, 1);
    assert.equal(mgr.playerControllerSlots[0].hidDevice, dev);
  });
});

test('connectHidDevice({ playerControllerSlot }) gives the slot its WebHID source', async () => {
  {
    await withRig({}, async (rig) => {
      const mgr = rig.mgr;
      mgr.unwireHidHotplug();   // only the Connect button brings the device in
      const x = rig.pads.plug('dualsense');
      rig.tick(50);
      pressA(rig, x);
      const [slot] = mgr.playerControllerSlots;
      assert.equal(slot.hidDevice, null, 'bound over the Gamepad API only');
      rig.hid.add(hidDevice.dualsenseUsb('ds-a'));
      const pump = setInterval(() => rig.hid.emitAll(), 1);
      let dev;
      try {
        dev = await mgr.connectHidDevice({ prompt: false, playerControllerSlot: slot });
      } finally { clearInterval(pump); }
      assert.equal(dev, rig.hid.device('ds-a'));
      assert.equal(slot.hidDevice, dev, 'the slot has its WebHID source at once');
      assert.equal(mgr.hidEntryWithoutPlayerControllerSlot(dev), null, 'a slot holds it');
      assert.deepEqual(mgr.playerControllerSlots, [slot], 'no second slot');
    });
  }
});

test('connectHidDevice() takes the slot by its id too, and throws without WebHID', async () => {
  await withRig({}, async (rig) => {
    const mgr = rig.mgr;
    mgr.unwireHidHotplug();
    const x = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    rig.hid.add(hidDevice.dualsenseUsb('ds-a'));
    const pump = setInterval(() => rig.hid.emitAll(), 1);
    try { await mgr.connectHidDevice({ prompt: false, playerControllerSlot: 'P1' }); } finally { clearInterval(pump); }
    assert.equal(mgr.playerControllerSlots[0].hidDevice, rig.hid.device('ds-a'));
    const hid = navigator.hid;
    navigator.hid = undefined;
    try { await assert.rejects(() => mgr.connectHidDevice(), /WebHID not available/); } finally { navigator.hid = hid; }
  });
});

test('playerControllerSlotIdentity(slot) names the controller in a slot', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    pressA(rig, x);
    const steam = mgr.playerControllerSlotOf(mgr.controllerForHidDevice(rig.hid.device('body-1')));
    const pad = mgr.playerControllerSlotOf(mgr.controllerForGamepad(x));
    assert.equal(mgr.playerControllerSlotIdentity(steam).glyphFamily, 'steam');
    assert.equal(mgr.playerControllerSlotIdentity(pad).shortName, 'Switch Pro');
    assert.equal(mgr.playerControllerSlotIdentity(pad.id).shortName, 'Switch Pro', 'by the slot id');
    const none = mgr.playerControllerSlotIdentity('P4');
    assert.equal(none.entry, null, 'no slot has that id: the unknown identity');
    mgr.unbindPlayerControllerSlot(pad);
    assert.equal(mgr.playerControllerSlotIdentity(pad).entry, null, 'a slot that no longer exists holds nothing');
  });
});

// ── The WebHID entries no slot holds ──

test('hidEntriesWithoutPlayerControllerSlot(), …(device) and the Available ones', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1'), hidDevice.steamPuck('body-2')] }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    const key = (e) => rig.keyOf(e.device);
    assert.deepEqual(mgr.hidEntriesWithoutPlayerControllerSlot().map(key).sort(), ['body-1', 'body-2', 'idle']);
    assert.deepEqual(mgr.hidEntriesWithoutPlayerControllerSlot(), [...mgr._hidEntriesWithoutSlot.values()], 'the same entries the private map holds');
    assert.deepEqual(mgr.availableHidEntriesWithoutPlayerControllerSlot().map(key).sort(), ['body-1', 'body-2'], 'a receiver interface that never reported is left out');
    const idle = mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('idle'));
    const one = mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('body-1'));
    assert.equal(idle, mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('idle')));
    assert.deepEqual([isHidEntryAvailable(idle, rig.now), isHidEntryAvailable(one, rig.now)], [false, true]);
    assert.equal(isHidEntryAvailable(null), false);

    // A copy: changing it changes nothing in the manager.
    mgr.hidEntriesWithoutPlayerControllerSlot().length = 0;
    assert.equal(mgr.hidEntriesWithoutPlayerControllerSlot().length, 3);

    // Bound: a slot holds it, so it is in neither list.
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    assert.equal(mgr.playerControllerSlots.length, 1);
    assert.deepEqual(mgr.hidEntriesWithoutPlayerControllerSlot().map(key).sort(), ['body-2', 'idle']);
    assert.deepEqual(mgr.availableHidEntriesWithoutPlayerControllerSlot().map(key), ['body-2']);
    assert.equal(mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('body-1')), null);
    assert.equal(mgr.hidEntryWithoutPlayerControllerSlot(null), null);

    // Stopped reporting: still held, no longer Available.
    rig.hid.silence('body-2', true);
    rig.tick(mgr.controllerUnavailableAfterMs + 100);
    assert.deepEqual(mgr.availableHidEntriesWithoutPlayerControllerSlot(), []);
    assert.equal(mgr.hidEntriesWithoutPlayerControllerSlot().map(key).includes('body-2'), true);
  });
});

// ── 4. The slot-kept time, for each cause of Unavailable ──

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
    const stopReporting = () => { rig.hid.silence('body-1', true); rig.tick(mgr.controllerUnavailableAfterMs + 100); };
    fn({ rig, mgr, x, steam, pad, log, stopReporting });
  });
}

test('{ stoppedReporting: 0, disconnected: Infinity }: switched off unbinds at once, a disconnect keeps the slot', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0, disconnected: Infinity } }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
    stopReporting();
    assert.equal(steam.exists, false, 'unbound as soon as it is Unavailable');
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot: steam, reason: 'unavailable' }]);
    rig.pads.unplug(x);
    rig.tick(120_000);
    assert.equal(pad.exists, true, 'a disconnected controller keeps its slot, however long');
    assert.equal(pad.controller.unavailableBecause, 'disconnected');
    rig.pads.replug(x);
    rig.tick(100);
    assert.deepEqual(mgr.playerControllerSlots, [pad], 'and plays on in it with no press');
    assert.equal(pad.controller.available, true);
  });
});

test('that value is what the manager does by default (and when the setting is null)', async () => {
  const run = async (manager) => {
    const out = {};
    await withTwoSlots(manager, ({ rig, x, steam, pad, log, stopReporting }) => {
      stopReporting();
      rig.pads.unplug(x);
      rig.tick(60_000);
      out.exists = [steam.exists, pad.exists];
      out.unbound = of(log, 'player-controller-slot-unbound').map((d) => [d.slot.id, d.reason]);
      out.players = rig.mgr.players.map((p) => p.id);
    });
    return out;
  };
  const byDefault = await run({});
  const bySetting = await run({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0, disconnected: Infinity } });
  assert.deepEqual(bySetting, byDefault);
  assert.deepEqual(await run({ unbindPlayerControllerSlotAfterUnavailableMs: null }), byDefault);
  assert.deepEqual(byDefault.exists, [false, true]);
  const mgr = new ControllerManager();
  assert.deepEqual(mgr.unbindPlayerControllerSlotAfterUnavailableMs, { stoppedReporting: 0, disconnected: Infinity });
  mgr.unbindPlayerControllerSlotAfterUnavailableMs = null;
  assert.deepEqual([mgr._slotKeptMs('stopped-reporting'), mgr._slotKeptMs('disconnected')], [0, Infinity], 'null goes back to the default');
});

test('{ stoppedReporting: Infinity, disconnected: 0 }: the other way round', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: Infinity, disconnected: 0 } }, ({ rig, x, steam, pad, log, stopReporting }) => {
    stopReporting();
    rig.tick(60_000);
    assert.equal(steam.exists, true, 'switched off: kept');
    rig.pads.unplug(x);
    rig.tick(50);
    assert.equal(pad.exists, false, 'disconnected: unbound at once');
    assert.deepEqual(of(log, 'player-controller-slot-unbound'), [{ slot: pad, reason: 'unavailable' }]);
  });
});

test('a duration for each cause, and a cause left out is kept', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 2000, disconnected: 5000 } }, ({ rig, x, steam, pad, stopReporting }) => {
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(1500);
    assert.deepEqual([steam.exists, pad.exists], [true, true]);
    rig.tick(1000);
    assert.deepEqual([steam.exists, pad.exists], [false, true], 'the shorter time ran out first');
    rig.tick(3000);
    assert.deepEqual([steam.exists, pad.exists], [false, false]);
  });
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0 } }, ({ rig, x, steam, pad, stopReporting }) => {
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(60_000);
    assert.deepEqual([steam.exists, pad.exists], [false, true], '`disconnected` left out: kept');
  });
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: {} }, ({ rig, x, steam, pad, stopReporting }) => {
    stopReporting();
    rig.pads.unplug(x);
    rig.tick(60_000);
    assert.deepEqual([steam.exists, pad.exists], [true, true], 'both left out: both kept');
  });
});

test('the setting is writable while slots exist: a lobby value on the way in, a ride value on the way out', async () => {
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: Infinity }, ({ rig, mgr, steam, pad, stopReporting }) => {
    stopReporting();
    rig.tick(10_000);
    assert.equal(steam.exists, true, 'mid-ride: kept');
    mgr.unbindPlayerControllerSlotAfterUnavailableMs = { stoppedReporting: 0, disconnected: Infinity };
    rig.tick(50);
    assert.deepEqual([steam.exists, pad.exists], [false, true], 'back in the lobby: the switched-off controller frees its place');
  });
});

test('a WebHID controller that disconnects follows `disconnected`, not `stoppedReporting`', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0, disconnected: 2000 } } }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    const [slot] = mgr.playerControllerSlots;
    rig.hid.disconnect('body-1');
    rig.tick(1000);
    assert.equal(slot.exists, true);
    assert.equal(slot.controller.unavailableBecause, 'disconnected');
    rig.tick(1200);
    assert.equal(slot.exists, false);
  });
});

// ── Roster rows: position, ready, controllerKey ──

test('controllerRoster: positionOf gives rows `position` and `ready`', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('dualsense');
    rig.pads.plug('switchpro');
    rig.tick(50);
    pressA(rig, a);
    const place = { team: 'red', role: 'player', label: 'P1', tone: 'team-b' };
    const pads = rig.pads.snapshot();

    let rows = mgr.controllerRoster(pads);
    assert.deepEqual(rows.map((r) => [r.kind, r.slotted, r.position, r.ready]), [['slot', true, null, false], ['pad', false, null, false]]);
    assert.equal(rows[0].controllerKey, mgr.playerControllerSlots[0].controller.key);
    assert.equal(rows[1].controllerKey, mgr.controllerForGamepad(1).key);

    rows = mgr.controllerRoster(pads, { positionOf: (id) => (id === 'P1' ? { player: 1 } : null) });
    assert.deepEqual([rows[0].player, rows[0].position, rows[0].ready], [1, null, false], 'a player number without a position');

    rows = mgr.controllerRoster(pads, { positionOf: () => ({ player: 1, position: place }) });
    assert.deepEqual(rows[0].position, place, "the app's words pass through untouched");
    assert.equal(rows[0].ready, false);

    rows = mgr.controllerRoster(pads, { positionOf: () => ({ player: 1, position: { team: 'a' }, ready: true }) });
    assert.deepEqual([rows[0].position, rows[0].ready], [{ team: 'a', role: null }, true]);

    // The keyboard row takes a position too.
    const k = mgr.controllerRoster(pads, { keyboard: { player: 2, position: { label: 'KEYS' }, ready: true } }).at(-1);
    assert.deepEqual([k.kind, k.slotted, k.player, k.position.label, k.ready], ['keyboard', true, 2, 'KEYS', true]);
    const plain = mgr.controllerRoster(pads, { keyboard: true }).at(-1);
    assert.deepEqual([plain.slotted, plain.position, plain.ready], [false, null, false]);
  });
});

// ── Options under the model's words ──

test('the options leaveGestureHoldMs, rebindCooldownMs and twinBindHoldMs', async () => {
  const mgr = new ControllerManager({ leaveGestureHoldMs: 900, rebindCooldownMs: 400, twinBindHoldMs: 120 });
  assert.deepEqual([mgr.opts.leaveGestureHoldMs, mgr.opts.rebindCooldownMs, mgr.opts.twinBindHoldMs], [900, 400, 120]);
  const byDefault = new ControllerManager();
  assert.deepEqual([byDefault.opts.leaveGestureHoldMs, byDefault.opts.rebindCooldownMs, byDefault.opts.twinBindHoldMs], [2000, 1500, 200]);

  // They do what they say: a 600 ms hold leaves, and the same controller waits 400 ms before a press binds again.
  await withRig({ manager: { leaveGestureHoldMs: 600, rebindCooldownMs: 400 } }, (rig) => {
    const m = rig.mgr;
    const x = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    const [slot] = m.playerControllerSlots;
    rig.pads.hold(x, 'HOME', true);
    rig.tick(500);
    assert.equal(slot.exists, true);
    rig.tick(200);
    assert.equal(slot.exists, false, 'held for leaveGestureHoldMs');
    rig.pads.hold(x, 'HOME', false);
    rig.tick(100);
    rig.tapPad(x, 'A', 60);
    assert.equal(m.playerControllerSlots.length, 0, 'inside rebindCooldownMs');
    rig.tick(400);
    pressA(rig, x);
    assert.equal(m.playerControllerSlots.length, 1, 'after it');
  });
});

// ── What a frame changed ──

test('ingestFrame returns the slots bound and unbound in that frame', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');
    rig.tick(50);
    const seen = { bound: [], unbound: [] };
    const frame = rig.frame.bind(rig);
    rig.frame = () => { const r = frame(); seen.bound.push(...r.bound); seen.unbound.push(...r.unbound); return r; };

    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    pressA(rig, x);
    assert.deepEqual(seen.bound, mgr.playerControllerSlots, 'each new slot once, in the frame it was bound');
    assert.deepEqual(seen.unbound, []);
    const [steam, pad] = seen.bound;

    // A kept slot whose controller returns is not a new slot.
    rig.pads.unplug(x);
    rig.tick(100);
    rig.pads.replug(x);
    rig.tick(100);
    assert.equal(seen.bound.length, 2);

    rig.hid.silence('body-1', true);
    rig.tick(mgr.controllerUnavailableAfterMs + 100);
    assert.deepEqual(seen.unbound, [{ slot: steam, reason: 'unavailable' }], 'the reason of the event');
    assert.equal(rig.lastResult.bound.length + rig.lastResult.unbound.length, 0, 'a quiet frame returns empty lists');

    mgr.unbindPlayerControllerSlot(pad, { reason: 'left' });
    rig.tick(50);
    assert.equal(seen.unbound.length, 1, 'an unbind from code between frames is not a frame result');
  });
});
