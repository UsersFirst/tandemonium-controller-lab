// The lab apps keep a slot for an Unavailable controller for one shared time,
// then unbind it (#183 review): Energy Blade, the player navigator and the
// multi overlay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UNAVAILABLE_SLOT_KEPT_MS } from '../src/js/slot-grace.js';
import { BINDING_GRACE_MS } from '../src/js/blade-net.js';

const src = (f) => readFileSync(new URL(`../src/js/${f}`, import.meta.url), 'utf8');

test('one value: 30 s, and Energy Blade's grace is the same', () => {
  assert.equal(UNAVAILABLE_SLOT_KEPT_MS, 30000);
  assert.equal(BINDING_GRACE_MS, UNAVAILABLE_SLOT_KEPT_MS);
});

for (const f of ['lobby-app.js', 'multi-app.js', 'blade-app.js']) {
  test(`${f} keeps a slot for that time, then unbinds it (not 0, not Infinity)`, () => {
    const m = src(f).match(/unbindPlayerControllerSlotAfterUnavailableMs:\s*([A-Za-z_0-9]+)/);
    assert.ok(m, 'sets the manager setting');
    assert.ok(['UNAVAILABLE_SLOT_KEPT_MS', 'BINDING_GRACE_MS'].includes(m[1]), m[1]);
  });
}
