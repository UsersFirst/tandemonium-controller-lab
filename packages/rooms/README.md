# @usersfirst/rooms

A two-player room over a relay. Opaque bytes in and out. Plain ESM, no build.

Three layers, each its own file, so a game loads only what it uses (lab #137):

| Import | What it adds |
|---|---|
| `RoomTransport` (`./room-transport`) | Joins a room by code on the relay (a WebSocket per player), reconnects with backoff, keeps the connection alive with its own HEARTBEAT frames. No imports, no WebRTC. |
| `withP2P` (`./p2p`) | The PeerJS P2P upgrade when both players are on the relay, an unordered fast lane for high-rate traffic, WebRTC quality stats, and the automatic fall back to the relay when P2P drops. Needs PeerJS on `window.Peer`; without it the room stays on the relay. |
| `withMedia` (`./media`) | Camera and microphone calls over the P2P connection. Off unless `mediaEnabled` is true. |

`P2PRoomTransport` and `MediaRoomTransport` are the ready-made combinations. The relay itself is `@usersfirst/rooms-relay`.

## Use

```js
import { RoomTransport, withP2P, withMedia } from '@usersfirst/rooms';

// relay only (most games):
class GameNet extends RoomTransport {
  constructor() {
    super({
      heartbeatType: 0x04,                       // the first byte of keepalive frames
      deviceId: () => myDeviceId(),              // a reload gets this player's place in the room back
      codePrefix: 'GAME-',
      onKeepalive: (roomCode) => {},             // every 5 minutes while the relay socket is held
    });
  }
}

// with the P2P upgrade (Tandemonium):
class FastNet extends withP2P(RoomTransport) {
  constructor() {
    super({
      turnCredentialsUrl: 'https://relay.example/turn-credentials',
      peerjs: { host: 'peer.example', port: 443, path: '/', secure: true },
      fastChannelLabel: 'game-fast',
    });
  }
}

// with camera and microphone too:
class CallNet extends withMedia(withP2P(RoomTransport)) {
  constructor() {
    super({ mediaEnabled: true, audioElement: () => document.getElementById('partner-audio') });
  }
}
```

Every option has a default, so `new RoomTransport()` works (it needs `_fallbackUrl`, the relay address, and a room). P2P without `turnCredentialsUrl` uses STUN only.

## The same calls on every layer

- `enterRoom(code, role)`, `send`-side `_send(bytes)` and `_sendFast(bytes)`, `onMessage(bytes)`, `onConnected`, `onDisconnected`, `onReconnecting`, `onRoomJoined`, `onRoomWaiting`, `retryConnection()`, `destroy()`.
- `_sendFast` is latest-wins traffic. On the relay alone it is the same as `_send`; with P2P it uses the unordered channel once the partner has answered on it.
- A media call that reaches a room without the media layer is closed, never answered.

## What is still Tandemonium-shaped

- A room has two players, first and second; the second player is the side that dials. Their roles on the wire are `WIRE_ROLE_FIRST` and `WIRE_ROLE_SECOND` (`src/wire-roles.js`, see *Wire version 2*).
- The JSON control messages (`waiting`, `partner-ready`, `disconnect`, room info) are the ones `@usersfirst/rooms-relay` sends.

## Changed in 0.4.1

- Fixed (lab #184): the 5-minute relay keepalive (the keepalive frame to the relay, and `onKeepalive`) never started for a relay-only game. It started only when a P2P upgrade opened. It now starts when the relay socket opens and stops when that socket closes or is dropped; the next socket to open starts it again, and there is never more than one timer. Under a live P2P connection it keeps running through a relay drop, as before.
- Outside a browser the keepalive timer no longer holds a Node process open.
- Nothing on the wire changed: `wire.test.js` passes unchanged. A relay-only client now sends the keepalive frame it was always meant to send.

## Wire version 2 (0.4)

The two role strings changed from wire version 1's to `first` and `second`: the room's first player (order 0, opens the room) and second player (order 1, dials it), the lab's words for a player's order (`docs/CONTROLLERS-AND-PLAYERS.md`). They are the constants in `src/wire-roles.js`, the one place they are written.

- **Why these strings:** they are the lab's own words for order 0 and 1, lower case like the other wire words (`waiting`, `partner-ready`), name no game, and say which side dials (`second`). Every place a role travels or is stored uses them: the `role` query parameter (relay and TURN), the socket tags, the stored record's keys (`seats` and `meta.seen`), the PeerJS peer ids, `partner-ready`'s `role`, a relay token's `role`, and the pair proof's two fields.
- **Not compatible with wire version 1** (rooms ≤ 0.3, rooms-relay ≤ 0.2). The relay, every client, and anything that issues relay tokens or reads pair proofs must deploy together; we are in playtest, so every player gets the new game at that deploy.
- **Stored rooms:** a room's record lives at most 30 minutes after its last use. An entry stored under a wire-version-1 role is not read (`roomPlayersFromStorage()` and the room record keep only the two wire roles and `p2p`) and is dropped at the next write. At worst a player who was in a room before the deploy is not held for 10 minutes and its name is not shown in "waiting".
- **Proofs and tokens:** a pair proof signed before the deploy names the old fields, so `partnerFromProof` returns null for it (a ride posted across the deploy has no partner). A relay token signed with an old role is refused as a mismatch; the client asks for a new one, as on any token refusal.
- `orderOfWireRole(role)` / `wireRoleOfOrder(order)` map a role to its order and back; the package exports them with the constants.

## Words, and what 0.3 changes (lab #176)

The package uses the vocabulary of `docs/CONTROLLERS-AND-PLAYERS.md`. A room carries **players**; each has a **role** in the room, and the other one is its **partner**. The transport knows nothing about controllers: which controller a player uses is a PlayerControllerSlot's business, in `@usersfirst/controller-core`. A phone controller in a room is a later step (lab #140, `docs/PHONE-CONTROLLER-PLAN.md`).

0.3 is a wording release:

- **Nothing on the wire changed in 0.3** (0.4 then changed the role strings: *Wire version 2*). The relay address and its query parameters (`room`, `role`, `device`, `token`, `name`), the TURN request (`room`, `role`, `key`), the heartbeat frames, the PeerJS ids and the messages read (`waiting`, `partner-ready`, `disconnect`, `relay`, close reasons `room-full` and `replaced`) are as in 0.2. A 0.3 client works with a 0.1 or 0.2 relay and the other way round.
- **No public name changed, so nothing is deprecated here.** No option, method, property or callback of 0.2 used a retired word (seat, claim, release, orphan, pair for bind, remote for a phone). "Seat" was only in comments and test names, where it now reads "player" or "this player's place in the room". The deprecated names are in `@usersfirst/rooms-relay` 0.2 (`seatDecision`, `SEAT_HOLD_MS`).
- Words that look retired and are not: `pairProof` is the relay's proof of the two players who rode together (wire field `pair`), not "pair a controller"; `onRemoteStream` and `_playRemoteAudio` are WebRTC's remote media stream, not a phone; `_releaseDirect` lets go of a peer connection.

## Tests

`node --test` in this folder (no install): the relay socket lifecycle (run against the relay alone and again with the P2P layer on top), the media gate, each option, the layers, and `wire.test.js`, which plays one fixed session and pins wire version 2: the address dialled (`role=second`), every frame sent and the TURN request.
