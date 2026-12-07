// ============================================================
// Team — an ordered group of players, limits enforced by the lab
// (docs/CONTROLLERS-AND-PLAYERS.md, *Team*; lab #176)
// ============================================================
//
// The lab defines how many teams there are and how many players each holds,
// counts players (not slots), and enforces both. Defaults: 2 teams of 2. A
// player's place in a team is its order in the team's list; when a player
// leaves, the players after it move up. When every team is full, a press that
// would add a player leaves the controller Available.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRig } from './harness/rig.js';
import { ControllerManager, Team, Player } from '../src/manager.js';
import { readFileSync } from 'node:fs';
// Not the barrel itself: it imports SensorFusion (three), and CI runs these tests without npm install.
const barrelSource = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');

async function withRig(opts, fn) {
  const rig = await makeRig(opts);
  try { await fn(rig); } finally { rig.dispose(); }
}
const recordMgr = (mgr) => { const log = []; mgr.on((type, data) => log.push([type, data])); return log; };
const of = (log, type) => log.filter(([t]) => t === type).map(([, d]) => d);
const pressA = (rig, pad) => rig.tapPad(pad, 'A', 60).tick(rig.mgr.opts.twinClaimHoldMs + 50);
/** Each team's players, by id. */
const shape = (mgr) => mgr.teams.map((t) => t.players.map((p) => p.id));
const MODELS = ['xbox', 'dualsense', 'switchpro', 'ds4', 'generic', 'ds4v1'];

// ── The entity ──

test('defaults: 2 teams of 2 players; teams exist before anyone joins', () => {
  const mgr = new ControllerManager();
  assert.equal(mgr.maxTeams, 2);
  assert.equal(mgr.maxPlayersPerTeam, 2);
  assert.equal(mgr.teams.length, 2);
  assert.ok(mgr.teams.every((t) => t instanceof Team));
  assert.deepEqual(mgr.teams.map((t) => [t.id, t.number, t.players.length, t.full]), [['T1', 1, 0, false], ['T2', 2, 0, false]]);
  assert.match(barrelSource, /^\s*Team,\s*$/m, 'the barrel exports Team');
  mgr.teams.pop();
  assert.equal(mgr.teams.length, 2, 'mgr.teams is a copy');
});

test('a game overrides the limits in its configuration: 1 × 4 (Energy Blade), 1 × 1 (solo)', () => {
  const blade = new ControllerManager({ maxPlayerControllerSlots: 4, maxTeams: 1, maxPlayersPerTeam: 4 });
  assert.deepEqual([blade.maxTeams, blade.maxPlayersPerTeam, blade.teams.length], [1, 4, 1]);
  const solo = new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 1 });
  assert.ok(solo.addPlayer());
  assert.equal(solo.addPlayer(), null, 'one player, no more');
});

test('a team is an ordered list of players; player.team; no names for the places', () => {
  const mgr = new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 3 });
  const a = mgr.addPlayer({ name: 'Ann' });
  const b = mgr.addPlayer({ name: 'Bob' });
  const [team] = mgr.teams;
  assert.equal(a.team, team);
  assert.deepEqual(team.players, [a, b]);
  assert.equal(team.players.indexOf(b), 1, "a player's place is its order in the list");
  assert.equal(Object.keys(a).includes('team'), false, 'team is a getter, so printing a player does not walk its team');
  assert.equal(Object.keys(team).includes('players'), false);
  team.players.pop();
  assert.deepEqual(team.players, [a, b], 'team.players is a copy');
});

// ── The default placement rule ──

test('placement: the first team with no players, else the fewest with room; ties go to the first', () => {
  const mgr = new ControllerManager({ maxTeams: 3, maxPlayersPerTeam: 2 });
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(mgr.addPlayer().id);
  // P1 → T1 (first empty), P2 → T2 (first empty), P3 → T3, then ties (1,1,1) → T1, T2, T3.
  assert.deepEqual(shape(mgr), [['P1', 'P4'], ['P2', 'P5'], ['P3', 'P6']]);
  assert.equal(mgr.addPlayer(), null, 'every team is full');
  assert.equal(mgr.teamForNewPlayer(), null);
});

