// ============================================================
// Host — one player leads the game and drives its menus
// (docs/CONTROLLERS-AND-PLAYERS.md, *Host*; lab #196)
// ============================================================
//
// The rules, from #196:
//   1. Host is a role on a Player, kept by the lab: at most one, and it
//      survives that player's controller changing.
//   2. The first player to join is the host.
//   3. Only the host's controller drives the game menus (isHostController).
//   4. The role never passes on its own. The host's controller Unavailable for
//      hostPromptAfterUnavailableMs → the host prompt; the controller coming
//      back ends it; otherwise the confirm button (A, ✕; owner: only that
//      button) on any controller (one bound to another player too) makes that
//      controller's player the host. DONE ends the "unavailable" prompt.
//   5. The host leaving → the same prompt straight away (the next frame),
//      with no DONE: it stays until a controller takes the role or a player
//      joins.
//   Owner: the prompt shows only while a controller that could take the role
//   is here (a pad, WebHID controller or phone controller; not the host's).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './harness/rig.js';
import { ControllerManager, HOST_PROMPT_AFTER_UNAVAILABLE_MS } from '../src/manager.js';
import { readFileSync } from 'node:fs';

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const pressA = (rig, pad, name = 'A') => rig.tapPad(pad, name, 60).tick(rig.mgr.opts.twinBindHoldMs + 50);
const slotOfPad = (mgr, i) => mgr.playerControllerSlotOf(mgr.controllerForGamepad(i));
const KEPT = { unbindPlayerControllerSlotAfterUnavailableMs: Infinity };
/** One free Gamepad API pad, idle (for tests that drive the manager without the rig). */
const pads = () => [{ index: 0, id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', connected: true, mapping: 'standard', timestamp: 1,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) }];

/** Two players on two pads: P1 (the host) and P2. */
function twoPlayers(rig) {
  const a = rig.pads.plug('switchpro');
  const b = rig.pads.plug('xbox');
  rig.tick(100);
  pressA(rig, a);
  pressA(rig, b);
  const p1 = slotOfPad(rig.mgr, a).player;
  const p2 = slotOfPad(rig.mgr, b).player;
  return { a, b, p1, p2 };
}

test('the constant is 10 s, exported, and the setting starts from it', () => {
  assert.equal(HOST_PROMPT_AFTER_UNAVAILABLE_MS, 10000);
  assert.match(readFileSync(new URL('../src/index.js', import.meta.url), 'utf8'), /HOST_PROMPT_AFTER_UNAVAILABLE_MS,/, 'exported from the package too');
  const mgr = new ControllerManager();
  assert.equal(mgr.hostPromptAfterUnavailableMs, 10000);
  assert.equal(new ControllerManager({ hostPromptAfterUnavailableMs: 30000 }).hostPromptAfterUnavailableMs, 30000);
  assert.equal(mgr.host, null);
  assert.equal(mgr.hostPrompt, null);
  assert.equal(mgr.takeHostOnPress, true);
});

test('rule 2: the first player to join (a press) is the host; the second is not', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const { a, b, p1, p2 } = twoPlayers(rig);
    assert.equal(mgr.host, p1);
    assert.deepEqual(of(log, 'host-changed'), [{ host: p1, previous: null, reason: 'joined' }]);
    // The slot-bound event comes first, so a listener of host-changed sees the host's slot.
    const types = log.map(([t]) => t);
    assert.ok(types.indexOf('player-controller-slot-bound') < types.indexOf('host-changed'));
    // Rule 3: only the host's controller drives the menus.
    assert.equal(mgr.isHostController(mgr.controllerForGamepad(a)), true);
    assert.equal(mgr.isHostController(mgr.controllerForGamepad(b)), false);
    assert.deepEqual(mgr.hostControllers(), [mgr.controllerForGamepad(a)]);
    assert.notEqual(mgr.host, p2);
  });
});

test('rule 2 from code: addPlayer and joinPlayerWithController make the first player the host', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, maxTeams: 1, maxPlayersPerTeam: 4 });
  const log = recordMgr(mgr);
  const first = mgr.addPlayer({ name: 'Discord user' });
  assert.equal(mgr.host, first, 'a player with no slot yet (a Discord Activity) is the host');
  const phone = mgr.addPhoneController();
  const second = mgr.joinPlayerWithController(phone, { how: 'qr' });
  assert.equal(mgr.host, first);
  assert.equal(of(log, 'host-changed').length, 1);
  assert.equal(mgr.isHostController(phone), false);
  assert.equal(mgr.isHostController(null), false);
  // A player with no slot that never had one is not "left": no prompt.
  mgr.ingestFrame([], 1000);
  mgr.ingestFrame([], 30000);
  assert.equal(mgr.hostPrompt, null);
  assert.ok(second);
});

