# @usersfirst/rooms-relay

The room relay for `@usersfirst/rooms`: a Cloudflare Worker and Durable Object. One Durable Object per room code holds the two players' WebSockets and forwards frames between them. Plain ESM, no build.

Lifted from Tandemonium's `worker/relay.js` (lab #137) with its behaviour unchanged. What was Tandemonium's own is read from `env`.

## What it does

- **Players.** A room has two players, one in each role (`captain`, `stoker`). A role's place in the room belongs to the first connection that enters in it: an account (a valid relay token) or, for a guest, the device it dialled from. While that player is connected, and for 10 minutes after it leaves, only that account or device may enter in that role again. Anyone else is told the room is full.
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

## Words, and what 0.2 deprecates (lab #176)

The relay uses the vocabulary of `docs/CONTROLLERS-AND-PLAYERS.md`. It knows **players** and the **role** each has in the room. It knows nothing about controllers. What 0.1 called a "seat" is a player's place in the room, in one role; its record is a `RoomPlayer`. "Pair" in "pair proof" means the two players who rode together, and stays.

**Nothing on the wire or in storage changed in 0.2.** A 0.1 client talks to a 0.2 relay and a 0.2 relay reads the rooms a 0.1 relay stored. The retired words that are stored are kept there and mapped at the edge:

| Stored (kept) | In JS from 0.2 | Mapped in |
|---|---|---|
| Durable Object storage key `seats` | `roomPlayers` | `Room._readRoomPlayers()`, `Room._writeRoomPlayers()` |
| field `releasedAt` on each role's record | `leftAt` on a `RoomPlayer` | `roomPlayersFromStorage()` (storage → JS), `roomPlayersToStorage()` (JS → storage) |

Unchanged, because none of them is a retired word: the query parameters (`room`, `role`, `device`, `token`, `name`, `key`), the path `/turn-credentials`, the message types (`waiting`, `partner-ready`, `disconnect`, `relay`, `room-full`) and their fields, the close codes and reasons (4009 `room-full`, 1000 `replaced`), the socket tags (`captain`, `stoker`), the storage key `meta`, and the pair proof's fields.

Older names, still exported and marked `@deprecated`. They are removed with the next major version:

| Older name | Use |
|---|---|
| `seatDecision(seat, open, who, now)` | `decideRoomPlayerEntry(roomPlayer, connected, who, now)`. The older one takes the record in its stored shape (`releasedAt`); the new one takes a `RoomPlayer` (`leftAt`). Same answers: `'owner'`, `'free'`, `'full'`. |
| `SEAT_HOLD_MS` (`./room-proof`) | `ROOM_PLAYER_HOLD_MS`, the same value |

The package's entry points (`.`, `./relay`, `./room-proof`) and the `Room` class are as before.

## Still to do (lab #137)

- More than two players in a room, and role names other than `captain` and `stoker`.
- Phone controllers in a room (lab #140, `docs/PHONE-CONTROLLER-PLAN.md`).
- SandHands and the Discord Activities deploying this instead of their own relays.

## Tests

`node --test` in this folder (no install): who may enter a room, room memory, close notices, each `env` setting, the older names beside the new ones, and `relay-wire-unchanged.test.js`, which plays one fixed room and compares every message, close code and stored record with what 0.1.2 produced (`test/fixtures/wire-0.1.2.json`).