test('placement after a leave: the team that lost a player gets the next one', () => {
  const mgr = new ControllerManager({ maxTeams: 2, maxPlayersPerTeam: 2 });
  const [p1, p2, p3, p4] = [mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer()];
  assert.deepEqual(shape(mgr), [['P1', 'P3'], ['P2', 'P4']]);
  mgr.removePlayer(p2);
  assert.equal(mgr.teamForNewPlayer(), mgr.teams[1], 'the fewest with room');
  const p5 = mgr.addPlayer();
  assert.equal(p5.team, mgr.teams[1]);
  assert.deepEqual(shape(mgr), [['P1', 'P3'], ['P4', 'P2']], 'P4 moved up; the new player (number 2 again) is last');
  void p1; void p3; void p4;
});

test('placement: an empty later team wins over a first team with room', () => {
  const mgr = new ControllerManager({ maxTeams: 2, maxPlayersPerTeam: 3 });
  const a = mgr.addPlayer();
  assert.equal(a.team.number, 1);
  assert.equal(mgr.addPlayer().team.number, 2, 'T2 has no players, so it is first');
  assert.equal(mgr.addPlayer().team.number, 1, 'a tie (1, 1): the first team');
});

// ── The game names the team ──

test('addPlayer({ team }) and joinPlayerWithController(controller, { team }): the game chooses; a full team refuses', async () => {
  await withRig({ manager: { bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const [t1, t2] = mgr.teams;
    const a = mgr.addPlayer({ team: t2 });
    const b = mgr.addPlayer({ team: 'T2' });
    assert.deepEqual([a.team, b.team], [t2, t2]);
    assert.equal(mgr.addPlayer({ team: t2 }), null, 'that team is full');
    assert.equal(mgr.addPlayer({ team: 'T9' }), null, 'no such team');
    assert.equal(mgr.addPlayer({ team: new ControllerManager().teams[0] }), null, "another manager's team");
    assert.deepEqual(mgr.players, [a, b], 'a refused add makes no player');

    const x = rig.pads.plug('xbox');
    const y = rig.pads.plug('dualsense');
    rig.tick(50);
    assert.equal(mgr.joinPlayerWithController(mgr.unitForPad(x), { team: t2 }), null, 'full team: no player, no slot');
    assert.deepEqual(mgr.playerControllerSlots, []);
    const c = mgr.joinPlayerWithController(mgr.unitForPad(x), { team: t1, how: 'qr' });
    assert.equal(c.team, t1);
    assert.equal(c.playerControllerSlots[0].how, 'qr');
    const d = mgr.joinPlayerWithController(mgr.unitForPad(y));
    assert.equal(d.team, t1, 'no team named: the default rule');
    assert.equal(mgr.joinPlayerWithController(mgr.unitForPad(y)), null);
  });
});

test('movePlayerToTeam: between teams (the old team closes the gap) and within a team (order)', () => {
  const mgr = new ControllerManager({ maxTeams: 2, maxPlayersPerTeam: 3 });
  const log = recordMgr(mgr);
  const [p1, p2, p3, p4] = [mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer()];
  assert.deepEqual(shape(mgr), [['P1', 'P3'], ['P2', 'P4']]);
  log.length = 0;

  assert.equal(mgr.movePlayerToTeam(p1, 'T2'), true);
  assert.deepEqual(shape(mgr), [['P3'], ['P2', 'P4', 'P1']], 'P3 moved up to order 0; P1 is last in T2');
  assert.deepEqual(log.map(([t]) => t), ['player-removed-from-team', 'player-added-to-team']);
  assert.deepEqual(of(log, 'player-removed-from-team'), [{ player: p1, team: mgr.teams[0], reason: 'moved' }]);
  assert.deepEqual(of(log, 'player-added-to-team'), [{ player: p1, team: mgr.teams[1] }]);

  assert.equal(mgr.movePlayerToTeam(p3, 'T2'), false, 'T2 is full');
  assert.equal(mgr.movePlayerToTeam(p1, 'T2', { order: 0 }), true, 'within its own team: a full team still reorders');
  assert.deepEqual(shape(mgr), [['P3'], ['P1', 'P2', 'P4']]);
  assert.equal(mgr.movePlayerToTeam(p4, mgr.teams[0], { order: 0 }), true);
  assert.deepEqual(shape(mgr), [['P4', 'P3'], ['P1', 'P2']]);
  assert.equal(mgr.movePlayerToTeam('nobody', 'T1'), false);
  assert.equal(mgr.movePlayerToTeam(p2, 'T7'), false);
  void p2;
});

// ── Close the gap ──

test('removePlayer closes the gap: the players after it move up', () => {
  const mgr = new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 4 });
  const log = recordMgr(mgr);
  const [a, b, c] = [mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer()];
  mgr.removePlayer(a);
  assert.deepEqual(mgr.teams[0].players, [b, c]);
  assert.equal(a.team, null);
  assert.deepEqual(of(log, 'player-removed-from-team'), [{ player: a, team: mgr.teams[0], reason: 'player-removed' }]);
  assert.equal(mgr.removePlayer(a), false);
});

