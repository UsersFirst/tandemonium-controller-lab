// lab #176 step 5 · the rename to Player / Controller words must not change anything that
// travels or is stored. This file plays one fixed room (fixed clock, fixed random bytes) and
// compares every raw string the relay sends, every close code and reason, and the Durable
// Object's stored record, with what rooms-relay 0.1.2 produced for the same calls. The
// expected values (test/fixtures/wire-0.1.2.json) were recorded from 0.1.2 before the rename; do not regenerate them
// from newer code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/relay.js';
import { signToken } from '../src/room-proof.js';
import { readFileSync } from 'node:fs';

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

    const cap = (await dial('captain', { device: 'device-captain', name: 'Pete' })).sock;
    now += 1000;
    const token = await signToken({ sub: 42, lid: 3, room: 'TNDM-ABCD', role: 'stoker' }, SECRET, 300);
    const sto = (await dial('stoker', { device: 'device-stoker', name: 'Sam', token })).sock;
    now += 1000;
    await r.webSocketMessage(sto, new Uint8Array([3, 1, 2]).buffer);
    await r.webSocketMessage(sto, '{"type":"relay","data":[9,8],"extra":1}');
    const stranger = await dial('captain', { device: 'device-stranger' });
    now += 1000;
    const redial = (await dial('captain', { device: 'device-captain' })).sock;   // replaces its own socket
    now += 1000;
    await leave(sto);
    const afterLeave = structuredClone(Object.fromEntries(data));
    now += 60_000;
    const held = await dial('stoker', { device: 'device-new-friend' });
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

/** Recorded from rooms-relay 0.1.2 (commit 1d797ee) with PRINT_WIRE=1, before any rename. */
const EXPECTED = JSON.parse(readFileSync(new URL('./fixtures/wire-0.1.2.json', import.meta.url), 'utf8'));

test('the wire and the stored record are byte for byte what rooms-relay 0.1.2 produced', async () => {
  const got = await play();
  assert.deepEqual(got, EXPECTED);
});
