# Phone controllers in controller-core: a plan

**Status:** proposal, nothing built, except the names: lab #188 renamed the pad relay's wire to these words (that is protocol 3, deployed with Tandemonium's relay and Energy Blade together), so what this plan adds is protocol 4. Written for lab #140 as part of #176 step 5.
**Needs from the owner:** the answers at the end. Each has a recommended answer.

**Words.** As in `CONTROLLERS-AND-PLAYERS.md`: "phone as controller" is the feature, a "phone controller" is the thing, and in code it is a `Controller` whose kind is `phone`. This plan never says "remote", and never "seat" for a phone: since lab #188 the pad relay's wire uses the same words.

## The goal

A phone is a Controller in `@usersfirst/controller-core`, and is modelled like a DualSense: it is Available or Unavailable, and a PlayerControllerSlot can bind it to a player. A game that already reads players through the manager gets phones with no code of its own.

## What exists today

| Piece | Where | What it does |
|---|---|---|
| The pad relay | Tandemonium `worker/pad-relay.js`, deployed at `tandemonium-remote.housetandem.com` | One room per code. Roles `host` and `phone-controller-1`…`phone-controller-4`; any other role is refused. Phone frames (up to 64 bytes) go to the host with one byte in front that says which phone. JSON both ways. |
| The pad protocol | Tandemonium `js/phone-controller/pad-protocol.js`, `PAD_PROTOCOL = 3` | An 8-byte input frame (`0x50`: seq, tilt, pedals, navigation bits), `phone-controller-hello` from the phone and `hello` from the game, each with a version (each uses the lower), QR secret in the link's `#fragment`, a private key per phone after it joins. |
| The host side | Tandemonium `js/phone-controller/phone-pad-host.js`; lab `apps/overlay/src/js/blade-net.js` (`PhoneHost`) | Two separate copies. Each holds the room, opens places to the QR and tracks which phones are there. |
| A phone shaped like a controller | Tandemonium `js/phone-controller/phone-entry.js` (`PhoneEntry`, `PhonePool`) | A standard-mapping synthetic gamepad built from the phone's held buttons, `identity.kind: 'phone'`, written to mirror core's `HidEntry`. |
| Energy Blade | lab `apps/overlay` | Its own frame (`0x61`: yaw, pitch, lit, colour) on the same relay. Scanning the QR creates a player at once. |
| The rooms packages | lab `packages/rooms`, `packages/rooms-relay` | A room of two players, first and second (wire role strings `first` and `second` since rooms-relay 0.3), who send each other opaque bytes. No host, no phones. |

So the phone already behaves like a controller in one game, and the relay already carries a second game's frames unread. What is missing is one home for it, and the controller states.

## The Controller record for a phone

```js
{
  id: 'phone:4f9c…',            // see Identity
  kind: 'phone',
  identity: { name: 'Phone 2', shortName: 'Phone 2', glyphFamily: 'generic', swapAB: false },
  capabilities: {
    navigation: true,           // D-pad, OK, Back, Menu
    motion: true,               // false until the phone has motion permission
    touchPad: false,            // true when the phone page shows a touch pad
    buzz: true,                 // false on iPhone Safari, which has no vibrate
    screen: true,               // it can show its player's number, name and colour
  },
  available: true,
  gamepad: { mapping: 'standard', buttons: [17], axes: [4] },   // the synthetic pad
}
```

**Identity.** Core's identity is per unit. A phone has no serial number the page can read, so:

- From protocol 4: the phone page makes a random id once, keeps it in `localStorage`, and sends it in `hello`. The controller's `id` is `phone:<that id>`. The same phone is recognised after a reload, and in another room on the same site.
- With an older phone page (protocol 1 or 2): `id` is `phone:<room code>:<pad number>`. It is stable for the life of the room, because the phone's private key lets only that phone back onto its pad number.

The id is never a secret and never the key that lets a phone in.