test('setHost: the game names the host (or nobody); a player that is not one of the players is refused', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4 });
  const a = mgr.addPlayer();
  const b = mgr.addPlayer();
  const log = recordMgr(mgr);
  assert.equal(mgr.setHost(b), true);
  assert.equal(mgr.host, b);
  assert.equal(mgr.setHost('P1'), true, 'by id');
  assert.equal(mgr.host, a);
  assert.equal(mgr.setHost({ id: 'nobody' }), false);
  assert.equal(mgr.host, a);
  assert.equal(mgr.setHost(null), true);
  assert.equal(mgr.host, null);
  assert.deepEqual(of(log, 'host-changed').map((e) => [e.host && e.host.id, e.previous && e.previous.id, e.reason]),
    [['P2', 'P1', 'game'], ['P1', 'P2', 'game'], [null, 'P1', 'game']]);
  assert.equal(mgr.setHost(a), true);
  assert.equal(mgr.setHost(a), true, 'the same host again changes nothing');
  assert.equal(of(log, 'host-changed').length, 4);
});

test('rule 1: the role survives the host\'s controller changing (its slot unbound, a phone bound for that player)', async () => {
  await withRig({ manager: { ...KEPT, removePlayerWhenLastPlayerControllerSlotUnbound: false } }, async (rig) => {
    const mgr = rig.mgr;
    const { a, p1, b } = twoPlayers(rig);
    const log = recordMgr(mgr);
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, a), { reason: 'game' });
    assert.equal(mgr.host, p1, 'still the host with no slot');
    const phone = mgr.addPhoneController();
    assert.ok(mgr.bindPlayerControllerSlot(p1, phone));
    rig.tick(100);
    assert.equal(mgr.host, p1);
    assert.equal(mgr.isHostController(phone), true);
    assert.equal(mgr.isHostController(mgr.controllerForGamepad(a)), false, 'the old pad drives nothing now');
    assert.equal(of(log, 'host-changed').length, 0);
    assert.equal(of(log, 'host-prompt-changed').length, 0, 'bound again in the same frame: no prompt');
    // Moving between teams keeps the role (positions are separate from Host, rule 6).
    mgr.configureTeams({ maxTeams: 2 });
    assert.ok(mgr.movePlayerToTeam(p1, mgr.teams[1]));
    assert.equal(mgr.host, p1);
    assert.ok(b != null);
  });
});

test('rule 4: the host\'s pad disconnects: no prompt at 9.9 s, the prompt at 10 s; it comes back: the prompt ends, the host is the same', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, p1 } = twoPlayers(rig);
    const log = recordMgr(mgr);
    rig.pads.unplug(a);
    rig.tick(20);
    const since = mgr.hostControllerUnavailableSince;
    assert.ok(since != null, 'counted from the moment it became Unavailable');
    assert.equal(slotOfPad(mgr, a), null);
    rig.tick(9900 - 20);
    assert.equal(mgr.hostPrompt, null, 'no prompt before 10 s');
    rig.tick(200);
    assert.deepEqual(mgr.hostPrompt && [mgr.hostPrompt.reason, mgr.hostPrompt.host], ['unavailable', p1]);
    assert.ok(mgr.hostPrompt.since - since >= 10000 && mgr.hostPrompt.since - since < 10100);
    assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: true, reason: 'unavailable', host: p1 }]);
    rig.pads.replug(a);
    rig.tick(100);
    assert.equal(mgr.hostPrompt, null);
    assert.equal(mgr.host, p1);
    assert.equal(mgr.hostControllerUnavailableSince, null);
    assert.deepEqual(of(log, 'host-prompt-changed').at(-1), { shown: false, reason: 'returned', host: p1 });
    assert.equal(of(log, 'host-changed').length, 0, 'the role never moved');
  });
});

test('rule 4: the controller lying still is never prompted (only Unavailable counts)', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    twoPlayers(rig);
    rig.tick(25000);
    assert.equal(mgr.hostControllerUnavailableSince, null);
    assert.equal(mgr.hostPrompt, null);
  });
});

