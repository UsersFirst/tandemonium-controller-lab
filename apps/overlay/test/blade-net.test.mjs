// The phone-controller wire format, the phone aim maths, and Energy Blade's players:
// Available → Slotted → Available (blade-net.js, blade-motion.js, blade-players.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeFrame, decodeFrame, isNewerSeq, padLink, parsePadLink, makeCode, makeSecret, isCode, isSecret, socketUrl, phoneControllerRole, sha256hex, FRAME_BYTES,
  encodeControl, decodeControl, decodeFromPhone, CONTROL_BYTES, PhoneHost, BINDING_GRACE_MS, MENU_OPS,
} from '../src/js/blade-net.js';
import {
  PlayerTable, bindPlayerControllerSlot, unbindPlayerControllerSlot,
} from '../src/js/blade-players.js';
import { phoneQuat, motionAim, pointerAim, aimRotation, qRotate, qMul, YAW_LIMIT } from '../src/js/blade-motion.js';

const near = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('a frame round-trips, and the relay limit (64 bytes) holds', () => {
  const f = { seq: 300, yaw: -1.2345, pitch: 0.5, lit: true, valid: true, color: 4 };
  const buf = encodeFrame(f);
  assert.equal(buf.length, FRAME_BYTES);
  assert.ok(buf.length <= 64);
  const withNumber = new Uint8Array([3, ...buf]);
  const d = decodeFrame(withNumber, 1);
  assert.equal(d.seq, 300 & 0xff);
  near(d.yaw, -1.2345, 1e-4);
  near(d.pitch, 0.5, 1e-4);
  assert.equal(d.lit, true);
  assert.equal(d.valid, true);
  assert.equal(d.color, 4);
  assert.equal(decodeFrame(new Uint8Array([0x50, 0, 0, 0, 0, 0, 0, 0])), null, 'a Tandemonium pad frame is not a blade frame');
});

test('newer sequence numbers wrap', () => {
  assert.ok(isNewerSeq(255, 0));
  assert.ok(!isNewerSeq(5, 5));
  assert.ok(!isNewerSeq(10, 3));
});

test('the QR link carries the code in the query and the secret only in the fragment', () => {
  const code = makeCode(), secret = makeSecret();
  assert.ok(isCode(code) && isSecret(secret));
  const link = padLink('https://lab.housetandem.com/overlay/blade-pad.html?x=1', code, secret);
  const u = new URL(link);
  assert.equal(u.searchParams.get('code'), code);
  assert.ok(!u.search.includes(secret));
  assert.deepEqual(parsePadLink(link), { code, secret });
  assert.equal(parsePadLink('https://x/blade-pad.html?code=bad!'), null);
  assert.equal(parsePadLink(`https://x/blade-pad.html?pad=${code}#k=${secret}`), null, 'the link form before lab #188 is not read');
  // The relay's address: its path, the code, the role and the key (Tandemonium's worker/pad-relay.js).
  assert.equal(socketUrl(code, phoneControllerRole(2), secret), `wss://tandemonium-remote.housetandem.com/pad?code=${code}&role=phone-controller-2&k=${secret}`);
  assert.equal(socketUrl(code, 'host', secret), `wss://tandemonium-remote.housetandem.com/pad?code=${code}&role=host&k=${secret}`);
});

test('a phone held still at "straight ahead" aims straight ahead', () => {
  const q = phoneQuat(30, 70, 5, 0);
  const a = motionAim(q, q);
  near(a.yaw, 0); near(a.pitch, 0);
});

test('tilting the phone like a steering wheel swings the blade sideways, and is limited', () => {
  const ahead = phoneQuat(0, 80, 0, 0);
  // Turn the phone about the axis out of its screen (its own z): a steering-wheel tilt.
  const wheel = (deg) => qMul(ahead, { x: 0, y: 0, z: Math.sin((deg * Math.PI) / 360), w: Math.cos((deg * Math.PI) / 360) });
  const left = motionAim(wheel(20), ahead);
  const right = motionAim(wheel(-20), ahead);
  assert.ok(left.yaw > 0.2 && right.yaw < -0.2, `${left.yaw} ${right.yaw}`);
  near(left.pitch, 0, 0.05);
  assert.ok(Math.abs(motionAim(wheel(80), ahead).yaw) <= YAW_LIMIT + 1e-9);
});