**Navigation as a synthetic gamepad.** The same mapping Tandemonium's `PhoneEntry` uses, so every menu that reads a standard gamepad works: OK = button 0, Back = 1, D-pad = 12 to 15. Menu = 9 (Start) is new: Tandemonium reads the phone's pause bit by itself today. A game's own buttons (Tandemonium's two pedals) go on 6 and 7. A fresh press is a button that went down after the phone connected, as for any controller.

**Motion.** The phone sends its orientation; core gives it to the game in the form it already uses for a gyro controller (aim yaw and pitch, roll). Sensor fusion runs on the phone, which the browser has already done.

**Touch pad.** One finger, x and y from 0 to 1, and a "down" flag: the same shape as a DualSense touch pad point.

**Buzz.** `navigator.vibrate` on the phone, asked for by the game through the manager. A capability, because iPhone Safari has none.

**Own screen.** The one thing no other controller has. The manager tells the phone what to show about its player (number, name, colour, a short note such as "Watch the TV"); the game decides the rest of the phone page.

## Available and Unavailable, from relay events

A phone controller is Available or Unavailable, like every controller. The causes of Unavailable are for diagnostics (`controller.unavailableBecause`).

| The phone controller is | What the host has seen | Today's wire |
|---|---|---|
| Unavailable, `never-reported` | The relay says a phone connected and its secret was right. Nothing from the phone yet. | `{type:'phone-controller-joined', phoneController, via}` |
| **Available** | The phone's `phone-controller-hello`, or its first input frame. It stays Available while frames arrive; an idle phone still sends one every 500 ms. | `phone-controller-hello`, binary frames |
| Unavailable, `stopped-reporting` | The socket is still there, but no frame for 2 s (the heartbeat is lost), or the phone said its page is hidden. | nothing arrives; protocol 4 adds `{type:'hidden', hidden:true}` |
| Unavailable, `disconnected` | The relay says the socket closed; or the host's own relay socket has been down for 5 s. | `{type:'phone-controller-left', phoneController}` |

The detection time for a phone is 2 s (its heartbeat is 500 ms), not the manager's default of 4 s.

**A locked phone is an Unavailable controller.** It stops reporting first, then is disconnected when the browser closes its socket, which iOS does within seconds. A game treats both the same: the slot is kept for `unbindPlayerControllerSlotAfterUnavailableMs`, and then unbound. The next frame, or the phone connecting again with its own key (the same `id`), makes it Available, and a slot that still holds it plays on with no press.

**Leave** on the phone is not Unavailable. It unbinds the slot; the phone stays connected and Available.

A game can refuse a phone (`padFilter`; the game is full). That is the game's choice and not a controller state: the phone is still Available.

## Binding

**On a TV (a lobby).**

