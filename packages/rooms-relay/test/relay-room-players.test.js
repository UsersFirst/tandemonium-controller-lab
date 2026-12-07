// 2026-11-17 · a Ride Together room belongs to its two players. A role's place in the room is
// held by the account or device that took it (and for ROOM_PLAYER_HOLD_MS after it leaves);
// anyone else is told the room is full. A relay token must be genuine. Both players here = a
// pair proof and a P2P key for the two of them. TURN credentials only for a player in the room.
// (lab #176: the older names seatDecision and SEAT_HOLD_MS still work; see the last tests.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room as TandemRoom, decideRoomPlayerEntry, seatDecision, roomPlayersFromStorage, roomPlayersToStorage, isRoomCode, cleanDevice } from '../src/relay.js';
import relayWorker from '../src/relay.js';
import { signToken, partnerFromProof, guestKey, ROOM_PLAYER_HOLD_MS, SEAT_HOLD_MS } from '../src/room-proof.js';

const SECRET = 'relay-secret';
globalThis.WebSocketPair = class {
  constructor() {
    const mk = () => ({ sent: [], closedWith: null, send(m) { this.sent.push(JSON.parse(m)); }, accept() {}, close(code, reason) { this.closedWith = { code, reason }; } });
    this[0] = mk(); this[1] = mk();
  }
};
const RealResponse = globalThis.Response;
globalThis.Response = class {
  constructor(body, init) { this.body = body; this.status = (init && init.status) || 200; this.webSocket = init && init.webSocket; }
  async text() { return String(this.body ?? ''); }
};
test.after(() => { globalThis.Response = RealResponse; });

function room() {
  const socks = []; const data = new Map();
  const state = {
    getWebSockets: (tag) => socks.filter((s) => !tag || s.tag === tag),
    getTags: (ws) => [ws.tag],
    acceptWebSocket: (ws, tags) => { ws.tag = tags[0]; ws.readyState = 1; socks.push(ws); },
    storage: {
      setAlarm: async () => {}, get: async (k) => data.get(k),
      put: async (k, v) => { data.set(k, structuredClone(v)); }, deleteAll: async () => { data.clear(); },
    },
  };
  const r = new TandemRoom(state, { RELAY_SECRET: SECRET, TURN_KEY_ID: 'k', TURN_KEY_API_TOKEN: 't' });
  /** Dial; → { res, joined (the socket the room kept, or null) } */
  const dial = async (role, params = {}) => {
    const before = socks.length;
    const q = new URLSearchParams({ room: 'TNDM-ABCD', role, ...params });
    const res = await r.fetch({ url: 'https://relay/?' + q });
    return { res, joined: socks.length > before ? socks.at(-1) : null };
  };
  const leave = async (ws) => { ws.readyState = 3; socks.splice(socks.indexOf(ws), 1); await r.webSocketClose(ws); };
  return { r, socks, data, dial, leave };
}
const relayToken = (sub, role, room = 'TNDM-ABCD', secret = SECRET) => signToken({ sub, room, role }, secret, 300);

test('decideRoomPlayerEntry: owner by account or device; held while connected or within the hold; free after', () => {
  const now = 10_000_000;
  const roomPlayer = { sub: '7', device: 'dev-aaaaaaaa', leftAt: null };
  assert.equal(decideRoomPlayerEntry(null, false, {}, now), 'free');
  assert.equal(decideRoomPlayerEntry(roomPlayer, true, { device: 'dev-aaaaaaaa' }, now), 'owner');
  assert.equal(decideRoomPlayerEntry(roomPlayer, true, { sub: '7', device: 'other-device' }, now), 'owner');
  assert.equal(decideRoomPlayerEntry(roomPlayer, true, { device: 'dev-bbbbbbbb' }, now), 'full');
  assert.equal(decideRoomPlayerEntry(roomPlayer, true, {}, now), 'full');
  const left = { ...roomPlayer, leftAt: now - 1000 };
  assert.equal(decideRoomPlayerEntry(left, false, { device: 'dev-bbbbbbbb' }, now), 'full', 'held a while after leaving');
  assert.equal(decideRoomPlayerEntry({ ...roomPlayer, leftAt: now - ROOM_PLAYER_HOLD_MS - 1 }, false, { device: 'dev-bbbbbbbb' }, now), 'free');
});

test('a stranger can\'t take or listen to a held place: "room-full", closed, nothing of the room sent', async () => {
  const R = room();
  const cap = (await R.dial('captain', { device: 'device-captain', name: 'Pete' })).joined;
  const sto = (await R.dial('stoker', { device: 'device-stoker', name: 'Sam' })).joined;
  assert.ok(cap && sto);
  for (const role of ['captain', 'stoker']) {
    const before = R.socks.length;
    const res = await R.r.fetch({ url: 'https://relay/?' + new URLSearchParams({ room: 'TNDM-ABCD', role, device: 'device-stranger' }) });
    assert.equal(R.socks.length, before, 'not let in');
    assert.equal(res.status, 101);
  }
  assert.equal(cap.readyState, 1, 'the captain was not replaced');
  assert.equal(sto.readyState, 1);
  await R.r.webSocketMessage(cap, 'secret ride data');
  // no device at all is a stranger too
  assert.equal((await R.dial('stoker')).joined, null);
});