test('an aim of zero points the blade into the screen; pointer centre is straight ahead', () => {
  const f = qRotate(aimRotation({ yaw: 0, pitch: 0 }), { x: 0, y: 0, z: -1 });
  near(f.x, 0); near(f.y, 0); near(f.z, -1);
  const c = pointerAim(0.5, 0.55, true);
  near(c.yaw, 0); near(c.pitch, 0);
  const up = qRotate(aimRotation({ yaw: 0, pitch: 0.5 }), { x: 0, y: 0, z: -1 });
  assert.ok(up.y > 0.4);
  const left = qRotate(aimRotation({ yaw: 0.5, pitch: 0 }), { x: 0, y: 0, z: -1 });
  assert.ok(left.x < -0.4, 'positive yaw turns left');
});

// ── Control frames (Join / Leave, and the phone's Menu) ──

test('a control frame round-trips, is not an aim frame, and fits the relay limit', () => {
  for (const op of ['join', 'leave', ...MENU_OPS]) {
    const buf = encodeControl(op);
    assert.equal(buf.length, CONTROL_BYTES);
    assert.ok(buf.length <= 64);
    assert.equal(decodeControl(buf), op);
    assert.equal(decodeFrame(buf), null, 'a control frame is not an aim frame');
    assert.equal(decodeControl(new Uint8Array([2, ...buf]), 1), op, 'with the phone controller number in front');
  }
  assert.equal(decodeControl(encodeFrame({ seq: 1, yaw: 0, pitch: 0, lit: false, valid: false, color: 0 })), null, 'an aim frame is not a control frame');
  assert.equal(decodeControl(new Uint8Array([0x62, 99])), null, 'unknown control');
  assert.deepEqual(MENU_OPS, ['up', 'down', 'left', 'right', 'ok', 'back', 'games']);
  assert.equal(decodeControl(new Uint8Array([0x62])), null, 'too short');
  assert.throws(() => encodeControl('dance'));
});

test('the host tells an aim frame from a control frame by its type byte, after the phone controller number', () => {
  const aim = decodeFromPhone(new Uint8Array([3, ...encodeFrame({ seq: 7, yaw: 0.25, pitch: -0.1, lit: true, valid: true, color: 2 })]));
  assert.equal(aim.phoneControllerNumber, 3);
  assert.equal(aim.aim.seq, 7);
  assert.equal(aim.aim.lit, true);
  assert.deepEqual(decodeFromPhone(new Uint8Array([2, ...encodeControl('join')])), { phoneControllerNumber: 2, control: 'join' });
  assert.deepEqual(decodeFromPhone(new Uint8Array([4, ...encodeControl('leave')])), { phoneControllerNumber: 4, control: 'leave' });
  assert.equal(decodeFromPhone(new Uint8Array([9, ...encodeControl('join')])), null, 'not one of the phone controller numbers');
  assert.equal(decodeFromPhone(new Uint8Array([1, 0x50, 0, 0, 0, 0, 0, 0, 0])), null, 'a Tandemonium pad frame');
  assert.equal(decodeFromPhone(new Uint8Array([1])), null);
});

// ── PhoneHost: what the relay says, as phone-controller events (no socket) ──

function fakeHost() {
  const events = [];
  const sent = [];
  const host = new PhoneHost({
    onConnected: (n, info) => events.push(['connected', n, info.returning]),
    onDisconnected: (n) => events.push(['disconnected', n]),
    onGone: (n) => events.push(['gone', n]),
    onControl: (n, op) => events.push([op, n]),
    onFrame: (n, f) => events.push(['aim', n, f.seq]),
  });
  host._room = { code: 'ABCDEF', hostKey: makeSecret(), shared: makeSecret() };
  host._ws = { readyState: 1, send: (text) => sent.push(JSON.parse(text)) };
  return { host, events, sent };
}

test('a phone that connects is only connected: the host waits for its Join press', async () => {
  const { host, events, sent } = fakeHost();
  await host._onMessage(JSON.stringify({ type: 'phone-controller-joined', phoneController: 2, via: 'qr-key' }));
  assert.deepEqual(events, [['connected', 2, false]]);
  // The relay's messages, whole (lab #188; Tandemonium's worker/pad-relay.js reads exactly these):
  // the phone's own key registered and the QR closed for this number, then the key sent to the phone.
  const key = sent[1].msg.k;
  assert.deepEqual(sent, [
    { type: 'phone-controller-key', phoneController: 2, qrKeyHash: sent[0].qrKeyHash, phoneControllerKeyHash: await sha256hex(key) },
    { type: 'to-phone-controller', phoneController: 2, msg: { type: 'key', k: key } },
  ]);
  assert.match(sent[0].qrKeyHash, /^[0-9a-f]{64}$/);
  assert.notEqual(sent[0].qrKeyHash, await sha256hex(host._room.shared), 'the shared QR secret no longer opens this number');
  host.send(0, { type: 'hit' });
  assert.deepEqual(sent[2], { type: 'to-phone-controller', msg: { type: 'hit' } }, 'no number: to every phone');

  await host._onMessage(new Uint8Array([2, ...encodeControl('join')]).buffer);
  await host._onMessage(new Uint8Array([2, ...encodeFrame({ seq: 1, yaw: 0, pitch: 0, lit: true, valid: true, color: 0 })]).buffer);
  await host._onMessage(new Uint8Array([2, ...encodeControl('leave')]).buffer);
  await host._onMessage(new Uint8Array([3, ...encodeControl('join')]).buffer);   // nobody on phone controller number 3
  assert.deepEqual(events.slice(1), [['join', 2], ['aim', 2, 1], ['leave', 2]]);
});

