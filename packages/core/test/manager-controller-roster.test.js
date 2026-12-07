// ============================================================
// ControllerManager.controllerRoster / slotIdentity
// ============================================================
//
// Every controller the page can see, one row each, with the two facts the
// screens use (available, slotted) and the app's position. Feeds uf-controller-roster
// (strip on seat screens, list in the Controls sheet) in the lab lobby and in
// Tandemonium. See docs/UI-KIT-TV-COMPONENTS.md §2.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ControllerManager } from '../src/manager.js';
import { slotIn } from './helpers.js';

const ID = {
  dualsense: 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',
  switchPro: 'Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)',
  xbox: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)',
};

function makePad(index, id, { buttons = {}, axes = [0, 0, 0, 0] } = {}) {
  const btns = [];
  for (let i = 0; i < 17; i++) btns.push({ pressed: false, touched: false, value: 0 });
  for (const [i, v] of Object.entries(buttons)) { btns[i].pressed = !!v; btns[i].value = v ? 1 : 0; }
  return { index, id, mapping: 'standard', connected: true, timestamp: 0, buttons: btns, axes };
}

function bindP1(m, pads) {
  m.ingestFrame(pads.map((p, i) => (i === 0 ? makePad(p.index, p.id, { buttons: { 0: true } }) : p)), 1000);
  assert.ok(slotIn(m, 'P1'), 'precondition: P1 claimed');
}

test('a bound slot is slotted; pads in no slot are not', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const pads = [makePad(0, ID.dualsense), makePad(1, ID.switchPro)];
  bindP1(m, pads);
  const rows = m.controllerRoster(pads);
  assert.equal(rows.length, 2);
  const [p1, sp] = rows;
  assert.deepEqual([p1.kind, p1.slotId, p1.slotted, p1.shortName, p1.glyphFamily, p1.connection], ['slot', 'P1', true, 'DualSense', 'playstation', 'gamepad']);
  assert.deepEqual([sp.kind, sp.slotted, sp.shortName, sp.glyphFamily, sp.gamepadIndex], ['pad', false, 'Switch Pro', 'nintendo', 1]);
  assert.equal(p1.key, 's:P1');
  assert.equal(sp.key, 'g:1');
});

test('positionOf gives a slotted row its player, position and ready', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const pads = [makePad(0, ID.dualsense)];
  bindP1(m, pads);

  let rows = m.controllerRoster(pads, { positionOf: () => ({ player: 1 }) });
  assert.deepEqual([rows[0].slotted, rows[0].player, rows[0].position, rows[0].ready], [true, 1, null, false], 'a player number without a position');

  rows = m.controllerRoster(pads, { positionOf: () => ({ player: 1, position: { team: 'red', role: 'player', label: 'P1', tone: 'team-b' } }) });
  assert.equal(rows[0].ready, false);
  assert.deepEqual(rows[0].position, { team: 'red', role: 'player', label: 'P1', tone: 'team-b' }, "the app's position words pass through untouched");

  rows = m.controllerRoster(pads, { positionOf: () => ({ player: 1, position: { team: 'a' }, ready: true }) });
  assert.equal(rows[0].ready, true);
  assert.deepEqual(rows[0].position, { team: 'a', role: null });
  for (const older of ['state', 'seat', 'connected', 'unitKey']) assert.equal(older in rows[0], false, `no ${older} on a row`);
});
test('more controllers than slots: every one is listed (the review asked for 8)', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const pads = [makePad(0, ID.dualsense), makePad(1, ID.switchPro), makePad(2, ID.xbox), makePad(3, ID.dualsense)];
  bindP1(m, pads);
  const rows = m.controllerRoster(pads, { keyboard: true });
  assert.equal(rows.length, 5, '1 slotted + 3 pads in no slot + keyboard');
  assert.deepEqual(rows.map((r) => r.slotted), [true, false, false, false, false]);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, 'keys are unique, even for two DualSenses');
});