test('the player gets its place back: a re-dial from the same device, or the same account from another device', async () => {
  const R = room();
  await R.dial('captain', { device: 'device-captain' });
  const t = await relayToken('42', 'stoker');
  const sto1 = (await R.dial('stoker', { device: 'device-phone', token: t })).joined;
  const sto2 = (await R.dial('stoker', { device: 'device-phone' })).joined;          // its own re-dial
  assert.ok(sto2, 'same device: let in (replaces its old socket)');
  await R.leave(sto2);
  const sto3 = (await R.dial('stoker', { device: 'device-laptop', token: await relayToken('42', 'stoker') })).joined;
  assert.ok(sto3, 'same account, another device');
  assert.ok(sto1);
});

test('a place left empty stays its player\'s for a while, then is free for someone new (with a new P2P key)', async () => {
  const realNow = Date.now; let now = 50_000_000; Date.now = () => now;
  try {
    const R = room();
    const cap = (await R.dial('captain', { device: 'device-captain' })).joined;
    const sto = (await R.dial('stoker', { device: 'device-stoker' })).joined;
    const key1 = cap.sent.find((m) => m.type === 'partner-ready').p2p;
    await R.leave(sto);
    now += 60_000;
    assert.equal((await R.dial('stoker', { device: 'device-new-friend' })).joined, null, 'still held');
    now += ROOM_PLAYER_HOLD_MS;
    const friend = (await R.dial('stoker', { device: 'device-new-friend' })).joined;
    assert.ok(friend, 'free after the hold');
    const key2 = friend.sent.find((m) => m.type === 'partner-ready').p2p;
    assert.ok(key1 && key2 && key1 !== key2, 'a new player means a new P2P key');
  } finally { Date.now = realNow; }
});

test('a relay token must be genuine and for this room and role (an expired one still names its account)', async () => {
  const R = room();
  assert.equal((await R.dial('captain', { device: 'device-captain', token: 'not.a.token' })).res.status, 403);
  assert.equal((await R.dial('captain', { device: 'device-captain', token: await relayToken('1', 'captain', 'TNDM-ABCD', 'other') })).res.status, 403);
  assert.equal((await R.dial('captain', { device: 'device-captain', token: await relayToken('1', 'stoker') })).res.status, 403);
  assert.equal((await R.dial('captain', { device: 'device-captain', token: await relayToken('1', 'captain', 'TNDM-ZZZZ') })).res.status, 403);
  const expired = await signToken({ sub: '1', room: 'TNDM-ABCD', role: 'captain' }, SECRET, -60);
  assert.ok((await R.dial('captain', { device: 'device-captain', token: expired })).joined, 'a ride outlasts the 5-minute token');
});

test('both players here: each gets a pair proof naming the two of them (a guest by guest key, never device id)', async () => {
  const R = room();
  const cap = (await R.dial('captain', { device: 'device-captain', token: await relayToken('7', 'captain') })).joined;
  const sto = (await R.dial('stoker', { device: 'device-guest-1' })).joined;
  const toCap = cap.sent.find((m) => m.type === 'partner-ready');
  const toSto = sto.sent.find((m) => m.type === 'partner-ready');
  assert.equal(toCap.pair, toSto.pair);
  assert.equal(toCap.p2p, toSto.p2p);
  const gk = await guestKey(SECRET, 'device-guest-1');
  assert.equal(toCap.partnerGuest, gk, 'the captain learns the guest partner\'s key');
  assert.equal(toSto.partnerGuest, null, 'the captain is signed in: no guest key');
  assert.ok(!JSON.stringify([...cap.sent, ...sto.sent]).includes('device-guest-1'), 'device ids never reach the other player');
  assert.deepEqual(await partnerFromProof(SECRET, toCap.pair, '7', 'captain'), { role: 'stoker', guestKey: gk });
  assert.equal(await partnerFromProof(SECRET, toCap.pair, '8', 'captain'), null, 'only for the player it names');
});