test('a phone that goes away keeps its phone controller number for the grace, comes back as the same one, and is gone after it', async () => {
  const { host, events, sent } = fakeHost();
  await host._onMessage(JSON.stringify({ type: 'phone-controller-joined', phoneController: 1, via: 'qr-key' }));
  await host._onMessage(JSON.stringify({ type: 'phone-controller-left', phoneController: 1 }));
  host.tick(performance.now() + BINDING_GRACE_MS - 1000);
  await host._onMessage(JSON.stringify({ type: 'phone-controller-joined', phoneController: 1, via: 'phone-controller-key' }));
  assert.deepEqual(events, [['connected', 1, false], ['disconnected', 1], ['connected', 1, true]]);

  await host._onMessage(JSON.stringify({ type: 'phone-controller-left', phoneController: 1 }));
  sent.length = 0;
  host.tick(performance.now() + BINDING_GRACE_MS + 1000);
  assert.deepEqual(events.slice(3), [['disconnected', 1], ['gone', 1]]);
  await new Promise((r) => setTimeout(r, 20));   // the hash is async
  assert.deepEqual(sent, [{ type: 'phone-controller-key', phoneController: 1, qrKeyHash: await sha256hex(host._room.shared), phoneControllerKeyHash: null }],
    'its phone controller number goes back to the QR, and the key the phone had is dropped');
});

test('the names from before lab #188 are not read', async () => {
  const { host, events, sent } = fakeHost();
  await host._onMessage(JSON.stringify({ type: 'pad-joined', seat: 2, via: 'qr' }));
  await host._onMessage(JSON.stringify({ type: 'pad-left', seat: 2 }));
  assert.deepEqual(events, []);
  assert.deepEqual(sent, []);
});

// ── Players: a slot exists from bind to unbind; a controller is Available or Unavailable ──

const phone = (phoneControllerNumber) => ({ kind: 'phone', phoneControllerNumber, available: true, playerControllerSlot: null });

test('bind slot makes a slot that exists; unbind slot ends it', () => {
  const player = { playerControllerSlots: [] };
  const a = phone(1), b = phone(2);
  const slot = bindPlayerControllerSlot(player, a, { how: 'press', now: 5 });
  assert.deepEqual(Object.keys(slot).sort(), ['boundAt', 'controller', 'how', 'player'], 'a binding and nothing else: no state');
  assert.equal(slot.player, player);
  assert.equal(slot.controller, a);
  assert.equal(slot.how, 'press');
  assert.equal(slot.boundAt, 5);
  assert.deepEqual(player.playerControllerSlots, [slot]);
  assert.equal(a.playerControllerSlot, slot);
  assert.equal(bindPlayerControllerSlot(player, a), null, 'a controller is held by at most one slot');
  const second = bindPlayerControllerSlot(player, b);
  assert.deepEqual(player.playerControllerSlots, [slot, second], 'a player can have a second controller');

  assert.equal(unbindPlayerControllerSlot(slot), true);
  assert.deepEqual(player.playerControllerSlots, [second], 'no empty slot is left behind');
  assert.equal(a.playerControllerSlot, null);
  assert.equal(a.available, true, 'unbinding does not change the controller');
  assert.equal(unbindPlayerControllerSlot(slot), false, 'it no longer exists');
});

test('an Unavailable controller cannot be bound', () => {
  const player = { playerControllerSlots: [] };
  const a = phone(1);
  a.available = false;
  assert.equal(bindPlayerControllerSlot(player, a), null);
  assert.deepEqual(player.playerControllerSlots, []);
});

