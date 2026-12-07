// ============================================================
// ControllerManager — bindPlayerControllerSlotToGamepad (versus/co-op seat assignment)
// ============================================================
//
// The game's versus lobby assigns a chosen controller to a chosen seat when the
// user presses to join it — bindPlayerControllerSlotToGamepad(slotId, gp). Distinct from
// bindPlayerControllerSlotToFirstAvailableGamepad (which PICKS a pad); here the caller supplies both.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ControllerManager } from '../src/manager.js';
import { slotIn, bindGamepadIn } from './helpers.js';

const ID = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)';
function makePad(index, id = ID) {
  const btns = [];
  for (let i = 0; i < 17; i++) btns.push({ pressed: false, touched: false, value: 0 });
  return { index, id, mapping: 'standard', connected: true, timestamp: 0, buttons: btns, axes: [0, 0, 0, 0] };
}

test('bindPlayerControllerSlotToGamepad binds a specific unbound slot to a specific pad', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 3 });
  assert.equal(slotIn(m, 'P2'), null);
  assert.ok(bindGamepadIn(m, 'P2', makePad(1)));
  assert.ok(slotIn(m, 'P2'));
  assert.equal(slotIn(m, 'P2').gamepadIndex, 1);
  assert.equal(slotIn(m, 'P1'), null, 'other seats untouched');
});

test('bindPlayerControllerSlotToGamepad rejects bound slot / missing pad / pad already slotted', () => {
  const m = new ControllerManager({ maxPlayerControllerSlots: 2 });
  assert.ok(bindGamepadIn(m, 'P1', makePad(0)));
  assert.equal(bindGamepadIn(m, 'P1', makePad(2)), null, 'occupied slot rejected');
  assert.equal(bindGamepadIn(m, 'P2', null), null, 'missing pad rejected');
  assert.equal(bindGamepadIn(m, 'P2', makePad(0)), null, 'pad already owning P1 rejected');
  assert.equal(slotIn(m, 'P2'), null);
  assert.equal(bindGamepadIn(m, 'nope', makePad(3)), null, 'unknown slot rejected');
});