test('TURN credentials: only for a player in the room; bad room codes are refused at the door', async () => {
  const R = room();
  const realFetch = globalThis.fetch;
  let minted = 0;
  let sentBody = null;
  globalThis.fetch = async (_u, init) => { minted++; sentBody = init.body; return { ok: true, text: async () => '{"iceServers":{"urls":["turn:x"]}}' }; };
  try {
    const cap = (await R.dial('captain', { device: 'device-captain' })).joined;
    const turn = (q) => R.r.fetch({ url: 'https://relay/turn-credentials?' + new URLSearchParams({ room: 'TNDM-ABCD', ...q }) });
    assert.equal((await turn({ role: 'captain', device: 'device-captain' })).status, 403, 'no partner yet: nothing to connect to');
    assert.equal((await turn({ role: 'captain', key: '' })).status, 403);
    assert.equal(minted, 0);
    await R.dial('stoker', { device: 'device-stoker' });
    const key = cap.sent.find((m) => m.type === 'partner-ready').p2p;
    assert.equal((await turn({ role: 'captain', device: 'device-captain' })).status, 403, 'a device id is not the proof');
    assert.equal((await turn({ role: 'captain', key: 'f'.repeat(key.length) })).status, 403);
    assert.equal((await turn({ role: 'spectator', key })).status, 403);
    assert.equal(minted, 0);
    const ok = await turn({ role: 'captain', key });
    assert.equal(ok.status, 200);
    assert.equal(minted, 1);
    assert.equal(JSON.parse(sentBody).ttl, 3600, 'credentials last an hour');
  } finally { globalThis.fetch = realFetch; }
  const TNDM = '^TNDM-[A-Z0-9]{4}$';   // (Tandemonium's pattern: the game sets it in env)
  assert.ok(isRoomCode('TNDM-AB2C', TNDM));
  assert.ok(!isRoomCode('anything', TNDM) && !isRoomCode('TNDM-ABCDE', TNDM) && !isRoomCode(null, TNDM));
  assert.equal(cleanDevice('short'), null);
  const res = await relayWorker.fetch({ url: 'https://relay/turn-credentials', method: 'GET', headers: new Map() }, {});
  assert.equal(res.status, 403, 'no room: no credentials');
});

// ── lab #176 step 5: the older names, and the stored record ──

test('the older names still work: seatDecision takes the stored shape (releasedAt), SEAT_HOLD_MS is the same value', () => {
  const now = 10_000_000;
  assert.equal(SEAT_HOLD_MS, ROOM_PLAYER_HOLD_MS);
  const seat = { sub: '7', device: 'dev-aaaaaaaa', releasedAt: null };
  const who = [{}, { device: 'dev-aaaaaaaa' }, { sub: '7', device: 'other-device' }, { device: 'dev-bbbbbbbb' }];
  const records = [null, seat, { ...seat, releasedAt: now - 1000 }, { ...seat, releasedAt: now - SEAT_HOLD_MS - 1 }];
  for (const stored of records) for (const open of [true, false]) for (const w of who) {
    const roomPlayer = stored ? roomPlayersFromStorage({ captain: stored }).captain : null;
    assert.equal(seatDecision(stored, open, w, now), decideRoomPlayerEntry(roomPlayer, open, w, now));
  }
  assert.equal(seatDecision(seat, true, { device: 'dev-bbbbbbbb' }, now), 'full');
  assert.equal(seatDecision({ ...seat, releasedAt: now - 1000 }, false, { device: 'dev-bbbbbbbb' }, now), 'full');
  assert.equal(seatDecision({ ...seat, releasedAt: now - SEAT_HOLD_MS - 1 }, false, { device: 'dev-bbbbbbbb' }, now), 'free');
});

test('the stored record keeps its 0.1 names: key "seats", field "releasedAt"; JS reads leftAt; the mapping goes both ways', async () => {
  const stored = {
    captain: { sub: null, lid: null, device: 'device-captain', gk: 'h_x', releasedAt: null },
    p2p: 'abc',
    stoker: { sub: '42', lid: 3, device: 'device-stoker', gk: null, releasedAt: 123 },
  };
  const roomPlayers = roomPlayersFromStorage(stored);
  assert.equal(roomPlayers.stoker.leftAt, 123);
  assert.ok(!('releasedAt' in roomPlayers.stoker) && !('leftAt' in stored.stoker));
  assert.equal(roomPlayers.p2p, 'abc');
  assert.deepEqual(roomPlayersToStorage(roomPlayers), stored);
  assert.equal(JSON.stringify(roomPlayersToStorage(roomPlayers)), JSON.stringify(stored), 'the same fields in the same order');
  assert.deepEqual(roomPlayersFromStorage(undefined), {});

  // A room written by 0.1 (a player who left a minute ago) is read by 0.2: the place is still held.
  const realNow = Date.now; let now = 50_000_000; Date.now = () => now;
  try {
    const R = room();
    R.data.set('seats', { stoker: { sub: null, lid: null, device: 'device-stoker', gk: null, releasedAt: now - 60_000 }, p2p: 'k' });
    assert.equal((await R.dial('stoker', { device: 'device-new-friend' })).joined, null, 'held: read from releasedAt');
    assert.ok((await R.dial('stoker', { device: 'device-stoker' })).joined, 'its own player comes back');
    assert.deepEqual(Object.keys(R.data.get('seats').stoker), ['sub', 'lid', 'device', 'gk', 'releasedAt']);
    assert.equal(R.data.get('seats').stoker.releasedAt, null);
    assert.ok(!R.data.has('roomPlayers'), 'no new storage key');
  } finally { Date.now = realNow; }
});
