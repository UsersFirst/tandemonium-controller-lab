// ============================================================
// controller-core 0.13: the model's names for the last older calls
// ============================================================
//
// lab #176, before step 8. Every name here is new in 0.13 and does what an
// older name did; the older names still work beside them (checked here too),
// and are removed in step 8. One setting grew a value: the slot-kept time can
// be given for each cause of Unavailable.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice, FACE_A } from './harness/rig.js';
import { readFileSync } from 'node:fs';
import { ControllerManager, isHidEntryAvailable, isPresentableEntry } from '../src/manager.js';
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
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);

// ── 1. Which controller is this pad, this device? ──

test('controllerForGamepad(index) and controllerForHidDevice(device) name the controller; the older names agree', async () => {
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
    assert.equal(mgr.unitForPad(x), pad, 'older name, same answer');
    assert.equal(mgr.unitForDevice(rig.hid.device('body-1')), body, 'older name, same answer');
  });
});

test('Controller is the exported class of a controller (ControllerUnit is its older name)', async () => {
  assert.equal(units.Controller, units.ControllerUnit);
  assert.equal(units.DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS, 4000);
  assert.equal(units.DEFAULT_SILENT_AFTER_MS, units.DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS);
  assert.equal(new ControllerManager().controllerUnavailableAfterMs, units.DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS);
  await withRig({ hid: [hidDevice.steamPuck('body-1')] }, (rig) => {
    rig.tick(50);
    assert.ok(rig.mgr.controllerForHidDevice(rig.hid.device('body-1')) instanceof units.Controller);
  });
  for (const name of ['Controller', 'ControllerUnit', 'DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS', 'DEFAULT_SILENT_AFTER_MS', 'isHidEntryAvailable', 'isPresentableEntry']) {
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

test('connectHidDevice({ playerControllerSlot }) gives the slot its WebHID source; connectHidForSlot(id) is the older call', async () => {
  for (const older of [false, true]) {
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
        dev = older ? await mgr.connectHidForSlot(slot.id, { prompt: false }) : await mgr.connectHidDevice({ prompt: false, playerControllerSlot: slot });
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

test('playerControllerSlotIdentity(slot) names the controller in a slot; slotIdentity is its older name', async () => {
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
    assert.deepEqual(mgr.slotIdentity(pad), mgr.playerControllerSlotIdentity(pad));
    assert.deepEqual(mgr.slotIdentity(steam.id), mgr.playerControllerSlotIdentity(steam));
    const none = mgr.playerControllerSlotIdentity('P4');
    assert.equal(none.entry, null, 'no slot has that id: the unknown identity');
    mgr.unbindPlayerControllerSlot(pad);
    assert.equal(mgr.playerControllerSlotIdentity(pad).entry, null, 'a slot that no longer exists holds nothing');
  });
});

// ── The WebHID entries no slot holds (the reads of mgr._hidPool) ──

test('hidEntriesWithoutPlayerControllerSlot(), …(device) and the Available ones: what _hidPool and presentablePoolEntries() gave', async () => {
  await withRig({ hid: [hidDevice.puckIdleSibling('idle'), hidDevice.steamPuck('body-1'), hidDevice.steamPuck('body-2')] }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    const key = (e) => rig.keyOf(e.device);
    assert.deepEqual(mgr.hidEntriesWithoutPlayerControllerSlot().map(key).sort(), ['body-1', 'body-2', 'idle']);
    assert.deepEqual(mgr.hidEntriesWithoutPlayerControllerSlot(), [...mgr._hidPool.values()], 'the same entries the private map holds');
    assert.deepEqual(mgr.availableHidEntriesWithoutPlayerControllerSlot().map(key).sort(), ['body-1', 'body-2'], 'a receiver interface that never reported is left out');
    assert.deepEqual(mgr.presentablePoolEntries(), mgr.availableHidEntriesWithoutPlayerControllerSlot(), 'older name, same answer');
    const idle = mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('idle'));
    const one = mgr.hidEntryWithoutPlayerControllerSlot(rig.hid.device('body-1'));
    assert.equal(idle, mgr._hidPool.get(rig.hid.device('idle')));
    assert.deepEqual([isHidEntryAvailable(idle, rig.now), isHidEntryAvailable(one, rig.now)], [false, true]);
    assert.deepEqual([isPresentableEntry(idle, rig.now), isPresentableEntry(one, rig.now)], [false, true], 'older name, same answer');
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
  // releaseSilentSeats false shows the setting decides, not the older flag.
  await withTwoSlots({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0, disconnected: Infinity }, releaseSilentSeats: false }, ({ rig, mgr, x, steam, pad, log, stopReporting }) => {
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

test('that value is what the manager does by default (the setting null)', async () => {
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
  assert.deepEqual(byDefault.exists, [false, true]);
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

test('controllerRoster: positionOf gives rows `position` and `ready`; seatOf, `seat` and `state` are the older names of the same', async () => {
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
    assert.deepEqual(rows.map((r) => r.unitKey), rows.map((r) => r.controllerKey), 'older name, same value');

    rows = mgr.controllerRoster(pads, { positionOf: (id) => (id === 'P1' ? { player: 1 } : null) });
    assert.deepEqual([rows[0].player, rows[0].position, rows[0].ready], [1, null, false], 'a player number without a position');

    rows = mgr.controllerRoster(pads, { positionOf: () => ({ player: 1, position: place }) });
    assert.deepEqual(rows[0].position, place, "the app's words pass through untouched");
    assert.equal(rows[0].ready, false);
    assert.deepEqual([rows[0].seat, rows[0].state], [rows[0].position, 'seated'], 'the older fields say the same');

    rows = mgr.controllerRoster(pads, { positionOf: () => ({ player: 1, position: { team: 'a' }, ready: true }) });
    assert.deepEqual([rows[0].position, rows[0].ready, rows[0].state], [{ team: 'a', role: null }, true, 'ready']);

    // The older option and shape give the same rows.
    const older = mgr.controllerRoster(pads, { seatOf: () => ({ player: 1, seat: place, ready: true }) });
    const newer = mgr.controllerRoster(pads, { positionOf: () => ({ player: 1, position: place, ready: true }) });
    assert.deepEqual(older, newer);

    // The keyboard row takes a position too.
    const k = mgr.controllerRoster(pads, { keyboard: { player: 2, position: { label: 'KEYS' }, ready: true } }).at(-1);
    assert.deepEqual([k.kind, k.slotted, k.player, k.position.label, k.ready], ['keyboard', true, 2, 'KEYS', true]);
    const plain = mgr.controllerRoster(pads, { keyboard: true }).at(-1);
    assert.deepEqual([plain.slotted, plain.position, plain.ready], [false, null, false]);
  });
});

// ── Options under the model's words ──

test('leaveGestureHoldMs, rebindCooldownMs and twinBindHoldMs are the options releaseHoldMs, reclaimCooldownMs and twinClaimHoldMs', async () => {
  const mgr = new ControllerManager({ leaveGestureHoldMs: 900, rebindCooldownMs: 400, twinBindHoldMs: 120 });
  assert.deepEqual([mgr.opts.releaseHoldMs, mgr.opts.reclaimCooldownMs, mgr.opts.twinClaimHoldMs], [900, 400, 120]);
  const older = new ControllerManager({ releaseHoldMs: 900, reclaimCooldownMs: 400, twinClaimHoldMs: 120 });
  assert.deepEqual([older.opts.releaseHoldMs, older.opts.reclaimCooldownMs, older.opts.twinClaimHoldMs], [900, 400, 120]);
  const byDefault = new ControllerManager();
  assert.deepEqual([byDefault.opts.releaseHoldMs, byDefault.opts.reclaimCooldownMs, byDefault.opts.twinClaimHoldMs], [2000, 1500, 200]);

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

test('ingestFrame returns the slots bound and unbound in that frame (beside the older claimed / released / why)', async () => {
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
    assert.deepEqual([rig.lastResult.claimed, rig.lastResult.released, rig.lastResult.why], [[], [], {}], 'the older fields are still there');

    mgr.unbindPlayerControllerSlot(pad, { reason: 'left' });
    rig.tick(50);
    assert.equal(seen.unbound.length, 1, 'an unbind from code between frames is not a frame result');
  });
});

// ── Review fixes (PR #191) ──

test('on mgr.opts each renamed option is one value under two names: read and write either, at any time', () => {
  const pairs = [
    ['controllerUnavailableAfterMs', 'silentAfterMs', 4000],
    ['leaveGestureHoldMs', 'releaseHoldMs', 2000],
    ['rebindCooldownMs', 'reclaimCooldownMs', 1500],
    ['twinBindHoldMs', 'twinClaimHoldMs', 200],
  ];
  const mgr = new ControllerManager();
  for (const [name, older, byDefault] of pairs) {
    assert.equal(mgr.opts[name], byDefault, `${name} reads the default`);
    assert.equal(mgr.opts[older], byDefault);
    mgr.opts[name] = 111;                                   // write the new name
    assert.equal(mgr.opts[older], 111, `writing ${name} is read as ${older}`);
    mgr.opts[older] = 222;                                  // write the older name
    assert.equal(mgr.opts[name], 222, `writing ${older} is read as ${name}`);
    assert.ok(Object.keys(mgr.opts).includes(name) && Object.keys(mgr.opts).includes(older));
  }
  assert.equal(mgr.controllerUnavailableAfterMs, 222, 'the manager property is the same value too');
  // Given by either name to the constructor, read by both.
  const a = new ControllerManager({ rebindCooldownMs: 0, controllerUnavailableAfterMs: 2500 });
  assert.deepEqual([a.opts.rebindCooldownMs, a.opts.reclaimCooldownMs, a.opts.silentAfterMs, a.opts.controllerUnavailableAfterMs], [0, 0, 2500, 2500]);
  const b = new ControllerManager({ reclaimCooldownMs: 0, silentAfterMs: 2500 });
  assert.deepEqual([b.opts.rebindCooldownMs, b.opts.reclaimCooldownMs, b.opts.silentAfterMs, b.opts.controllerUnavailableAfterMs], [0, 0, 2500, 2500]);
});

test('writing mgr.opts.rebindCooldownMs at runtime changes what the manager does', async () => {
  await withRig({}, (rig) => {
    const m = rig.mgr;
    const x = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    m.opts.rebindCooldownMs = 5000;                         // the new name, after construction
    m.unbindPlayerControllerSlot(m.playerControllerSlots[0], { reason: 'left', now: rig.now });
    rig.tick(1600);                                         // past the 1500 default
    pressA(rig, x);
    assert.equal(m.playerControllerSlots.length, 0, 'still inside the 5000 written by the new name');
    m.opts.reclaimCooldownMs = 0;                           // the older name, same value
    assert.equal(m.opts.rebindCooldownMs, 0);
    pressA(rig, x);
    assert.equal(m.playerControllerSlots.length, 1);
  });
});

test('controllerForGamepad takes a Gamepad or its index (unitForPad an index, as before)', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    pressA(rig, x);
    const gp = rig.pads.snapshot()[x];
    assert.equal(typeof gp.index, 'number');
    const byIndex = mgr.controllerForGamepad(gp.index);
    assert.ok(byIndex);
    assert.equal(mgr.controllerForGamepad(gp), byIndex, 'a Gamepad object');
    assert.equal(mgr.unitForPad(gp.index), byIndex);
    assert.equal(mgr.controllerForGamepad(null), null);
    assert.equal(mgr.controllerForGamepad(undefined), null);
    assert.equal(mgr.controllerForGamepad(99), null);
    assert.equal(mgr.controllerForGamepad({ index: 99 }), null);
  });
});

test('connectHidForSlot is async as it was: a bad argument or no WebHID rejects, never throws', async () => {
  const mgr = new ControllerManager();
  let p;
  assert.doesNotThrow(() => { p = mgr.connectHidForSlot('P1', null); }, 'no synchronous throw');
  assert.ok(p instanceof Promise);
  await assert.rejects(p, TypeError);
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  try {
    let q;
    assert.doesNotThrow(() => { q = mgr.connectHidForSlot(null); });
    await assert.rejects(q, /WebHID not available/);
    await assert.rejects(mgr.connectHidDevice(), /WebHID not available/);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved); else delete globalThis.navigator;
  }
});

test('a throw inside ingestFrame does not leave the frame lists set', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const boom = new Error('boom');
    const pads = new Proxy(rig.pads.snapshot(), { get(t, k, r) { if (k === String(x)) throw boom; return Reflect.get(t, k, r); } });
    assert.throws(() => mgr.ingestFrame(pads, rig.now), (e) => e === boom);
    assert.equal(mgr._frameSlots, null, 'cleared by the finally');
    // A bind from code after the failed frame is not recorded in it; the next frame is clean.
    const player = mgr.addPlayer();
    const slot = mgr.bindPlayerControllerSlotToGamepad(player, rig.pads.snapshot()[x], rig.pads.snapshot());
    assert.ok(slot);
    const r = rig.frame();
    assert.deepEqual(r.bound, []);
    assert.deepEqual(r.unbound, []);
  });
});