test('a stuck-stick ghost pad and a pad the host filters out are skipped', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1, padFilter: (gp) => gp.index !== 2 });
  const pads = [makePad(0, ID.dualsense), makePad(1, ID.switchPro, { axes: [0.9, 0, 0, 0] }), makePad(2, ID.xbox)];
  const rows = m.controllerRoster(pads);
  assert.deepEqual(rows.map((r) => r.gamepadIndex), [0], 'ghost (index 1) and filtered (index 2) are not rows');
});

test('WebHID entries in no slot have rows; idle Puck siblings hidden; a matching pad is not repeated', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1 });
  class FanoutDriver {} FanoutDriver.needsSiblingFanout = true;
  const puck = { vendorId: 0x28de, productId: 0x1304, productName: 'Steam Controller Puck' };
  const ds = { vendorId: 0x054c, productId: 0x0ce6, productName: 'DualSense Wireless Controller' };
  m._hidEntriesWithoutSlot.set(puck, { device: puck, driver: Object.assign(new FanoutDriver(), { connectionType: 'usb' }), hidActiveSince: 1, synthetic: null });
  m._hidEntriesWithoutSlot.set({ id: 'idle' }, { device: puck, driver: new FanoutDriver(), hidActiveSince: 0, synthetic: null });
  m._hidEntriesWithoutSlot.set(ds, { device: ds, driver: { connectionType: 'bluetooth' }, hidActiveSince: 0, synthetic: null });

  const rows = m.controllerRoster([makePad(0, ID.dualsense)]);
  assert.equal(rows.length, 2, 'streaming Puck body + DualSense; idle sibling hidden; the DualSense pad is the pooled row');
  const [p, d] = rows;
  assert.deepEqual([p.kind, p.slotted, p.shortName, p.connection, p.glyphFamily], ['pool', false, 'Steam Controller', 'puck', 'steam']);
  assert.equal(p.name, 'Steam Controller 2026 (via Puck)');
  assert.deepEqual([d.shortName, d.connection, d.hwName], ['DualSense', 'bluetooth', 'DualSense Wireless Controller']);
});

test('keyboard row: in no slot by default, slotted through its own player info', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1 });
  let [k] = m.controllerRoster([], { keyboard: true });
  assert.deepEqual([k.kind, k.key, k.slotted, k.glyphFamily, k.connection], ['keyboard', 'k', false, 'keyboard', 'keyboard']);
  [k] = m.controllerRoster([], { keyboard: { player: 2, position: { team: 'blue', role: 'navigator' } } });
  assert.deepEqual([k.slotted, k.player, k.position.role], [true, 2, 'navigator']);
  assert.equal(m.controllerRoster([]).length, 0, 'no keyboard row unless asked');
});

test('playerControllerSlotIdentity prefers the bound driver entry over the Gamepad label', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1 });
  const pads = [makePad(0, 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')];
  bindP1(m, pads);
  assert.equal(m.playerControllerSlotIdentity('P1').shortName, 'DualShock 4', 'label alone: the Sony entry');
  // Give the slot a HID entry whose driver identified a GameSir clone by its IMU layout.
  const superNova = { name: 'GameSir Super Nova (DS4 mode)', shortName: 'Super Nova', protocol: 'dualsense' };
  const dev = { vendorId: 0x054c, productId: 0x09cc };
  m._attachEntryToPlayerControllerSlot(m._internalSlot('P1'), { device: dev, driver: { entry: superNova, connectionType: 'usb' }, slot: null });
  const id = m.playerControllerSlotIdentity(slotIn(m, 'P1'));
  assert.deepEqual([id.shortName, id.glyphFamily], ['Super Nova', 'playstation']);
  assert.equal(m.controllerRoster(pads)[0].connection, 'usb');
  assert.equal(m.playerControllerSlotIdentity('nope').shortName, 'Controller');
});
test('active reflects input this frame', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1 });
  const rows = m.controllerRoster([makePad(0, ID.switchPro, { buttons: { 1: true } }), makePad(1, ID.xbox)]);
  // index 0 has a button down but it's unclaimed: still a connected, active row
  assert.deepEqual(rows.map((r) => r.active), [true, false]);
});