test('rule 4: during the prompt, a press on another player\'s controller makes that player the host', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p2 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.pads.hold(b, 'B', true);   // held before the prompt: not a press
    rig.tick(10100);
    assert.ok(mgr.hostPrompt);
    const log = recordMgr(mgr);
    rig.tick(200);
    assert.ok(mgr.hostPrompt, 'a button already held when the prompt showed is no press');
    rig.pads.hold(b, 'B', false);
    rig.tick(50);
    assert.ok(mgr.hostPrompt, 'letting go is no press');
    pressA(rig, b);
    assert.equal(mgr.host, p2);
    assert.equal(mgr.hostPrompt, null);
    assert.deepEqual(of(log, 'host-changed').map((e) => [e.host, e.reason, e.controller]), [[p2, 'prompt', mgr.controllerForGamepad(b)]]);
    assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: false, reason: 'taken', host: p2 }]);
    assert.equal(mgr.isHostController(mgr.controllerForGamepad(b)), true);
    // The old host's pad comes back: it is a player's controller again, not the host's.
    rig.pads.replug(a);
    rig.tick(100);
    assert.equal(mgr.host, p2);
  });
});

test('rule 4: during the prompt, a free controller\'s press binds it (free-place rule) and its new player is the host', async () => {
  await withRig({ manager: { ...KEPT, maxTeams: 1, maxPlayersPerTeam: 3 } }, async (rig) => {
    const mgr = rig.mgr;
    const { a } = twoPlayers(rig);
    const c = rig.pads.plug('ds4');
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.ok(mgr.hostPrompt);
    const log = recordMgr(mgr);
    pressA(rig, c);
    const slot = slotOfPad(mgr, c);
    assert.ok(slot, 'bound');
    assert.equal(slot.id, 'P3', 'the first free place');
    assert.equal(mgr.host, slot.player);
    assert.equal(of(log, 'host-changed')[0].reason, 'prompt');
    assert.equal(mgr.hostPrompt, null);
  });
});

test('rule 4: during the prompt, a press refused because every team is full changes nothing (the game may act on controller-refused)', async () => {
  await withRig({ manager: { ...KEPT, maxTeams: 1, maxPlayersPerTeam: 2 } }, async (rig) => {
    const mgr = rig.mgr;
    const { a, p1 } = twoPlayers(rig);
    const c = rig.pads.plug('ds4');
    rig.pads.unplug(a);
    rig.tick(10100);
    const log = recordMgr(mgr);
    pressA(rig, c);
    assert.equal(mgr.host, p1);
    assert.ok(mgr.hostPrompt);
    assert.equal(of(log, 'controller-refused').length, 1);
  });
});

test('rule 4, DONE: the prompt ends, no press takes the role; it comes back only after the controller returns and is lost again', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p1 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    const log = recordMgr(mgr);
    assert.equal(mgr.dismissHostPrompt(), true);
    assert.equal(mgr.hostPrompt, null);
    assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: false, reason: 'dismissed', host: p1 }]);
    pressA(rig, b);
    rig.tick(20000);
    assert.equal(mgr.host, p1, 'no press takes the role after DONE');
    assert.equal(mgr.hostPrompt, null, 'and the prompt does not come back by itself');
    rig.pads.replug(a);
    rig.tick(100);
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable', 'lost again: the prompt again');
  });
});

test('rule 4, DONE in the first 10 s: no prompt pops up later', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a } = twoPlayers(rig);
    assert.equal(mgr.dismissHostPrompt(), false, 'nothing to dismiss while the host\'s controller is here');
    rig.pads.unplug(a);
    rig.tick(3000);
    assert.equal(mgr.dismissHostPrompt(), true);
    rig.tick(15000);
    assert.equal(mgr.hostPrompt, null);
  });
});

test('rule 5: the host leaves (leave gesture) while another player stays: the prompt at once, and a press makes the host', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p1, p2 } = twoPlayers(rig);
    const log = recordMgr(mgr);
    rig.pads.hold(a, 'HOME', true);
    rig.tick(mgr.opts.leaveGestureHoldMs + 100);
    rig.pads.hold(a, 'HOME', false);
    assert.equal(slotOfPad(mgr, a), null, 'left');
    assert.equal(mgr.host, null, 'the host was removed');
    assert.deepEqual(of(log, 'host-changed')[0], { host: null, previous: p1, reason: 'removed' });
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
    assert.ok(of(log, 'host-prompt-changed').some((e) => e.shown && e.reason === 'left'));
    pressA(rig, b);
    assert.equal(mgr.host, p2);
    assert.equal(mgr.hostPrompt, null);
  });
});

