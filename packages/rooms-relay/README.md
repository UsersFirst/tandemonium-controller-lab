# @usersfirst/rooms-relay

The room relay for `@usersfirst/rooms`: a Cloudflare Worker and Durable Object. One Durable Object per room code holds the two players' WebSockets and forwards frames between them. Plain ESM, no build.

Lifted from Tandemonium's `worker/relay.js` (lab #137) with its behaviour unchanged. What was Tandemonium's own is read from `env`.

## What it does

- **Players.** A room has two players, first and second, one in each role (`first`, `second` on the wire: `src/wire-roles.js`, see *Wire version 2*). A role's place in the room belongs to the first connection that enters in it: an account (a valid relay token) or, for a guest, the device it dialled from. While that player is connected, and for 10 minutes after it leaves, only that account or device may enter in that role again. Anyone else is told the room is full.
- **Frames.** Binary frames from one player go to the other, unread.
- **Control messages** (JSON) to the client: `waiting` (with what the room remembers), `partner-ready` (with the partner's name, a pair proof and the room's P2P key), `disconnect`.
- **Pair proof** (`room-proof.js`): with both players here the room signs who rode, for a game's score posts.
- **TURN credentials** (`/turn-credentials`): only for a player in the room while both players are here; they last an hour.
- **Limits per socket**: frames up to 64 KB and 240 messages a second (burst 480). Text frames are forwarded only as `{type:'relay', data:[bytes]}`, so a player can't send the relay's own control frames. The room's expiry is refreshed at most once a minute.
- **Room memory.** When it was last used and when each role's player was last there, for a week.

## Deploy it from a game

The game's Worker entry exports the Durable Object class under the name its `wrangler.toml` already uses, and passes its settings:

```js
// worker/relay.js
import relay, { Room } from '@usersfirst/rooms-relay';

const SETTINGS = {
  ROOM_BINDING: 'GAME_ROOM',
  ROOM_CODE_PATTERN: '^GAME-[A-Z0-9]{4}$',
  ALLOWED_ORIGINS: 'https://game.example',
  RELAY_NAME: 'Game',
};

export class GameRoom extends Room {}
export default {
  fetch(request, env, ctx) {
    const e = Object.create(env);                       // wrangler vars win over these defaults
    for (const k of Object.keys(SETTINGS)) if (env[k] === undefined) e[k] = SETTINGS[k];
    return relay.fetch(request, e, ctx);
  },
};
```

## env

| Name | What |
|---|---|
| `ROOM_BINDING` | name of the Durable Object binding (default `ROOM`) |
| `ROOM_CODE_PATTERN` | a regular expression's source for the room codes accepted (default: 4 to 16 of A-Z, 0-9 and `-`) |
| `ALLOWED_ORIGINS` | comma-separated CORS origins; the first is the fallback. `localhost` and `127.0.0.1` are always allowed |
| `RELAY_NAME` | the word in the health line (`<name> Relay OK`) |
| `RELAY_SECRET` | signs relay tokens, guest keys and pair proofs (a secret) |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | Cloudflare TURN |
| `ANALYTICS` | optional Analytics Engine dataset |
| `RELAY_IP_LIMITER` | optional rate-limit binding, per IP |

## Changed in 0.3.1