test('the last slot unbound removes the player (lobby default) and closes the gap', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 4 } }, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads) pressA(rig, i);
    const [first, second, third] = mgr.teams[0].players;
    assert.equal(mgr.teams[0].players.length, 3);
    const log = recordMgr(mgr);
    mgr.unbindPlayerControllerSlot(first.playerControllerSlots[0], { now: rig.now });
    assert.deepEqual(mgr.teams[0].players, [second, third]);
    assert.deepEqual(log.map(([t]) => t), ['player-removed-from-team', 'player-controller-slot-unbound'],
      'the team event comes first, so a listener of the slot event sees the team as it now is');
  });
});

test('removePlayerWhenLastPlayerControllerSlotUnbound false: the player keeps its place, and still counts', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2, removePlayerWhenLastPlayerControllerSlotUnbound: false } }, (rig) => {
    const mgr = rig.mgr;
    const [x, y, z] = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    pressA(rig, x);
    pressA(rig, y);
    const [a, b] = mgr.teams[0].players;
    mgr.unbindPlayerControllerSlot(a.playerControllerSlots[0], { now: rig.now });
    assert.deepEqual(mgr.teams[0].players, [a, b], 'a player with no slots keeps its order');
    rig.tick(mgr.opts.reclaimCooldownMs + 100);
    pressA(rig, z);
    assert.equal(mgr.playerControllerSlots.length, 1, 'the team is full of players: a press makes no third');
    assert.equal(mgr.playerControllerSlotOf(mgr.unitForPad(z)), null, 'it stays Available');
    assert.ok(mgr.bindPlayerControllerSlot(a, mgr.unitForPad(z)), 'the kept player binds another controller');
    mgr.removePlayer(a);
    assert.deepEqual(mgr.teams[0].players, [b]);
  });
});

test('a slot unbound after its controller was Unavailable too long: the player leaves its team', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2, unbindPlayerControllerSlotAfterUnavailableMs: 2000 } }, (rig) => {
    const mgr = rig.mgr;
    const [x, y] = MODELS.slice(0, 2).map((m) => rig.pads.plug(m));
    rig.tick(50);
    pressA(rig, x);
    pressA(rig, y);
    const [a, b] = mgr.teams[0].players;
    rig.pads.unplug(x);
    rig.tick(1000);
    assert.deepEqual(mgr.teams[0].players, [a, b], 'kept while the slot is');
    rig.tick(1500);
    assert.deepEqual(mgr.teams[0].players, [b], 'unbound: removed, and the next player moved up');
  });
});

// ── Full → the controller stays Available ──