test('rule 5: the last player leaves: no prompt (nobody to ask); the next player to join is the host', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('switchpro');
    rig.tick(100);
    pressA(rig, a);
    const p1 = mgr.host;
    assert.ok(p1);
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, a), { reason: 'left' });
    rig.tick(2000);
    assert.equal(mgr.host, null);
    assert.equal(mgr.hostPrompt, null);
    pressA(rig, a);
    assert.ok(mgr.host && mgr.host !== p1, 'the next to join');
  });
});

test('rule 5: a game that moves players about in one go (remove the host, bind another at once) shows no prompt', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b } = twoPlayers(rig);
    const log = recordMgr(mgr);
    const ca = mgr.controllerForGamepad(a);
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, a), { reason: 'game' });
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, b), { reason: 'game' });
    const cb = mgr.controllerForGamepad(b);
    const p = mgr.joinPlayerWithController(cb);
    rig.tick(100);
    assert.equal(mgr.host, p);
    assert.equal(of(log, 'host-prompt-changed').length, 0);
    assert.ok(ca);
  });
});

test('rule 5 with the host kept as a player (no slots): the prompt; binding that player a controller ends it ("returned")', async () => {
  await withRig({ manager: { ...KEPT, removePlayerWhenLastPlayerControllerSlotUnbound: false } }, async (rig) => {
    const mgr = rig.mgr;
    const { a, p1 } = twoPlayers(rig);
    const ca = mgr.controllerForGamepad(a);
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, a), { reason: 'left' });
    rig.tick(50);
    assert.equal(mgr.host, p1);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
    rig.tick(2000);
    assert.ok(mgr.bindPlayerControllerSlot(p1, ca));
    assert.equal(mgr.hostPrompt, null);
    assert.equal(mgr.host, p1);
  });
});

test('the unavailable prompt turns into "left" when the slot-kept time unbinds the host\'s slot', async () => {
  await withRig({ manager: { unbindPlayerControllerSlotAfterUnavailableMs: 30000 } }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p2 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    const log = recordMgr(mgr);
    rig.tick(21000);
    assert.equal(mgr.host, null);
    assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: true, reason: 'left', host: null }]);
    pressA(rig, b);
    assert.equal(mgr.host, p2);
  });
});

test('a phone host: Unavailable 10 s → the prompt; the phone back → it ends; takeHostWithController for a press core does not read', async () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, maxTeams: 1, maxPlayersPerTeam: 3, ...KEPT });
  // A pad is here (free): a controller that could take the role with a press, so the prompt shows.
  const phone = mgr.addPhoneController({ name: 'Phone 1' });
  const p1 = mgr.joinPlayerWithController(phone, { how: 'qr' });
  const phone2 = mgr.addPhoneController({ name: 'Phone 2' });
  const p2 = mgr.joinPlayerWithController(phone2, { how: 'qr' });
  assert.equal(mgr.host, p1);
  assert.equal(mgr.takeHostWithController(phone2), null, 'no prompt: a press takes nothing');
  mgr.setPhoneControllerAvailable(phone, false);
  mgr.ingestFrame(pads(), 1000);
  assert.equal(mgr.hostControllerUnavailableSince, 1000);
  mgr.ingestFrame(pads(), 10999);
  assert.equal(mgr.hostPrompt, null);
  mgr.ingestFrame(pads(), 11000);
  assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable');
  mgr.setPhoneControllerAvailable(phone, true);
  assert.equal(mgr.hostPrompt, null, 'the phone back ends it at once');
  mgr.setPhoneControllerAvailable(phone, false);
  mgr.ingestFrame(pads(), 20000);
  mgr.ingestFrame(pads(), 30000);
  assert.ok(mgr.hostPrompt);
  assert.equal(mgr.takeHostWithController(phone2), p2);
  assert.equal(mgr.host, p2);
  assert.equal(mgr.hostPrompt, null);
  // A free controller: bound first by the free-place rule, then the host.
  mgr.setPhoneControllerAvailable(phone2, false);
  mgr.ingestFrame(pads(), 40000);
  mgr.ingestFrame(pads(), 50001);
  assert.ok(mgr.hostPrompt);
  const phone3 = mgr.addPhoneController({ name: 'Phone 3' });
  const p3 = mgr.takeHostWithController(phone3);
  assert.ok(p3);
  assert.equal(mgr.host, p3);
  assert.equal(mgr.playerControllerSlotOf(phone3).player, p3);
});