1. The lobby shows a QR. A phone that scans it connects and sends its `hello`: it is **Available**. It is listed with the other controllers. There is no player yet.
2. The phone shows **Join** (a motion game: "Point at the screen and press Join").
3. Join is the phone's OK button, so it reaches the manager as a fresh press on an Available controller that no slot holds. With `bindPlayerControllerSlotOnPress` on, that is `joinPlayerWithController(controller, { how: 'press' })`: the player and its slot are created and the slot is bound. Nothing here is special to phones.
4. For a motion game the Join frame carries the phone's orientation, and the game takes it as straight ahead in its `player-controller-slot-bound` handler.
5. The manager tells the phone what to show (its player's number, name and colour).
6. **Leave** on the phone is `unbindPlayerControllerSlot(slot, { reason: 'gesture' })`. The phone stays Available, with no slot.

**In a Discord Activity.**

1. The player exists first (the Discord user). They choose "Phone as controller" and get a QR or a link.
2. That link is for this player: the host opens one place to it and remembers which player asked.
3. When that phone connects and is Available, the game binds a slot of that player to it: `bindPlayerControllerSlot(player, controller, { how: 'qr' })`. No Join press is needed, because the scan was the player's choice.
4. This needs a player that exists with no slot: `mgr.addPlayer(…)` (controller-core 0.11). An Activity can also keep its own players, as Energy Blade does, with the same names for its own functions.

Both are "bind slot". The only differences are who made the player, and `how`.

## Which transport

**The pad relay, moved into the lab. Not the two-player room.**

- The two-player room (`RoomTransport`, `Room`) is the wrong shape: two equal players, each frame goes to the other. A phone-controller room has one host and several phones, phone frames go only to the host, and entry is by a secret from a QR.
- The pad relay is the right shape, is deployed, and already carries two games' frames.

Where it lives (question 1): inside the rooms packages, as their own modules, as #140 proposed.

| New module | Comes from |
|---|---|
| `@usersfirst/rooms/phone-controller-protocol` | `pad-protocol.js`, without Tandemonium's tilt and pedal fields |
| `@usersfirst/rooms/phone-controller-room` | the host side: one copy in place of `phone-pad-host.js` and `blade-net.js`'s `PhoneHost` |
| `@usersfirst/rooms/phone-controller` | the phone page's side: connect, send, show |
| `@usersfirst/rooms-relay/phone-controller-relay` | `pad-relay.js`, with Tandemonium's settings read from `env`, as `relay.js` was moved |

controller-core does not import the rooms package. It gets a small interface (below) that a phone-controller room fits, so core stays free of networking and is tested with a fake.

## What changes on the wire: protocol 4

Protocol 3 already has the rule that makes this safe: each side says `hello` with its version, each uses the lower, and a side that says nothing is version 1. Protocol 4 only **adds**. A protocol 3 phone page or game keeps working, with the older behaviour.

Added in 3:

| Message | Direction | For |
|---|---|---|
| `hello` gains `id` and `caps` (`{ nav, motion, touch, buzz, screen }`) | phone → host | identity and capabilities |
| `{type:'hidden', hidden: true or false}` | phone → host | Unavailable at once when the page is hidden, not after 2 s |
| `{type:'leave'}` | phone → host | the Leave tap: unbind the slot now, with no grace wait |
| `{type:'slot-bound', player: {number, name, color}, note}` | host → phone | what the phone's screen shows; replaces `{type:'phone-controller-label', …}` for a protocol 4 phone |
| `{type:'slot-unbound', reason}` | host → phone | back to the Join screen |
| `{type:'buzz', ms}` or `{type:'buzz', pattern: [...]}` | host → phone | buzz |
| input frame layout 1 (`0x51`), 16 bytes: seq, navigation bits, buttons, flags, yaw, pitch, roll (i16 each), touch x and y (u8 each), touch down | phone → host | navigation, motion and touch in one generic frame |
| `{type:'relay', v: 4}` | relay → host | says the relay knows protocol 4 |

Not changed in 4. Since lab #188 these are the model's words, so nothing is mapped at the edge:

| On the wire | What it is |
|---|---|
| `phoneController` in `phone-controller-joined`, `phone-controller-left`, `to-phone-controller`, `from-phone-controller`, `phone-controller-key`, and the byte in front of a frame | the phone controller's number in the room (1 to 4), which the room maps to a `Controller` |
| roles `host` and `phone-controller-1`…`phone-controller-4`, query `code`, `role`, `k`, path `/pad` | unchanged |
| `{type:'phone-controller-key', phoneController, qrKeyHash, phoneControllerKeyHash}` (the QR's key and the phone's own key for one number) | `givePhoneControllerKey()` |
| `{type:'phone-controller-label', phoneController, label, color}` to a protocol 3 phone | sent by the same function that sends `slot-bound` |

Layout 0 (`0x50`, Tandemonium's tilt and pedals) and Energy Blade's `0x61` stay valid: a game may keep its own frame. A phone sends layout 1 only to a host whose `hello` says 4.

The older names (`seat`, `pair`, `allow`, `pad-N`, `/remote/`) were renamed in lab #188, with the relay and both ends deployed together. See question 5.

## Names this adds

Following *How we name things*: nouns for things, verb plus the full noun for functions, noun plus past participle for events.

In `@usersfirst/controller-core`:

| Name | What it is |
|---|---|
| `mgr.addPhoneControllerRoom(room)`, `mgr.removePhoneControllerRoom(room)` | Start and stop listing a room's phones as controllers. `room` is anything with the interface below. |
| `mgr.controllers()` | Now includes phones: `kind: 'phone'`. |
| `mgr.buzzController(controller, pattern)` | Buzz one controller that can. Rumble for a pad, vibrate for a phone. |
| `mgr.buzzPlayer(player, pattern)` | Buzz every controller of the player that can. |
| `mgr.showOnControllerScreen(controller, { note })` | For a controller with `capabilities.screen`. The player's number, name and colour are sent by the manager when the slot is bound. |
| event `'controller-availability-changed'` | `{ controller, available, unavailableBecause }`. In controller-core 0.11; a phone sends it like any controller. |
| `how: 'qr'` | Already a value of `how`; first used here. |
| `reason: 'gesture'` | Already a value of `reason`: the player's own leave, so also the phone's Leave tap. |

The interface core needs from a room (and what a test fake implements):

| Name | What it is |
|---|---|
| `room.phoneControllers()` | The phones connected now: `{ id, padNumber, capabilities, available, unavailableBecause, gamepad, motion, touch }`. |
| events `'phone-controller-connected'`, `'phone-controller-disconnected'`, `'phone-controller-availability-changed'` | With the phone's record. |
| `room.sendToPhoneController(id, message)` | JSON to one phone. |

In `@usersfirst/rooms`:

| Name | What it is |
|---|---|
| `PhoneControllerRoom` | The host side: `openPhoneControllerRoom()`, `closePhoneControllerRoom()`, `phoneControllerLink(pageUrl)` (what the QR holds), `phoneControllerLinkForPlayer(pageUrl, player)` (the Discord case). |
| `PhoneController` | The phone page's side: `connectPhoneController(link)`, `sendPhoneControllerInput(input)`, `leavePhoneControllerRoom()`. |
| phone-side events `'phone-controller-slot-bound'`, `'phone-controller-slot-unbound'`, `'phone-controller-room-closed'`, `'phone-controller-buzzed'` | What the phone page listens for. |
| `PHONE_CONTROLLER_PROTOCOL` | 3. |

## Steps

Each is small, stands alone, and has its test. Steps 1 to 3 change no behaviour.

1. **Move the protocol.** `phone-controller-protocol` in `@usersfirst/rooms`: frame layout 0, `hello`, codes, secrets, links, copied from Tandemonium.
   *Test:* Tandemonium's `phone-pad.test.mjs` cases pass against it, and a frame encoded by one decodes with the other, byte for byte.
2. **Move the relay.** `phone-controller-relay` in `@usersfirst/rooms-relay`, settings from `env`.
   *Test:* Tandemonium's pad relay tests pass against it; a recorded session (every message, close code and stored record) is identical to the deployed relay's, as `relay-wire-unchanged.test.js` does for the two-player relay.
3. **One host side.** `PhoneControllerRoom`, keyed by the wire's `phoneController` number.
   *Test:* against a fake relay socket: open to the QR, a phone joins by QR and gets its own key, a reload comes back on the same pad number, a stranger with only the code is refused.
4. **Available or Unavailable.** The room works out each phone's `available` and `unavailableBecause` from relay events and frame timing.
   *Test:* fake clock: joined with no frame is Unavailable (`never-reported`); first frame Available; 2 s without one Unavailable (`stopped-reporting`); a frame Available; `phone-controller-left` Unavailable (`disconnected`); the relay socket down for 5 s makes every phone `gone`.
5. **Phones in the manager.** `addPhoneControllerRoom`, phones in `controllers()` with `kind: 'phone'`, the synthetic gamepad, and bind on press.
   *Test:* with a fake room: a phone that reports is Available; its OK press joins a player (`how: 'press'`); the slot of an Unavailable phone is kept for the game's time and then unbound; the same `id` returning goes back into its slot with no press; `padFilter` can refuse it.
6. **Protocol 4.** `id` and `caps` in `hello`, `hidden`, `leave`, `slot-bound`, `slot-unbound`, `buzz`, frame layout 1, the relay's `v: 4`.
   *Test:* every combination of protocol 3 and 4 phone, host and relay connects and plays; a protocol 3 phone never receives a protocol 4 message; layout 1 round-trips.
7. **Energy Blade on it.** Scan is available; "Point at the screen and press Join" binds and sets straight ahead (#176 step 4 expects this).
   *Test:* the blade's smoke with fake phones: four join by press, one locks and returns to the same player, a fifth is told the room is full.
8. **Tandemonium on it.** `PhoneEntry`, `PhonePool` and `phone-pad-host.js` are replaced by the lab's; its Worker entry deploys the lab relay.
   *Test:* Tandemonium's phone smokes, and an older Steam build's phone page (protocol 3) against the new relay.
9. **Discord Activities.** After #176 step 6: the player's own link, `how: 'qr'`.
   *Test:* per Activity: the player's phone binds to that player, and a second player's phone can't take it.

## Questions for the owner

1. **Where does the phone-controller code live?**
   Recommended: in `@usersfirst/rooms` and `@usersfirst/rooms-relay` as separate modules (the table above), not new packages. A game already vendors both, and the relay Worker is deployed the same way as the two-player one.
2. **Does scanning bind, or does it only make the phone available?**
   Recommended: on a TV it only makes the phone available, and Join binds, as agreed in #174. In Discord the scan binds, because the player asked for that link. A game's "Player 1, use your phone" button is the Discord case.
3. **Does core import the rooms package?**
   Recommended: no. Core takes any object with the small room interface. Core keeps no networking, and its tests need no socket.
4. **Does a game need to tell a hidden page from a closed socket?**
   Recommended: no. Both are an Unavailable controller and the slot is kept the same way; the cause (`stopped-reporting` or `disconnected`) is in `unavailableBecause` for diagnostics. It matches a switched-off Steam Controller, and lets a game say "Sam's phone is asleep" before it says "Sam's phone left". `CONTROLLERS-AND-PLAYERS.md` gets one line changed.
5. **Are `seat` and `pair` ever renamed on the pad wire?**
   Answered: yes, in lab #188 (protocol 3). Every deploy updates everyone during the playtest, so the relay, the game, the phone page and Energy Blade changed together.
6. **One generic input frame, or each game's own?**
   Recommended: both. Layout 1 covers navigation, motion and touch, so a new game needs no frame of its own. Tandemonium keeps layout 0 and Energy Blade may keep `0x61` until it moves.
7. **How many phones in one room?**
   Recommended: keep four for the move (the relay's `MAX_SEATS`), and make it a relay setting afterwards. The Activities' rooms hold many more sockets, and they come at step 9.
8. **What does a phone keep as its id, and for how long?**
   Recommended: a random id in `localStorage`, per site, never shown and never a secret. Clearing site data makes a new controller, which is correct. The House Tandem account is a separate thing and belongs to the player (#146).

   Future intent, not built and not part of these steps: a player may optionally sign in to a House Tandem account, and a phone controller that is signed in can carry that account to its player when it is Available and bound (the player gets the name, picture and progress). Signing in is never required: a phone with no account is a full controller, and its player plays the same. The phone's controller id stays separate from the account and is never used to sign anyone in. See `CONTROLLERS-AND-PLAYERS.md`, *Player*.
9. **Which relay do the lab's own apps dial?**
   Recommended: the deployed `tandemonium-remote.housetandem.com` until step 2 is deployed, then the same Worker under a House Tandem name, with the older name kept working.