test('every team full: a press binds no slot, the controller stays Available, and the game hears controller-refused', async () => {
  // The fake Gamepad API has four pads: three teams of one, and a fourth controller.
  await withRig({ slots: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'], manager: { maxTeams: 3, maxPlayersPerTeam: 1 } }, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 4).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads.slice(0, 3)) pressA(rig, i);
    assert.equal(mgr.players.length, 3);
    assert.deepEqual(mgr.teams.map((t) => t.players.length), [1, 1, 1]);
    const log = recordMgr(mgr);
    const extra = mgr.unitForPad(pads[3]);
    pressA(rig, pads[3]);
    rig.tapPad(pads[3], 'A', 60).tick(100);
    assert.equal(mgr.playerControllerSlotOf(extra), null, 'no slot');
    assert.equal(extra.available, true, 'still Available');
    assert.equal(mgr.players.length, 3, 'no player made');
    assert.deepEqual(of(log, 'controller-refused'), [{ controller: extra, reason: 'no-team-has-room' }], 'once, not every frame');
    assert.equal(mgr.controllerRoster(rig.pads.snapshot()).filter((r) => !r.slotted).length, 1, 'listed as a controller with no slot');

    // A place opens: the next press binds.
    mgr.removePlayer(mgr.teams[0].players[0], { now: rig.now });
    rig.tick(1100);
    pressA(rig, pads[3]);
    assert.ok(mgr.playerControllerSlotOf(extra));
    assert.equal(mgr.playerControllerSlotOf(extra).player.team, mgr.teams[0]);
  });
});

test('a WebHID press is refused the same way when every team is full', async () => {
  const { hidDevice, FACE_A } = await import('./harness/rig.js');
  await withRig({ hid: [hidDevice.steamPuck('body-1')], manager: { maxTeams: 1, maxPlayersPerTeam: 1 } }, (rig) => {
    const mgr = rig.mgr;
    const x = rig.pads.plug('switchpro');   // not an XInput pad: that could be the Steam Controller's own twin
    rig.tick(50);
    pressA(rig, x);
    assert.equal(mgr.players.length, 1);
    const log = recordMgr(mgr);
    rig.tapHid('body-1', FACE_A.steam, 70).tick(100);
    assert.equal(mgr.playerControllerSlots.length, 1);
    const refused = of(log, 'controller-refused');
    assert.equal(refused.length, 1);
    assert.equal(refused[0].reason, 'no-team-has-room');
    assert.equal(refused[0].controller, mgr.unitForDevice(rig.hid.device('body-1')));
  });
});

// ── Limits ──

test('the lab counts players, not slots: a player with two controllers takes one place', async () => {
  await withRig({ manager: { maxTeams: 1, maxPlayersPerTeam: 2, bindPlayerControllerSlotOnPress: false } }, (rig) => {
    const mgr = rig.mgr;
    const [x, y, z] = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    const ann = mgr.addPlayer();
    mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(x));
    mgr.bindPlayerControllerSlot(ann, mgr.unitForPad(y));
    assert.equal(mgr.teams[0].full, false, 'one player, two slots');
    assert.ok(mgr.joinPlayerWithController(mgr.unitForPad(z)));
    assert.equal(mgr.teams[0].full, true);
  });
});

test('maxPlayerControllerSlots and the team limits both apply; the lower one wins', async () => {
  // Two slots, room for four players: the third press is refused by the slot limit (silently, as before).
  await withRig({ slots: ['P1', 'P2'] }, (rig) => {
    const mgr = rig.mgr;
    const log = recordMgr(mgr);
    const pads = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads) pressA(rig, i);
    assert.equal(mgr.playerControllerSlots.length, 2);
    assert.deepEqual(of(log, 'controller-refused'), [], 'the slot limit refuses as it always did');
  });
  // Six slots, room for 1 × 2 players: the third press is refused by the team limit.
  await withRig({ slots: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'], manager: { maxTeams: 1, maxPlayersPerTeam: 2 } }, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads) pressA(rig, i);
    assert.equal(mgr.playerControllerSlots.length, 2);
  });
});

test('runtime: Tandemonium 1 × 2 → Versus 2 × 2: players stay where they are, the new team appears empty', () => {
  const mgr = new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 2 });
  const log = recordMgr(mgr);
  const [a, b] = [mgr.addPlayer(), mgr.addPlayer()];
  assert.equal(mgr.addPlayer(), null, '1 × 2 is full');
  const before = mgr.teams[0];
  mgr.configureTeams({ maxTeams: 2 });
  assert.equal(mgr.teams[0], before, 'the same team object');
  assert.deepEqual(shape(mgr), [['P1', 'P2'], []]);
  assert.deepEqual([a.team, b.team], [before, before]);
  assert.deepEqual(of(log, 'teams-configured'), [{ maxTeams: 2, maxPlayersPerTeam: 2 }]);
  assert.equal(mgr.addPlayer().team, mgr.teams[1], 'a new player goes to the empty team');
});