test('takeHostOnPress false: presses do not take the role; the game calls takeHostWithController', async () => {
  await withRig({ manager: { ...KEPT, takeHostOnPress: false } }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p1, p2 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    pressA(rig, b);
    assert.equal(mgr.host, p1);
    assert.ok(mgr.hostPrompt);
    assert.equal(mgr.takeHostWithController(mgr.controllerForGamepad(b)), p2);
    assert.equal(mgr.host, p2);
  });
});

test('setHost during the prompt ends it ("game")', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, ...KEPT });
  const phone = mgr.addPhoneController();
  mgr.joinPlayerWithController(phone);
  const other = mgr.addPlayer();
  mgr.setPhoneControllerAvailable(phone, false);
  mgr.ingestFrame(pads(), 0);
  mgr.ingestFrame(pads(), 10000);
  assert.ok(mgr.hostPrompt);
  const log = recordMgr(mgr);
  mgr.setHost(other);
  assert.equal(mgr.hostPrompt, null);
  assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: false, reason: 'game', host: other }]);
});

test('a kept slot for a gone pad, unbound by the game: no wait for idle (another controller can take that place at once)', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p2 } = twoPlayers(rig);
    const s1 = slotOfPad(mgr, a);
    const number = s1.player.number;
    rig.pads.unplug(a);
    rig.tick(100);
    assert.equal(s1.controller.available, false, 'kept for a disconnected pad');
    const c = slotOfPad(mgr, b).controller;
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, b), { reason: 'game', cooldown: false });
    mgr.unbindPlayerControllerSlot(s1, { reason: 'game', cooldown: false });
    assert.equal(mgr.isWaitingForControllerIdle(number), false, 'the gone pad\'s place is free at once');
    assert.equal(mgr.isWaitingForControllerIdle(p2.number), true, 'a pad that is here still waits for idle');
    assert.ok(c);
  });
});

test('owner: no other controller that could take the role → no prompt; one connecting later brings it; its press takes it', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('dualsense');
    rig.tick(100);
    pressA(rig, a);
    const p1 = slotOfPad(mgr, a).player;
    assert.equal(mgr.host, p1);
    const log = recordMgr(mgr);
    rig.pads.unplug(a);
    rig.tick(11000);
    assert.equal(mgr.hostTakerConnected(), false);
    assert.equal(mgr.hostPrompt, null, 'solo: no prompt at 11 s (no other controller)');
    const b = rig.pads.plug('xbox');
    rig.tick(100);
    assert.equal(mgr.hostTakerConnected(), true);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable', 'a second pad connects: the prompt now');
    pressA(rig, b);
    const pb = slotOfPad(mgr, b).player;
    assert.equal(mgr.host, pb, 'its press (a free pad: bound first) takes the role');
    assert.equal(mgr.hostPrompt, null);
    assert.ok(of(log, 'host-prompt-changed').some((e) => e.shown && e.reason === 'unavailable'));
  });
});

test('owner: a phone controller counts (its "Become host" button): it brings the prompt and takeHostWithController takes it', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('dualsense');
    rig.tick(100);
    pressA(rig, a);
    rig.pads.unplug(a);
    rig.tick(11000);
    assert.equal(mgr.hostPrompt, null);
    const phone = mgr.addPhoneController({ name: 'Phone' });
    rig.tick(100);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable', 'a phone controller is here: the prompt');
    const p = mgr.takeHostWithController(phone);
    assert.ok(p);
    assert.equal(mgr.host, p);
    assert.equal(mgr.playerControllerSlotOf(phone).player, p);
    assert.equal(mgr.hostPrompt, null);
  });
});

