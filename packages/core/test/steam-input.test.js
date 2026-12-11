// ============================================================
// Steam Input check (0.17) — is Steam holding a controller we could read?
// ============================================================
//
// The playtest report this pins: a DualSense on the Steam build showed up as
// "Xbox Wireless (BT)" with gyro steering "not available". Steam Input was
// holding it, so it reached the page only as Steam's virtual XInput pad.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig, hidDevice } from './harness/rig.js';
import {
  steamInputCheck, steamInputCheckText, steamInputTypeName, steamHeldIdentity,
  steamTypeLosesGyroWhenHeld, parseSteamLaunch, steamControllerSettingsUrl,
} from '../src/steam-input.js';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}

test('Steam type names and which types lose their gyro when Steam holds them', () => {
  assert.equal(steamInputTypeName('13'), 'PlayStation 5');
  assert.equal(steamInputTypeName(14), 'Steam Controller');
  assert.equal(steamInputTypeName('k_ESteamInputType_PS4Controller'), 'k_ESteamInputType_PS4Controller');
  assert.equal(steamInputTypeName(99), 'Type 99');
  for (const t of ['5', '13', '10']) assert.equal(steamTypeLosesGyroWhenHeld(t), true, t);
  for (const t of ['0', '1', '14', '2', '3', '4', '']) assert.equal(steamTypeLosesGyroWhenHeld(t), false, t);
  assert.equal(steamHeldIdentity('13').name, 'DualSense (Steam Input)');
  assert.equal(steamHeldIdentity('13').glyphFamily, 'playstation');
  assert.equal(steamHeldIdentity('3'), null);
  assert.equal(steamHeldIdentity('14'), null);
});

test('parseSteamLaunch reads the app id and which types Steam Input is on for', () => {
  assert.deepEqual(parseSteamLaunch({}), { underSteam: false, appId: null, configurator: null, steamInputFor: null });
  const l = parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '1' });
  assert.equal(l.underSteam, true);
  assert.equal(l.appId, '4510250');
  assert.deepEqual(l.steamInputFor, { playstation: true, xbox: false, generic: false, switch: false });
  assert.deepEqual(parseSteamLaunch({ SteamAppId: '1', EnableConfiguratorSupport: '0' }).steamInputFor,
    { playstation: false, xbox: false, generic: false, switch: false });
  assert.equal(steamControllerSettingsUrl('4510250'), 'steam://controllerconfig/4510250');
  assert.equal(steamControllerSettingsUrl('x; rm'), null);
  assert.equal(steamControllerSettingsUrl(null), null);
});

test('not under Steam: nothing to say', () => {
  const r = steamInputCheck({ steamMap: null });
  assert.equal(r.verdict, 'not-steam');
  assert.equal(r.underSteam, false);
  assert.deepEqual(r.steps, []);
});

test('Steam lists a PS5 controller WebHID does not read: held, known before any press', () => {
  const r = steamInputCheck({
    steamMap: [{ index: 0, handle: '100', type: '13' }],
    launch: parseSteamLaunch({ SteamAppId: '4510250', EnableConfiguratorSupport: '1' }), appName: 'Tandemonium',
  });
  assert.equal(r.verdict, 'steam-holds-gyro');
  assert.deepEqual(r.held, [{ family: 'dualsense', typeName: 'PlayStation 5', count: 1 }]);
  assert.match(r.summary, /holding a PlayStation 5 controller/);
  assert.equal(r.steps.length, 3);
  assert.match(r.steps[1], /Use Steam Input Translation/);
  assert.equal(r.settingsUrl, 'steam://controllerconfig/4510250');
  assert.match(steamInputCheckText(r), /Steam slots: 0=PlayStation 5\[13\]/);
});

test('the playtest case on the rig: the held DualSense is named for what it is, and has no gyro', async () => {
  await withRig({ steam: [{ index: 0, handle: '100', type: '13' }] }, (rig) => {
    const i = rig.pads.plug('xbox');
    rig.tapPad(i, 'A').tick(400);
    const c = rig.mgr.controllerForGamepad(i);
    assert.equal(c.heldBySteam, true);
    assert.equal(c.identity.name, 'DualSense (Steam Input)');
    assert.equal(c.identity.shortName, 'DualSense');
    assert.equal(c.identity.glyphFamily, 'playstation');
    assert.equal(c.identity.entry, null, 'no entry of ours: no gyro capability');
    assert.equal(rig.slot('P1').state, 'bound');
    assert.equal(rig.mgr.playerControllerSlotIdentity(rig.pcs('P1')).name, 'DualSense (Steam Input)', 'the slot is named the same');
    assert.equal(rig.roster()[0].name, 'DualSense (Steam Input)', 'and so is its roster row');
    rig.unbind('P1'); rig.tick(50);
    assert.equal(rig.roster()[0].name, 'DualSense (Steam Input)', 'in no slot too');
    const r = rig.mgr.steamInputCheck({ pads: rig.pads.snapshot() });
    assert.equal(r.verdict, 'steam-holds-gyro');
    assert.equal(r.controllers.length, 1);
    assert.equal(r.controllers[0].gyro, 'held-by-steam');
    assert.equal(r.controllers[0].heldBySteam, true);
    assert.deepEqual(r.controllers[0].sources, ['gamepad']);
    assert.equal(r.pads[0].xinput, true);
  });
});

test('a DualSense read over WebHID under Steam (its XInput pad is only a twin) is not held', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], steam: [{ index: 0, handle: '100', type: '13' }] }, (rig) => {
    rig.pads.plug('xbox');
    rig.tick(100);
    const r = rig.mgr.steamInputCheck({ pads: rig.pads.snapshot() });
    assert.equal(r.verdict, 'ok');
    assert.deepEqual(r.held, []);
    assert.equal(r.controllers.length, 1);
    assert.equal(r.controllers[0].gyro, 'webhid');
    assert.equal(r.controllers[0].heldBySteam, false);
  });
});

test('two PS5 controllers under Steam, one read over WebHID: one is held', async () => {
  await withRig({ hid: [hidDevice.dualsenseUsb('ds')], steam: [{ index: 0, handle: '100', type: '13' }, { index: 1, handle: '101', type: '13' }] }, (rig) => {
    rig.tick(50);
    const r = rig.mgr.steamInputCheck();
    assert.equal(r.verdict, 'steam-holds-gyro');
    assert.deepEqual(r.held, [{ family: 'dualsense', typeName: 'PlayStation 5', count: 1 }]);
  });
});

test('an Xbox pad and a Steam Controller under Steam are not held; their names are unchanged', async () => {
  await withRig({ steam: [{ index: 0, handle: '100', type: '3' }, { index: 1, handle: '101', type: '14' }] }, (rig) => {
    const a = rig.pads.plug('xbox'); const b = rig.pads.plug('xbox');
    rig.tapPad(a, 'A').tick(300); rig.tapPad(b, 'A').tick(300);
    const r = rig.mgr.steamInputCheck({ pads: rig.pads.snapshot() });
    assert.equal(r.verdict, 'ok');
    assert.equal(rig.mgr.controllerForGamepad(a).heldBySteam, false);
    assert.equal(rig.mgr.controllerForGamepad(a).identity.name, 'Xbox Wireless (BT)');
    assert.equal(r.controllers.find((c) => c.steamType === '14').gyro, 'steam-layout');
    assert.equal(r.controllers.find((c) => c.steamType === '3').gyro, 'none');
  });
});