test('runtime: limits govern joining, never removal: leaving Versus (2 × 2 → 1 × 2), team 2 stays with its slots', async () => {
  await withRig({ manager: { maxTeams: 2, maxPlayersPerTeam: 2 } }, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 4).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads.slice(0, 3)) pressA(rig, i);
    assert.deepEqual(shape(mgr), [['P1', 'P3'], ['P2']]);
    const [t1, t2] = mgr.teams;
    const slotsBefore = mgr.playerControllerSlots.slice();
    const log = recordMgr(mgr);

    mgr.configureTeams({ maxTeams: 1 });
    assert.deepEqual(log.map(([t]) => t), ['teams-configured'], 'nobody unbound, removed or moved');
    assert.deepEqual(mgr.playerControllerSlots, slotsBefore, 'every slot still bound');
    assert.deepEqual(mgr.teams, [t1, t2], 'team 2 stays, listed after the team within the limit');
    assert.deepEqual([t1.withinTeamLimit, t2.withinTeamLimit], [true, false], 'derived from its number and the limit');
    assert.equal(t2.full, true, 'a team past the limit takes no one');
    assert.equal(Object.keys(t2).includes('withinTeamLimit'), false, 'not stored');

    // Joins: team 1 is full, team 2 is past the limit → refused, the controller stays Available.
    assert.equal(mgr.teamForNewPlayer(), null);
    assert.equal(mgr.addPlayer(), null);
    assert.equal(mgr.addPlayer({ team: t2 }), null, 'not even by name');
    assert.equal(mgr.movePlayerToTeam(mgr.players[0], t2), false);
    pressA(rig, pads[3]);
    assert.equal(mgr.playerControllerSlotOf(mgr.unitForPad(pads[3])), null);
    assert.equal(of(log, 'controller-refused').length, 1);

    // Re-grow: team 2 is back within the limit with the same players in the same order.
    mgr.configureTeams({ maxTeams: 2 });
    assert.deepEqual(mgr.teams, [t1, t2]);
    assert.equal(t2.withinTeamLimit, true);
    assert.deepEqual(shape(mgr), [['P1', 'P3'], ['P2']]);

    // Shrink again; the team past the limit empties → it goes away.
    mgr.configureTeams({ maxTeams: 1 });
    mgr.unbindPlayerControllerSlot(t2.players[0].playerControllerSlots[0], { now: rig.now });
    assert.deepEqual(mgr.teams, [t1], 'emptied, past the limit: gone');
    mgr.configureTeams({ maxTeams: 2 });
    assert.equal(mgr.teams.length, 2);
    assert.notEqual(mgr.teams[1], t2, 'a new, empty team 2');
    assert.deepEqual(shape(mgr), [['P1', 'P3'], []]);
  });
});

test('runtime: a smaller maxPlayersPerTeam keeps the players past it, after the others; close the gap still applies', () => {
  const mgr = new ControllerManager({ maxTeams: 1, maxPlayersPerTeam: 4 });
  const [a, b, c, d] = [mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer()];
  mgr.maxPlayersPerTeam = 2;   // the setter is configureTeams
  assert.equal(mgr.maxPlayersPerTeam, 2);
  assert.deepEqual(mgr.teams[0].players, [a, b, c, d], 'nobody removed or moved');
  assert.deepEqual([a, b, c, d].map((p) => p.withinPlayerLimit), [true, true, false, false]);
  assert.equal(Object.keys(c).includes('withinPlayerLimit'), false, 'not stored');
  assert.equal(mgr.addPlayer(), null, 'a team over its size takes no one');

  mgr.removePlayer(a);   // close the gap: c moves up into the limit
  assert.deepEqual(mgr.teams[0].players, [b, c, d]);
  assert.deepEqual([b, c, d].map((p) => p.withinPlayerLimit), [true, true, false]);
  mgr.removePlayer(d);
  assert.equal(mgr.addPlayer(), null, 'at the size: still no room');
  mgr.removePlayer(c);
  assert.ok(mgr.addPlayer(), 'under the size: a join works again');

  mgr.maxPlayersPerTeam = 4;
  assert.ok(mgr.teams[0].players.every((p) => p.withinPlayerLimit));
  const loner = new ControllerManager().addPlayer();
  assert.equal(loner.withinPlayerLimit, true);
});