test('owner: only the confirm button takes the role: pedals (triggers), bumpers, sticks, the d-pad and other buttons never do', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('xbox');
    rig.tick(100);
    pressA(rig, a);
    pressA(rig, b);
    const p1 = slotOfPad(mgr, a).player;
    const p2 = slotOfPad(mgr, b).player;
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.ok(mgr.hostPrompt);
    for (const name of ['RT', 'LT', 'LB', 'RB', 'B', 'X', 'Y', 'UP', 'START']) {
      rig.tapPad(b, name, 80).tick(50);
      assert.equal(mgr.host, p1, name + ' does not take the role');
    }
    rig.pads.stick(b, 0, 1); rig.tick(80); rig.pads.stick(b, 0, 0); rig.tick(50);
    assert.equal(mgr.host, p1, 'a stick does not take it');
    assert.ok(mgr.hostPrompt, 'the prompt stays up');
    rig.tapPad(b, 'A', 80).tick(50);
    assert.equal(mgr.host, p2, 'A takes it');
  });
});

test('owner: the confirm button per controller: ✕ (the bottom face button) on PlayStation, the right face button in Nintendo order (the GameSir Cyclone, swapAB)', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const host = rig.pads.plug('xbox');
    const ds = rig.pads.plug('dualsense');
    const sw = rig.pads.plug('Gamepad (STANDARD GAMEPAD Vendor: 057e Product: 2009)');   // GameSir Cyclone, Switch mode
    rig.tick(100);
    pressA(rig, host);
    pressA(rig, ds);
    pressA(rig, sw);
    pressA(rig, sw, 'B');
    const pDs = slotOfPad(mgr, ds).player;
    const pSw = slotOfPad(mgr, sw).player;
    assert.equal(mgr.controllerForGamepad(ds).confirmButton, 0);
    assert.equal(mgr.controllerForGamepad(sw).confirmButton, 1);
    assert.equal(mgr.controllerForGamepad(sw).backButton, 0);
    rig.pads.unplug(host);
    rig.tick(10100);
    assert.ok(mgr.hostPrompt);
    rig.tapPad(sw, 'A', 80).tick(50);   // index 0: Nintendo B, the back button
    assert.notEqual(mgr.host, pSw, 'the Switch Pro\'s index-0 button is its back button: no');
    rig.tapPad(sw, 'B', 80).tick(50);   // index 1: Nintendo A, its confirm
    assert.equal(mgr.host, pSw, 'its confirm takes it');
    assert.ok(pDs);
    assert.equal(mgr.controllerForGamepad(ds).identity.glyphFamily, 'playstation');
  });
});

test('owner: during the prompt, a free controller’s generic press (pedal, bumper, stick, d-pad, B, Start) does nothing: no join; its A joins and takes the role', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p1 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.ok(mgr.hostPrompt);
    const c = rig.pads.plug('xbox');
    rig.tick(100);
    const log = recordMgr(mgr);
    for (const name of ['RT', 'LT', 'RB', 'LB', 'UP', 'B', 'START', 'X', 'Y']) {
      rig.tapPad(c, name, 80).tick(mgr.opts.twinBindHoldMs + 50);
      rig.tick(1100);
    }
    assert.equal(slotOfPad(mgr, c), null, 'no join, no seat');
    assert.equal(of(log, 'controller-refused').length, 0, 'no refusal either');
    assert.equal(mgr.host, p1, 'nothing takes it');
    assert.ok(mgr.hostPrompt);
    rig.tapPad(c, 'A', 80).tick(mgr.opts.twinBindHoldMs + 50);
    const pc = slotOfPad(mgr, c);
    assert.ok(pc, 'A joins');
    assert.equal(mgr.host, pc.player, 'and that join takes the role');
    assert.equal(mgr.hostPrompt, null);
    assert.ok(b);
  });
});

test('owner: outside a prompt, joining is unchanged (a pedal press joins)', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const a = rig.pads.plug('xbox');
    const b = rig.pads.plug('xbox');
    rig.tick(100);
    pressA(rig, a);
    rig.tapPad(b, 'RT', 80).tick(mgr.opts.twinBindHoldMs + 50);
    assert.ok(slotOfPad(mgr, b), 'a pedal joins as before');
    assert.equal(mgr.host, slotOfPad(mgr, a).player);
  });
});