function table(max = 4) {
  const log = [];
  const screen = { kind: 'local', available: true, playerControllerSlot: null };
  let n = 0;
  const t = new PlayerTable({
    max, screen,
    createPlayer: () => ({ name: `p${++n}` }),
    onPlayerJoined: (p, c) => log.push(`+${p.name}:${c.kind}`),
    onPlayerLeft: (p, reason) => log.push(`-${p.name}:${reason}`),
    onChange: () => log.push('='),
  });
  t.start();
  return { t, log, screen };
}

test('with nobody else the page itself is the one player, and it steps aside for the first controller', () => {
  const { t, log, screen } = table();
  assert.equal(t.players.length, 1);
  assert.equal(t.playerOf(screen), t.players[0]);
  assert.equal(t.count, 0, 'the page does not count toward the four');
  const a = phone(1);
  const p = t.joinPlayerWithController(a, { how: 'press' });
  assert.deepEqual(t.players, [p]);
  assert.equal(screen.playerControllerSlot, null);
  assert.deepEqual(log, ['+p1:local', '=', '-p1:game', '+p2:phone', '=']);
  assert.equal(t.joinPlayerWithController(screen), null, 'the page never joins beside others');
});

test('a phone controller joins and leaves, and the page plays again when the last one leaves', () => {
  const { t, log, screen } = table();
  const players = t.players;   // the game keeps this array
  const a = phone(1);
  assert.equal(t.playerOf(a), null);

  const p = t.joinPlayerWithController(a, { how: 'press', now: 100 });
  assert.equal(t.playerOf(a), p);
  assert.equal(p.playerControllerSlots.length, 1);
  assert.equal(p.playerControllerSlots[0].how, 'press');
  assert.equal(p.playerControllerSlots[0].boundAt, 100);
  assert.equal(p.playerControllerSlots[0].player, p);
  assert.equal(t.joinPlayerWithController(a), null, 'a second Join press makes no second player');

  assert.equal(t.unbindController(a, { reason: 'gesture' }), true);
  assert.equal(a.available, true, 'still Available: it can join again');
  assert.equal(a.playerControllerSlot, null);
  assert.equal(t.playerOf(a), null);
  assert.deepEqual(p.playerControllerSlots, [], 'its slot no longer exists');
  assert.ok(log.includes('-p2:gesture'), 'the player was removed with its last slot');
  assert.equal(players, t.players, 'the same array');
  assert.equal(players.length, 1);
  assert.equal(t.playerOf(screen), players[0]);
  assert.equal(t.unbindController(a), false, 'Leave twice does nothing');
});

test('a phone that locks is an Unavailable controller: its slot is kept for the grace, then unbound', () => {
  const { t } = table();
  const a = phone(1), b = phone(2);
  const pa = t.joinPlayerWithController(a);
  const pb = t.joinPlayerWithController(b);
  const slot = pa.playerControllerSlots[0];
  pa.hits = 7;

  a.available = false;      // it locked
  assert.deepEqual(pa.playerControllerSlots, [slot], 'the slot is kept, unchanged');
  assert.equal(slot.controller, a);
  assert.deepEqual(t.players, [pa, pb], 'it keeps its place in the row');

  a.available = true;       // back within the grace: the same player, no new Join press
  assert.equal(t.playerOf(a), pa);
  assert.equal(pa.playerControllerSlots[0], slot);
  assert.equal(pa.hits, 7);

  a.available = false;      // and this time the grace runs out (the caller's timer)
  t.unbindController(a, { reason: 'unavailable' });
  assert.deepEqual(t.players, [pb]);
  assert.deepEqual(pa.playerControllerSlots, []);
  assert.equal(a.playerControllerSlot, null);
});

test('when the game has four players a fifth controller stays Available, and joins once someone leaves', () => {
  const { t } = table(4);
  const four = [1, 2, 3, 4].map(phone);
  for (const c of four) assert.ok(t.joinPlayerWithController(c));
  assert.equal(t.full, true);
  const pad = { kind: 'pad', available: true, playerControllerSlot: null };
  assert.equal(t.joinPlayerWithController(pad, { how: 'press' }), null);
  assert.equal(pad.available && !pad.playerControllerSlot, true, 'not dropped: still Available, no slot');
  assert.equal(t.players.length, 4);

  t.unbindController(four[1], { reason: 'gesture' });
  assert.equal(t.full, false);
  const p = t.joinPlayerWithController(pad, { how: 'press' });
  assert.ok(p);
  assert.equal(t.players[3], p, 'new players go to the end of the row');
  assert.equal(t.full, true);
});

test('an Unavailable controller cannot join', () => {
  const { t } = table();
  const a = phone(1);
  a.available = false;
  assert.equal(t.joinPlayerWithController(a), null);
  assert.equal(t.players.length, 1);
});