test('runtime: a middle team past the limit that empties goes away; the others keep their numbers', () => {
  const mgr = new ControllerManager({ maxTeams: 3, maxPlayersPerTeam: 1 });
  const [p1, p2, p3] = [mgr.addPlayer(), mgr.addPlayer(), mgr.addPlayer()];
  mgr.maxTeams = 1;
  assert.deepEqual(mgr.teams.map((t) => t.id), ['T1', 'T2', 'T3']);
  mgr.removePlayer(p2);
  assert.deepEqual(mgr.teams.map((t) => t.id), ['T1', 'T3'], 'T2 emptied past the limit: gone; T3 keeps its number');
  mgr.maxTeams = 3;
  assert.deepEqual(mgr.teams.map((t) => t.id), ['T1', 'T2', 'T3']);
  assert.deepEqual(shape(mgr), [['P1'], [], ['P3']]);
  void p1; void p3;
});

// ── The older API is never refused by teams ──

test('older claim… calls bind as before; their player joins a team when one has room, else has none', async () => {
  await withRig({ slots: ['P1', 'P2', 'P3'], manager: { maxTeams: 1, maxPlayersPerTeam: 1 } }, (rig) => {
    const mgr = rig.mgr;
    const [x, y] = MODELS.slice(0, 2).map((m) => rig.pads.plug(m));
    rig.tick(50);
    const snap = rig.pads.snapshot();
    assert.equal(mgr.claimPadForSlot('P1', snap[x], snap), true);
    assert.equal(mgr.claimPadForSlot('P2', snap[y], snap), true, 'not refused by teams');
    const [a, b] = mgr.playerControllerSlots.map((s) => s.player);
    assert.equal(a.team, mgr.teams[0]);
    assert.equal(b.team, null, 'every team was full');
    assert.deepEqual(mgr.players, [a, b]);
    assert.equal(mgr.getSlot('P2').state, 'claimed');
  });
});

test('a manager made only with slotIds (Tandemonium: four places) binds four presses, as before', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 4).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads) pressA(rig, i);
    assert.equal(mgr.playerControllerSlots.length, 4);
    assert.deepEqual(mgr.playerControllerSlots.map((s) => s.id), ['P1', 'P2', 'P3', 'P4']);
    assert.deepEqual(mgr.players.map((p) => p.team.number), [1, 2, 1, 2], 'placed by the default rule');
  });
});

// ── Roster rows ──

test('controllerRoster slot rows carry teamNumber and orderInTeam', async () => {
  await withRig({}, (rig) => {
    const mgr = rig.mgr;
    const pads = MODELS.slice(0, 3).map((m) => rig.pads.plug(m));
    rig.tick(50);
    for (const i of pads) pressA(rig, i);
    const rows = mgr.controllerRoster(rig.pads.snapshot()).filter((r) => r.slotted);
    assert.deepEqual(rows.map((r) => [r.slotId, r.teamNumber, r.orderInTeam, r.withinLimits]), [['P1', 1, 0, true], ['P2', 2, 0, true], ['P3', 1, 1, true]]);
    mgr.configureTeams({ maxTeams: 1, maxPlayersPerTeam: 1 });
    const after = mgr.controllerRoster(rig.pads.snapshot()).filter((r) => r.slotted);
    assert.deepEqual(after.map((r) => [r.slotId, r.withinLimits]), [['P1', true], ['P2', false], ['P3', false]], 'past a lowered limit: still slotted, still listed');
  });
});

test('Player and Team stay plain to print: no cycle through enumerable fields', () => {
  const mgr = new ControllerManager();
  const p = mgr.addPlayer({ name: 'Ann' });
  assert.ok(p instanceof Player);
  assert.doesNotThrow(() => JSON.stringify(p));
  assert.doesNotThrow(() => JSON.stringify(mgr.teams));
});