test('owner: the "left" prompt has no DONE; it stays until a controller takes the role or a player joins', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b } = twoPlayers(rig);
    mgr.unbindPlayerControllerSlot(slotOfPad(mgr, a), { reason: 'left' });
    rig.tick(100);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
    assert.equal(mgr.dismissHostPrompt(), false, 'no DONE on "left"');
    rig.tick(60000);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left', 'still up');
    const c = rig.pads.plug('xbox');
    rig.tick(100);
    rig.tapPad(c, 'RT', 80).tick(mgr.opts.twinBindHoldMs + 50);
    rig.tapPad(c, 'RB', 80).tick(mgr.opts.twinBindHoldMs + 50);
    assert.equal(slotOfPad(mgr, c), null, 'a free pad’s trigger or bumper does not join under "left"');
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
    rig.tapPad(c, 'A', 80).tick(mgr.opts.twinBindHoldMs + 50);
    const pc = slotOfPad(mgr, c);
    assert.ok(pc, 'its A joins');
    assert.equal(mgr.host, pc.player, 'and is the host');
    assert.equal(mgr.hostPrompt, null);
    assert.ok(b);
  });
});

test('owner: DONE on "unavailable", then the host leaves: the "left" prompt (a game with players always gets a host)', async () => {
  await withRig({ manager: KEPT }, async (rig) => {
    const mgr = rig.mgr;
    const { a, b, p2 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.equal(mgr.dismissHostPrompt(), true);
    mgr.removePlayer(slotOfPad(mgr, a) ? slotOfPad(mgr, a).player : mgr.host);
    rig.tick(100);
    assert.equal(mgr.host, null);
    assert.equal(mgr.hostPrompt && mgr.hostPrompt.reason, 'left');
    rig.tapPad(b, 'A', 80).tick(50);
    assert.equal(mgr.host, p2);
  });
});

test('showHostPrompt: a game that undid a take shows the prompt again at once', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, ...KEPT });
  assert.equal(mgr.showHostPrompt(), false, 'no players');
  const a = mgr.addPlayer();
  mgr.addPlayer();
  const log = recordMgr(mgr);
  assert.equal(mgr.showHostPrompt('unavailable'), true);
  assert.deepEqual(mgr.hostPrompt && mgr.hostPrompt.reason, 'unavailable');
  assert.equal(mgr.showHostPrompt(), false, 'one shows already');
  assert.equal(mgr.host, a);
  assert.deepEqual(of(log, 'host-prompt-changed'), [{ shown: true, reason: 'unavailable', host: a }]);
});

test('a host with no slot that never had one (a keyboard player) is not "left": no prompt even with other controllers here', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, ...KEPT });
  const kb = mgr.addPlayer();
  const phone = mgr.addPhoneController();
  mgr.joinPlayerWithController(phone, { how: 'qr' });
  mgr.ingestFrame(pads(), 1000);
  mgr.ingestFrame(pads(), 30000);
  assert.equal(mgr.host, kb);
  assert.equal(mgr.hostPrompt, null);
});

test('_pressMayJoin: a press held back for its hardware report (Steam twin hold) counts as the buttons it had, even let go; not a held pedal', () => {
  const mgr = new ControllerManager({ maxPlayerControllerSlots: 4 });
  const idle = { buttons: Array.from({ length: 17 }, () => ({ pressed: false })) };
  assert.equal(mgr._pressMayJoin(null, idle, null), true, 'no prompt: any press joins');
  mgr._hostPrompt = { reason: 'left', since: 0, seen: new Map() };
  const held = Array.from({ length: 17 }, (_, i) => i === 0);
  assert.equal(mgr._pressMayJoin(null, idle, held), true, 'a quick A tap let go during the hold still joins');
  const pedal = Array.from({ length: 17 }, (_, i) => i === 7);
  assert.equal(mgr._pressMayJoin(null, idle, pedal), false, 'a held-back trigger does not');
  assert.equal(mgr._pressMayJoin(null, idle, null), false);
});

test('owner: a quick confirm tap during the prompt joins (a free pad, 20 ms)', async () => {
  await withRig({ manager: KEPT, steam: [{ index: 0, handle: '100', type: '1' }, { index: 1, handle: '101', type: '1' }, { index: 2, handle: '102', type: '1' }] }, async (rig) => {
    const mgr = rig.mgr;
    const { a, p1 } = twoPlayers(rig);
    rig.pads.unplug(a);
    rig.tick(10100);
    assert.ok(mgr.hostPrompt, 'the prompt');
    const c = rig.pads.plug('xbox');
    rig.tick(300);
    rig.tapPad(c, 'A', 20).tick(mgr.opts.twinBindHoldMs + 100);
    const pc = slotOfPad(mgr, c);
    assert.ok(pc, 'the quick tap joins');
    assert.notEqual(mgr.host, p1);
    assert.equal(mgr.host, pc.player, 'and takes the role');
  });
});
