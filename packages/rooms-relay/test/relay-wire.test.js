// Wire version 2 (rooms-relay 0.3.0) pinned. This file plays one fixed room (fixed clock,
// fixed random bytes) and compares every raw string the relay sends, every close code and
// reason, the socket tags, and the Durable Object's stored record, with
// test/fixtures/wire-0.3.0.json. That file was recorded once from 0.3.0 (PRINT_WIRE=1) when
// the role strings became 'first' / 'second' (wire-roles.js); it replaces the wire-0.1.2
// recording of wire version 1. Any difference is a wire change: never re-record it to make
// this test pass. A new wire version gets a new fixture, deliberately, and every client and
// the relay deploy together.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/relay.js';
import { signToken } from '../src/room-proof.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { roomPlayersFromStorage } from '../src/relay.js';
import { WIRE_ROLES } from '../src/wire-roles.js';

const SECRET = 'relay-secret';
const NOW = 1_800_000_000_000;

/** One fixed room; → { sent (raw strings per socket), closes, stored } */
async function play() {
  const RealResponse = globalThis.Response;
  const realNow = Date.now;
  const realRandom = crypto.getRandomValues;
  let now = NOW;
  Date.now = () => now;
  crypto.getRandomValues = (a) => { a.fill(7); return a; };
  globalThis.Response = class {
    constructor(body, init) { this.body = body; this.status = (init && init.status) || 200; this.webSocket = init && init.webSocket; }
  };
  const log = [];
  let n = 0;
  globalThis.WebSocketPair = class {
    constructor() {
      const mk = (end) => ({ id: end + n, send(m) { log.push([this.id, 'send', m]); }, accept() {}, close(code, reason) { log.push([this.id, 'close', code, reason]); } });
      n++; this[0] = mk('client'); this[1] = mk('server');
    }
  };
  try {
    const socks = []; const data = new Map(); const tags = [];
    const state = {
      id: { toString: () => 'do-id' },
      getWebSockets: (tag) => socks.filter((s) => !tag || s.tag === tag),
      getTags: (ws) => [ws.tag],
      acceptWebSocket: (ws, t) => { tags.push(t); ws.tag = t[0]; ws.readyState = 1; socks.push(ws); },
      storage: {
        setAlarm: async () => {}, get: async (k) => structuredClone(data.get(k)),
        put: async (k, v) => { data.set(k, structuredClone(v)); }, deleteAll: async () => { data.clear(); },
      },
    };
    const r = new Room(state, { RELAY_SECRET: SECRET });
    const dial = async (role, params = {}) => {
      const before = socks.length;
      const res = await r.fetch({ url: 'https://relay/?' + new URLSearchParams({ room: 'TNDM-ABCD', role, ...params }) });
      return { status: res.status, sock: socks.length > before ? socks.at(-1) : null };
    };
    const leave = async (ws) => { ws.readyState = 3; socks.splice(socks.indexOf(ws), 1); await r.webSocketClose(ws); };

    const cap = (await dial('first', { device: 'device-first', name: 'Pete' })).sock;
    now += 1000;
    const token = await signToken({ sub: 42, lid: 3, room: 'TNDM-ABCD', role: 'second' }, SECRET, 300);
    const sto = (await dial('second', { device: 'device-second', name: 'Sam', token })).sock;
    now += 1000;
    await r.webSocketMessage(sto, new Uint8Array([3, 1, 2]).buffer);
    await r.webSocketMessage(sto, '{"type":"relay","data":[9,8],"extra":1}');
    const stranger = await dial('first', { device: 'device-stranger' });
    now += 1000;
    const redial = (await dial('first', { device: 'device-first' })).sock;   // replaces its own socket
    now += 1000;
    await leave(sto);
    const afterLeave = structuredClone(Object.fromEntries(data));
    now += 60_000;
    const held = await dial('second', { device: 'device-new-friend' });
    const bad = await dial('spectator');
    return {
      log: log.map((e) => e.map((v) => (v instanceof ArrayBuffer ? Array.from(new Uint8Array(v)) : v))),
      tags, statuses: [stranger.status, held.status, bad.status],
      joined: [!!cap, !!sto, !!stranger.sock, !!redial, !!held.sock],
      stored: afterLeave,
    };
  } finally {
    Date.now = realNow; crypto.getRandomValues = realRandom; globalThis.Response = RealResponse;
  }
}

const FIXTURE = new URL('./fixtures/wire-0.3.0.json', import.meta.url);
if (process.env.PRINT_WIRE) writeFileSync(FIXTURE, JSON.stringify(await play(), null, 1) + '\n');
/** Recorded from rooms-relay 0.3.0 with PRINT_WIRE=1 (wire version 2). */
const EXPECTED = JSON.parse(readFileSync(FIXTURE, 'utf8'));

// lab #185 (0.3.1): the one value of the recording that 0.3.1 deliberately does not send. In the
// session the first player re-dials with no `name`, and 0.3.0 told the partner `"name":null`
// although the room had kept "Pete": that null was the bug. 0.3.1 sends the kept name. The
// recording itself is untouched; this is the only difference, it is a value (the message's
// fields and their order are the same), and the test below checks both of those things.
const FIX_185 = { at: 9, recorded: '"role":"first","name":null,', sent: '"role":"first","name":"Pete",' };

test('wire version 2: the wire and the stored record are byte for byte the 0.3.0 recording (but for the #185 name)', async () => {
  const got = await play();
  const recorded = EXPECTED.log[FIX_185.at];
  assert.deepEqual(recorded.slice(0, 2), ['server2', 'send'], 'the message to the partner when the first player re-dials');
  assert.equal(recorded[2].split(FIX_185.recorded).length, 2, 'the recording has the null name there, once');
  const expected = structuredClone(EXPECTED);
  expected.log[FIX_185.at][2] = recorded[2].replace(FIX_185.recorded, FIX_185.sent);
  assert.deepEqual(got, expected);
  assert.deepEqual(Object.keys(JSON.parse(got.log[FIX_185.at][2])), Object.keys(JSON.parse(recorded[2])), 'the same fields, in the same order');
});

test('wire version 2: the role strings are exactly "first" and "second" everywhere they travel or are stored', async () => {
  assert.deepEqual([...WIRE_ROLES], ['first', 'second']);
  const got = await play();
  assert.deepEqual([...new Set(got.tags.map((t) => t[0]))].sort(), ['first', 'second']);
  const roles = got.log.filter((e) => e[1] === 'send' && typeof e[2] === 'string' && e[2].includes('partner-ready')).map((e) => JSON.parse(e[2]).role);
  assert.deepEqual([...new Set(roles)].sort(), ['first', 'second']);
  for (const e of got.log) if (typeof e[2] === 'string' && e[2].includes('"pair"')) {
    const proof = JSON.parse(Buffer.from(JSON.parse(e[2]).pair.split('.')[1], 'base64url').toString('utf8'));
    assert.deepEqual(Object.keys(proof).filter((k) => !['typ', 'room', 'iat', 'exp'].includes(k)).sort(), ['first', 'second'], 'the pair proof names the two wire roles');
  }
  assert.deepEqual(Object.keys(got.stored.seats).sort(), ['first', 'p2p', 'second']);
  assert.deepEqual(Object.keys(got.stored.meta.seen).sort(), ['first', 'second']);
});

test('wire version 2: a stored entry under any other role (wire version 1) is not read', () => {
  const stored = { first: { device: 'd1', releasedAt: null }, p2p: 'k', legacyRole: { device: 'd2', releasedAt: null } };
  assert.deepEqual(Object.keys(roomPlayersFromStorage(stored)).sort(), ['first', 'p2p']);
});
