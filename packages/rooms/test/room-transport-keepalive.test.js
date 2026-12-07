// lab #184 · the 5-minute relay keepalive runs while the relay socket is held. It used to start
// only when a P2P upgrade opened, so a relay-only game never got it: no keepalive frame, and
// onKeepalive was never called. It starts when the relay socket opens, stops when that socket
// closes or is dropped, and there is never more than one timer. Fake timers throughout.
import { test, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { RoomTransport, P2PRoomTransport } from '../src/index.js';

const FIVE_MIN = 5 * 60 * 1000;

let sockets;
class FakeWS {
  static OPEN = 1;
  constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
  open() { this.readyState = 1; this.onopen && this.onopen(); }
  close() { this.readyState = 3; }
  /** The server closes it. */
  drop(reason = '') { this.readyState = 3; this.onclose && this.onclose({ code: 1000, reason }); }
  send(b) { this.sent.push(Array.from(b)); }
}

const realWebSocket = globalThis.WebSocket;
beforeEach(() => {
  sockets = [];
  globalThis.WebSocket = FakeWS;
  mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
});
afterEach(() => { mock.timers.reset(); globalThis.WebSocket = realWebSocket; });

function transport(Layer, seen) {
  const t = new Layer({ heartbeatType: 0x21, onKeepalive: (code) => seen.push(code) });
  t._fallbackUrl = 'wss://relay.test/room';
  t._attemptP2PUpgrade = () => {};
  return t;
}
const keepalives = (ws) => ws.sent.filter((b) => b[0] === 0x21 && b[1] === 0x02);

test('under a live P2P connection a relay drop leaves the keepalive running, still as one timer', () => {
  const seen = [];
  const t = transport(P2PRoomTransport, seen);
  t.enterRoom('ABCD', 'first');
  sockets[0].open();
  t.transport = 'p2p'; t.connected = true;   // the upgrade opened: the relay is the standby now
  t._startRelayKeepalive();
  sockets[0].drop();
  mock.timers.tick(2000);                    // the standby re-dial
  assert.equal(sockets.length, 2);
  sockets[1].open();
  t.transport = 'p2p';
  mock.timers.tick(FIVE_MIN);
  assert.deepEqual(seen, ['ABCD'], 'one tick, from the one timer');
  assert.deepEqual(keepalives(sockets[1]), [[0x21, 0x02]]);
  t.destroy();
});

for (const [label, Layer] of [['relay only', RoomTransport], ['with the P2P layer', P2PRoomTransport]]) {
  test(`${label}: the keepalive starts when the relay socket opens, with no P2P upgrade`, () => {
    const seen = [];
    const t = transport(Layer, seen);
    t.enterRoom('ABCD', 'first');
    mock.timers.tick(FIVE_MIN);
    assert.deepEqual(seen, [], 'not before the socket has opened');
    sockets[0].open();
    mock.timers.tick(FIVE_MIN - 1);
    assert.deepEqual(seen, [], 'not before 5 minutes');
    mock.timers.tick(1);
    assert.deepEqual(seen, ['ABCD']);
    assert.deepEqual(keepalives(sockets[0]), [[0x21, 0x02]]);
    mock.timers.tick(FIVE_MIN);
    assert.deepEqual(seen, ['ABCD', 'ABCD']);
    assert.deepEqual(keepalives(sockets[0]), [[0x21, 0x02], [0x21, 0x02]]);
    t.destroy();
  });

  test(`${label}: it stops when the relay socket closes, and starts again when the next one opens`, () => {
    const seen = [];
    const t = transport(Layer, seen);
    t.enterRoom('ABCD', 'first');
    sockets[0].open();
    sockets[0].drop();                       // the relay or the network closes it
    assert.equal(t._relayKeepaliveInterval, null, 'stopped at the close');
    mock.timers.tick(1000);                  // the first re-dial (1 s backoff)
    assert.equal(sockets.length, 2, 're-dialled');
    mock.timers.tick(FIVE_MIN);
    assert.deepEqual(seen, [], 'no keepalive while no relay socket is open');
    sockets[1].open();
    mock.timers.tick(FIVE_MIN);
    assert.deepEqual(seen, ['ABCD'], 'one timer again, counted from the new open');
    assert.deepEqual(keepalives(sockets[1]), [[0x21, 0x02]]);
    t.destroy();
  });

  test(`${label}: never two timers (a second socket, a second start), and destroy() stops it`, () => {
    const seen = [];
    const t = transport(Layer, seen);
    t.enterRoom('ABCD', 'first');
    sockets[0].open();
    t.enterRoom('ABCD', 'first');            // the auth-refresh path: drops the socket, dials a new one
    assert.equal(t._relayKeepaliveInterval, null, 'stopped when the socket was dropped');
    sockets[1].open();
    t._startRelayKeepalive();                // what the P2P layer does when its upgrade opens
    mock.timers.tick(FIVE_MIN);
    assert.deepEqual(seen, ['ABCD'], 'one tick per 5 minutes, not one per start');
    assert.deepEqual(keepalives(sockets[0]), [], 'nothing on the dropped socket');
    assert.deepEqual(keepalives(sockets[1]), [[0x21, 0x02]]);
    t.destroy();
    assert.equal(t._relayKeepaliveInterval, null);
    mock.timers.tick(3 * FIVE_MIN);
    assert.deepEqual(seen, ['ABCD'], 'nothing after destroy()');
  });
}
