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
  assert.equal(new ControllerManager().unbindPlayerControllerSlotAfterUnavailableMs, null, 'the default is: not set');
});

// The default is the rule the manager had with the removed releaseSilentSeats: true, kept
// as it was (same condition, same point of the frame). It is NOT the per-cause value in
// one case: a slot that does not hold its controller's WebHID source.
test('the default unbinds only a slot that holds the WebHID source of the controller that stopped reporting', async () => {
  const run = async (manager) => {
    let out;
    await withTwoSlots(manager, ({ rig, mgr, pad }) => {
      // `pad` is bound over the Gamepad API and holds no WebHID source. Its controller
      // reads 'stopped-reporting' (set by hand: reconciling would compute it again).
      assert.equal(mgr._places.find((p) => p._pcs === pad)._hidEntry, null);
      pad.controller._unavailableBecause = 'stopped-reporting';
      mgr._applyReporting(rig.now);
      mgr._applyUnbindAfterUnavailable(rig.now);
      out = pad.exists;
    });
    return out;
  };
  assert.equal(await run({}), true, 'default: kept, as before the removal');
  assert.equal(await run({ unbindPlayerControllerSlotAfterUnavailableMs: null }), true);
  assert.equal(await run({ unbindPlayerControllerSlotAfterUnavailableMs: { stoppedReporting: 0, disconnected: Infinity } }), false, 'the per-cause value unbinds it');
});

test('the default: two controllers switched off in one frame are unbound in slot order, each after its availability event', async () => {
  await withRig({ hid: [hidDevice.steamPuck('body-1'), hidDevice.steamPuck('body-2')], manager: { maxPlayerControllerSlots: 4 } }, (rig) => {
    const mgr = rig.mgr;
    rig.tick(50);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    rig.tapHid('body-2', FACE_A.steam, 70).tick(100);
    const [a, b] = mgr.playerControllerSlots;
    assert.ok(a && b && a.id === 'P1' && b.id === 'P2');
    const log = recordMgr(mgr);
    rig.hid.silence('body-1', true);
    rig.hid.silence('body-2', true);
    rig.tick(mgr.controllerUnavailableAfterMs + 100);
    const seq = log.filter(([t]) => t === 'controller-availability-changed' || t === 'player-controller-slot-unbound')
      .map(([t, d]) => (t === 'player-controller-slot-unbound' ? `unbound ${d.slot.id} ${d.reason}` : `unavailable ${d.unavailableBecause}`));
    assert.deepEqual(seq, ['unavailable stopped-reporting', 'unavailable stopped-reporting', 'unbound P1 unavailable', 'unbound P2 unavailable']);
    assert.deepEqual(rig.lastResult.unbound, [], 'the frame after is quiet');
  });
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

// ── Review fixes (PR #191), in the names 0.14 keeps ──

test('mgr.opts has the options under their names, readable and writable at any time; no older name', () => {
  const mgr = new ControllerManager();
  assert.deepEqual([mgr.opts.controllerUnavailableAfterMs, mgr.opts.leaveGestureHoldMs, mgr.opts.rebindCooldownMs, mgr.opts.twinBindHoldMs], [4000, 2000, 1500, 200]);
  for (const older of ['silentAfterMs', 'releaseHoldMs', 'reclaimCooldownMs', 'twinClaimHoldMs', 'releaseSilentSeats']) assert.equal(older in mgr.opts, false, older);
  mgr.opts.controllerUnavailableAfterMs = 2500;
  assert.equal(mgr.controllerUnavailableAfterMs, 2500);
});

test('writing mgr.opts.rebindCooldownMs at runtime changes what the manager does', async () => {
  await withRig({}, (rig) => {
    const m = rig.mgr;
    const x = rig.pads.plug('dualsense');
    rig.tick(50);
    pressA(rig, x);
    m.opts.rebindCooldownMs = 5000;
    m.unbindPlayerControllerSlot(m.playerControllerSlots[0], { reason: 'left', now: rig.now });
    rig.tick(1600);                                         // past the 1500 default
    pressA(rig, x);
    assert.equal(m.playerControllerSlots.length, 0, 'still inside the 5000 written after construction');
    m.opts.rebindCooldownMs = 0;
    pressA(rig, x);
    assert.equal(m.playerControllerSlots.length, 1);
  });
});

test('a removed option name warns once per manager and is ignored; the names in use warn nothing', () => {
  const warned = [];
  const saved = console.warn;
  console.warn = (...a) => warned.push(a.join(' '));
  try {
    const mgr = new ControllerManager({ reclaimCooldownMs: 0, slotIds: ['P1'], silentAfterMs: 1, releaseSilentSeats: false });
    assert.equal(warned.length, 1, 'one warning for the manager');
    for (const [older, use] of [['reclaimCooldownMs', 'rebindCooldownMs'], ['slotIds', 'maxPlayerControllerSlots'], ['silentAfterMs', 'controllerUnavailableAfterMs'], ['releaseSilentSeats', 'unbindPlayerControllerSlotAfterUnavailableMs']]) {
      assert.ok(warned[0].includes(`${older} (use ${use})`), older);
    }
    assert.deepEqual([mgr.opts.rebindCooldownMs, mgr.opts.controllerUnavailableAfterMs], [1500, 4000], 'ignored: the defaults stand');
    warned.length = 0;
    new ControllerManager({ rebindCooldownMs: 0, leaveGestureHoldMs: 1, twinBindHoldMs: 1, controllerUnavailableAfterMs: 1, maxPlayerControllerSlots: 4, unbindPlayerControllerSlotAfterUnavailableMs: 0 });
    new ControllerManager();
    assert.deepEqual(warned, []);
    // controllerRoster's removed option, once per manager.
    mgr.controllerRoster([], { seatOf: () => null });
    mgr.controllerRoster([], { seatOf: () => null });
    mgr.controllerRoster([], { positionOf: () => null });
    assert.equal(warned.length, 1);
    assert.ok(warned[0].includes('seatOf') && warned[0].includes('positionOf'));
  } finally { console.warn = saved; }
});

test('controllerForGamepad takes a Gamepad or its index', async () => {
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
    assert.equal(mgr.controllerForGamepad(null), null);
    assert.equal(mgr.controllerForGamepad(undefined), null);
    assert.equal(mgr.controllerForGamepad(99), null);
    assert.equal(mgr.controllerForGamepad({ index: 99 }), null);
  });
});

test('connectHidDevice is async: no WebHID rejects, never throws', async () => {
  const mgr = new ControllerManager();
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
  try {
    let q;
    assert.doesNotThrow(() => { q = mgr.connectHidDevice(); });
    await assert.rejects(q, /WebHID not available/);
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