test('isWaitingForControllerIdle(player | number): true from the unbind until the next frame sees it idle', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    const pad = () => rig.pads.snapshot()[x];
    assert.equal(mgr.isWaitingForControllerIdle(1), false, 'nothing was ever bound');
    let player = mgr.addPlayer({ id: 'P1', number: 1 });
    // The manager removes a player whose last slot is unbound; the game makes it again, same number.
    const again1 = () => { if (!mgr.players.includes(player)) player = mgr.addPlayer({ id: 'P1', number: 1 }); };
    rig.pads.hold(x, 'A', true);
    const slot = mgr.bindPlayerControllerSlotToGamepad(player, pad(), rig.pads.snapshot());
    assert.equal(slot.id, 'P1');
    rig.frame();
    assert.equal(mgr.isWaitingForControllerIdle(player), false, 'it has a slot');
    // Unbound while A is still held: the press that left must not take the place back.
    mgr.unbindPlayerControllerSlot(slot, { reason: 'game', now: rig.now });
    assert.equal(mgr.isWaitingForControllerIdle(player), true, 'asked with the player it was, in the list or not');
    again1();
    assert.equal(mgr.isWaitingForControllerIdle(player), true);
    assert.equal(mgr.isWaitingForControllerIdle(1), true, 'by the player number too');
    assert.equal(mgr.isWaitingForControllerIdle(2), false, 'only that player');
    // What it warns of: a bind from code now gets another slot id than the player's own.
    const other = mgr.bindPlayerControllerSlotToGamepad(player, pad(), rig.pads.snapshot());
    assert.ok(other && other.id !== 'P1', 'another id while waiting');
    mgr.unbindPlayerControllerSlot(other, { reason: 'game', now: rig.now });
    again1();
    assert.equal(mgr.isWaitingForControllerIdle(player), true, 'still waiting');
    rig.pads.hold(x, 'A', false);
    rig.frame();
    assert.equal(mgr.isWaitingForControllerIdle(player), false, 'the next frame saw it idle');
    assert.equal(mgr.isWaitingForControllerIdle(1), false);
    const again = mgr.bindPlayerControllerSlotToGamepad(player, pad(), rig.pads.snapshot());
    assert.equal(again.id, 'P1', 'its own id once it is false');
    // Not a player, not a number: false.
    for (const v of [null, undefined, 0, 99, 'P1', {}]) assert.equal(mgr.isWaitingForControllerIdle(v), false);
  });
});
