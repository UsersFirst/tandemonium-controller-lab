// Wire version 2 (@usersfirst/rooms 0.4.0) pinned. One fixed session against a fake
// WebSocket and a fake fetch: the relay address it dials, every frame it sends, and the TURN
// request it makes, compared with what 0.4.0 sends. The role strings became 'first' /
// 'second' (wire-roles.js) in this version; the 0.2.2 recording of wire version 1 is gone.
// Any difference is a wire change: it needs a new wire version and a relay deployed with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomTransport, P2PRoomTransport } from '../src/index.js';

const EXPECTED = {
  dialled: [
    'wss://relay.test/room?room=TNDM-AAAA&role=second&device=dev%2012345678&token=tok%2F1&name=Pete%20G',
  ],
  sent: [[4, 0], [4, 1], [9, 9, 9], [4, 2]],
  turn: ['https://relay.test/turn-credentials?room=TNDM-AAAA&role=second&key=k9'],
  read: { pairProof: 'p.r.f', p2pKey: 'k9', partnerGuestKey: 'h_' + 'a'.repeat(22), partnerName: 'Sam' },
};

async function play(Layer) {
  const real = { WebSocket: globalThis.WebSocket, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, fetch: globalThis.fetch };
  const dialled = []; const sent = []; const intervals = []; const turn = [];
  globalThis.WebSocket = class {
    static OPEN = 1;
    constructor(url) { dialled.push(url); this.readyState = 1; }
    send(d) { sent.push(Array.from(d)); }
    close() {}
  };
  globalThis.setInterval = (fn, ms) => { const t = { fn, ms }; intervals.push(t); return t; };
  globalThis.clearInterval = () => {};
  globalThis.fetch = async (u) => { turn.push(String(u)); return { ok: true, json: async () => ({ iceServers: [] }) }; };
  try {
    const t = new Layer({ deviceId: () => 'dev 12345678', turnCredentialsUrl: 'https://relay.test/turn-credentials' });
    t._fallbackUrl = 'wss://relay.test/room';
    t._relayToken = 'tok/1';
    t._displayName = 'Pete G';
    t._attemptP2PUpgrade = () => {};
    t.enterRoom('TNDM-AAAA', 'second');
    t._relayWs.onopen();
    t._relayWs.onmessage({ data: JSON.stringify({ type: 'partner-ready', role: 'first', name: 'Sam', pair: 'p.r.f', p2p: 'k9', partnerGuest: 'h_' + 'a'.repeat(22) }) });
    intervals.find((i) => i.ms === 1000).fn();                       // the 1 s heartbeat
    t._relayWs.onmessage({ data: new Uint8Array([4, 0]).buffer });   // the partner's heartbeat: answer it
    t._send(new Uint8Array([9, 9, 9]));                              // a game frame goes out as it is
    t._startRelayKeepalive();
    intervals.at(-1).fn();                                           // the 5 min keepalive
    if (t._fetchIceServers) await t._fetchIceServers();
    const read = { pairProof: t.pairProof, p2pKey: t.p2pKey, partnerGuestKey: t.partnerGuestKey, partnerName: t.partnerName };
    t.destroy();
    return { dialled, sent, turn, read };
  } finally { Object.assign(globalThis, real); }
}

test('wire version 2: the relay client dials role=second and sends the pinned frames', async () => {
  const got = await play(RoomTransport);
  assert.deepEqual(got, { ...EXPECTED, turn: [] });
});

test('…and with the P2P layer on top, plus the pinned TURN request', async () => {
  const got = await play(P2PRoomTransport);
  assert.deepEqual(got, EXPECTED);
});