// ── available and slotted ──

test('rows: a slot that exists is slotted; WebHID entries and pads in no slot are not; all are available', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  const pads = [makePad(0, ID.dualsense), makePad(1, ID.switchPro)];
  bindP1(m, pads);
  class FanoutDriver {} FanoutDriver.needsSiblingFanout = true;
  const puck = { vendorId: 0x28de, productId: 0x1304, productName: 'Steam Controller Puck' };
  m._hidEntriesWithoutSlot.set(puck, { device: puck, driver: Object.assign(new FanoutDriver(), { connectionType: 'usb' }), hidActiveSince: 1, synthetic: null });

  const rows = m.controllerRoster(pads);
  assert.deepEqual(rows.map((r) => [r.kind, r.available, r.slotted]), [['slot', true, true], ['pool', true, false], ['pad', true, false]]);

  // A position the app gives the player changes `position` and `ready`, not `slotted`.
  const placed = m.controllerRoster(pads, { positionOf: () => ({ player: 1, position: { team: 'red' }, ready: true }) });
  assert.deepEqual([placed[0].ready, placed[0].slotted], [true, true]);
});
test('rows: the keyboard row is available, and slotted once the app gives it a player or a position', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 1 });
  let [k] = m.controllerRoster([], { keyboard: true });
  assert.deepEqual([k.available, k.slotted], [true, false]);
  [k] = m.controllerRoster([], { keyboard: { player: 2 } });
  assert.deepEqual([k.position, k.available, k.slotted], [null, true, true]);
  [k] = m.controllerRoster([], { keyboard: { position: { role: 'navigator' } } });
  assert.deepEqual([k.position.role, k.available, k.slotted], ['navigator', true, true]);
});
test('rows agree with the controllers; a slotted controller that stopped reporting stays, available false', async () => {
  const { makeRig, hidDevice, FACE_A } = await import('./harness/rig.js');
  const rig = await makeRig({ hid: [hidDevice.steamPuck('body-1'), hidDevice.steamPuck('body-2')], manager: { unbindPlayerControllerSlotAfterUnavailableMs: Infinity } });
  try {
    const x = rig.pads.plug('xbox');
    rig.tapHid('body-1', FACE_A.steam, 60).tick(200);
    let rows = rig.roster();
    assert.deepEqual(rows.map((r) => r.slotted).sort(), [false, false, true]);
    for (const r of rows) {
      const controller = rig.mgr.controllers().find((c) => c.key === r.controllerKey);
      assert.ok(controller, `row ${r.key} names a controller`);
      assert.equal(controller.available, r.available, `row ${r.key} available`);
      assert.equal(!!rig.mgr.playerControllerSlotOf(controller), r.slotted, `row ${r.key} slotted`);
    }
    assert.equal(rows.find((r) => r.gamepadIndex === x).slotted, false);

    rig.hid.silence('body-1', true);
    rig.tick(rig.mgr.opts.controllerUnavailableAfterMs + 500);
    rows = rig.roster();
    const p1 = rows.find((r) => r.slotId === 'P1');
    assert.deepEqual([p1.slotted, p1.available], [true, false], 'the slot is kept; its controller is Unavailable');
  } finally { rig.dispose(); }
});

test('rows: a slotted controller that is disconnected has a row only with includeUnavailable', async () => {
  const { makeRig } = await import('./harness/rig.js');
  const rig = await makeRig({});
  try {
    const x = rig.pads.plug('xbox');
    rig.tick(50);
    rig.tapPad(x, 'A', 60).tick(rig.mgr.opts.twinBindHoldMs + 50);
    rig.pads.unplug(x);
    rig.tick(100);
    assert.deepEqual(rig.roster(), [], 'no row unless asked');
    const rows = rig.mgr.controllerRoster(rig.pads.snapshot(), { includeUnavailable: true });
    assert.deepEqual(rows.map((r) => [r.kind, r.slotId, r.slotted, r.available]), [['slot', 'P1', true, false]]);
  } finally { rig.dispose(); }
});
