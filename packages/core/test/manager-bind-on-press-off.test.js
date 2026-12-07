// ============================================================
// ControllerManager — bindPlayerControllerSlotOnPress off
// ============================================================
//
// A seat-select screen wants to be the ONLY thing deciding who owns what.
// Tandemonium's versus step has set `manager.bindPlayerControllerSlotOnPress = false` since
// it was written, but the manager never read it: ingestFrame kept
// activity-claiming pads into empty slots and binding pooled HID entries to
// claimed slots by vid:pid. With two identical pads (two DualSenses, or two
// Steam Controllers on one Puck) that bind pulled the second pad's stream into
// Player 1's slot — and the second pad drove the host's menus.
//
// These tests lock the contract: while suspended, no automatic claim and no
// automatic bind; explicit claims still work; a slot keeps what it has.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ControllerManager, makeSyntheticGamepad } from '../src/manager.js';
import { slotIn, bindGamepadIn, bindHidIn } from './helpers.js';

const DS_ID = 'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)';
function makePad(index, id = DS_ID, { buttons = {} } = {}) {
  const btns = [];
  for (let i = 0; i < 17; i++) btns.push({ pressed: false, touched: false, value: 0 });
  for (const [i, v] of Object.entries(buttons)) { btns[i].pressed = !!v; btns[i].value = v ? 1 : 0; }
  return { index, id, mapping: 'standard', connected: true, timestamp: 0, buttons: btns, axes: [0, 0, 0, 0] };
}
const dev = (name = 'DualSense Wireless Controller') => ({ vendorId: 0x054c, productId: 0x0ce6, productName: name });
function fakeEntry(device, { fresh = true } = {}) {
  return {
    device, driver: null, fusion: { startCalibration() {}, ingest() {} },
    synthetic: makeSyntheticGamepad(device), hasButtons: true, hidActiveSince: 1000, _everPressed: true,
    pooledAt: 0, lastRawReportAt: 1000, slot: null, _recentBtns: [],
    hasFreshButtonPress() { return fresh; }, hasFreshInput() { return fresh; }, destroy() {},
  };
}

// Two frames: the first records axis baselines, the second sees the press as fresh.
function press(m, pads, t = 1000) { m.ingestFrame(pads, t); m.ingestFrame(pads, t + 16); }

test('bindPlayerControllerSlotOnPress off: a press on an available Gamepad pad does NOT bind a slot; with it off, it does', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  m.bindPlayerControllerSlotOnPress = false;
  press(m, [makePad(0, DS_ID, { buttons: { 0: true } })]);
  assert.equal(slotIn(m, 'P1'), null, 'no activity claim while suspended');
  m.bindPlayerControllerSlotOnPress = true;
  press(m, [makePad(0, DS_ID, { buttons: { 0: true } })], 2000);
  assert.ok(slotIn(m, 'P1'), 'activity claim resumes');
});

test('bindPlayerControllerSlotOnPress off: a pooled HID entry with fresh input neither binds an unbound slot nor attaches to a bound same-vid:pid slot', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  // P1: a DualSense over the Gamepad API, explicitly seated (host).
  assert.ok(bindGamepadIn(m, 'P1', makePad(0)));
  assert.equal(slotIn(m, 'P1').hidDevice, null);
  // A SECOND DualSense arrives through WebHID (same vid:pid) and is pressed.
  const d2 = dev();
  m._hidEntriesWithoutSlot.set(d2, fakeEntry(d2));
  m.bindPlayerControllerSlotOnPress = false;
  press(m, [makePad(0)]);
  assert.equal(slotIn(m, 'P1').hidDevice, null, 'the second pad was NOT bound into the host slot');
  assert.equal(slotIn(m, 'P2'), null, 'and was NOT auto-claimed into the empty seat');
  assert.equal(m._hidEntriesWithoutSlot.has(d2), true, 'it stays pooled — a candidate for the seat screen');
});

test('bindPlayerControllerSlotOnPress off: explicit binds still work (the navigator screen is the one binding slots)', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 3 });
  m.bindPlayerControllerSlotOnPress = false;
  assert.ok(bindGamepadIn(m, 'P1', makePad(0)), 'explicit pad claim');
  const d2 = dev();
  m._hidEntriesWithoutSlot.set(d2, fakeEntry(d2));
  const slot = bindHidIn(m, 'P2', d2);
  assert.ok(slot, 'explicit HID claim');
  assert.ok(slotIn(m, 'P2'));
  assert.equal(slotIn(m, 'P2').hidDevice, d2, 'bound to the seat that claimed it');
  press(m, [makePad(0)], 3000);
  assert.equal(slotIn(m, 'P1').gamepadIndex, 0, 'P1 keeps its pad across frames');
  assert.equal(slotIn(m, 'P3'), null);
});

test('bindPlayerControllerSlotOnPress on (default): the vid:pid attach still happens — the behaviour the flag exists to stop', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  assert.ok(bindGamepadIn(m, 'P1', makePad(0)));
  const d2 = dev();
  m._hidEntriesWithoutSlot.set(d2, fakeEntry(d2));
  press(m, [makePad(0)]);
  assert.equal(m.bindPlayerControllerSlotOnPress, true);
  assert.ok(slotIn(m, 'P1').hidDevice, 'without the flag the same-vid:pid entry binds to P1 (documented, pre-existing)');
});