- Fixed (lab #185): when a player came back to its place in the room without a `name` (a reconnect), the partner's `partner-ready` said `"name": null` although the room had kept the name. The relay now sends the kept name. A new player who takes a role with no name is still `null`: it is never given the name of the player before.
- The wire's shape is the same (the fields of `partner-ready` and their order); one value differs. The 0.3.0 recording has that `null` in one message, and `relay-wire.test.js` names that one value as the only difference from it. The recording is untouched.

## Wire version 2 (0.3)

The two role strings changed from wire version 1's to `first` and `second`: the room's first player (order 0, opens the room) and second player (order 1, dials it), the lab's words for a player's order (`docs/CONTROLLERS-AND-PLAYERS.md`). They are the constants in `src/wire-roles.js`, the one place they are written.

- **Why these strings:** they are the lab's own words for order 0 and 1, lower case like the other wire words (`waiting`, `partner-ready`), name no game, and say which side dials (`second`). Every place a role travels or is stored uses them: the `role` query parameter (relay and TURN), the socket tags, the stored record's keys (`seats` and `meta.seen`), the PeerJS peer ids, `partner-ready`'s `role`, a relay token's `role`, and the pair proof's two fields.
- **Not compatible with wire version 1** (rooms-relay ≤ 0.2, rooms ≤ 0.3). The relay, every client, and anything that issues relay tokens or reads pair proofs must deploy together; we are in playtest, so every player gets the new game at that deploy.
- **Stored rooms:** a room's record lives at most 30 minutes after its last use. An entry stored under a wire-version-1 role is not read (`roomPlayersFromStorage()` and the room record keep only the two wire roles and `p2p`) and is dropped at the next write. At worst a player who was in a room before the deploy is not held for 10 minutes and its name is not shown in "waiting".
- **Proofs and tokens:** a pair proof signed before the deploy names the old fields, so `partnerFromProof` returns null for it (a ride posted across the deploy has no partner). A relay token signed with an old role is refused as a mismatch; the client asks for a new one, as on any token refusal.
- `orderOfWireRole(role)` / `wireRoleOfOrder(order)` map a role to its order and back.

## Words, and what 0.2 deprecates (lab #176)

The relay uses the vocabulary of `docs/CONTROLLERS-AND-PLAYERS.md`. It knows **players** and the **role** each has in the room. It knows nothing about controllers. What 0.1 called a "seat" is a player's place in the room, in one role; its record is a `RoomPlayer`. "Pair" in "pair proof" means the two players who rode together, and stays.

**Nothing on the wire or in storage changed in 0.2** (0.3 then changed the role strings: *Wire version 2*). A 0.1 client talks to a 0.2 relay and a 0.2 relay reads the rooms a 0.1 relay stored. The retired words that are stored are kept there and mapped at the edge:

| Stored (kept) | In JS from 0.2 | Mapped in |
|---|---|---|
| Durable Object storage key `seats` | `roomPlayers` | `Room._readRoomPlayers()`, `Room._writeRoomPlayers()` |
| field `releasedAt` on each role's record | `leftAt` on a `RoomPlayer` | `roomPlayersFromStorage()` (storage → JS), `roomPlayersToStorage()` (JS → storage) |

Unchanged, because none of them is a retired word: the query parameters (`room`, `role`, `device`, `token`, `name`, `key`), the path `/turn-credentials`, the message types (`waiting`, `partner-ready`, `disconnect`, `relay`, `room-full`) and their fields, the close codes and reasons (4009 `room-full`, 1000 `replaced`), the storage key `meta`, and the pair proof's other fields.

Older names, removed in 1.0.0 (lab #176 step 8):

| Removed | Use |
|---|---|
| `seatDecision(seat, open, who, now)` | `decideRoomPlayerEntry(roomPlayer, connected, who, now)`. It takes a `RoomPlayer` (`leftAt`), not the stored record (`releasedAt`); `roomPlayersFromStorage()` maps one to the other. Same answers: `'owner'`, `'free'`, `'full'`. |
| `SEAT_HOLD_MS` (`./room-proof`) | `ROOM_PLAYER_HOLD_MS`, the same value |

1.0.0 changes nothing else: the wire (version 2), the stored records and the Worker's behaviour are those of 0.3.1.

The package's entry points (`.`, `./relay`, `./room-proof`) and the `Room` class are as before.

## Still to do (lab #137)

- More than two players in a room, and wire role strings other than the two in `src/wire-roles.js`.
- Phone controllers in a room (lab #140, `docs/PHONE-CONTROLLER-PLAN.md`).
- SandHands and the Discord Activities deploying this instead of their own relays.

## Tests

`node --test` in this folder (no install): who may enter a room, room memory, close notices, each `env` setting, that the older names are gone, and `relay-wire.test.js`, which plays one fixed room and pins wire version 2: every message, close code, socket tag and stored record against `test/fixtures/wire-0.3.0.json` (recorded once from 0.3.0; never re-record it to make a test pass; the one value 0.3.1 corrects is named in the test), the role strings, and that an entry under another role is not read.
