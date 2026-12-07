# Controllers and players

**Status:** the model and vocabulary for the lab and every House Tandem game (lab #174, refactor plan #176). The model is the first half of this page. controller-core 0.11, the UI kit 0.8 and the lab's apps follow it; *Where the code is today* says what matches and which older names remain.

## The model

Three entities. Only one of them has a state.

| Entity | What it is | State |
|---|---|---|
| **Controller** | One physical input device: a DualSense, a Steam Controller, any Gamepad API pad, a phone, keyboard and mouse. | **Available** or **Unavailable** |
| **Player** | A person taking part in the game. Score, colour, achievements and the House Tandem account belong to the player. | None. A player has zero or more PlayerControllerSlots. |
| **PlayerControllerSlot** | The binding of one controller to one player. | None. If it exists, that player and that controller are slotted together. |

- **A controller is Available** when it is connected and we are getting its reports. Otherwise it is Unavailable. This says nothing about players.
- **A PlayerControllerSlot exists** from the moment a controller is bound to a player until it is unbound. There is no empty slot. "Slotted" is not a state anything holds; it means a PlayerControllerSlot exists.
- **A player is just a player.** Whether a player can play right now is a question about its slots: does one of them hold an Available controller?

### The rules

- A controller is in **at most one** PlayerControllerSlot.
- A player has **zero or more** PlayerControllerSlots. Today that is zero or one; the player holds a list, so a player can later have a phone and a Bluetooth controller at once.
- A PlayerControllerSlot never changes its player or its controller. To change either, unbind it and bind a new one.
- A controller knows nothing about players. A player knows nothing about devices. Everything that connects them is the slot.
- **Games read input per player, never per controller.** A navigation press from any of the player's controllers counts. A continuous input (an aim, a swing, a steer) comes from the controller that moved last.
- **Feedback goes to the player's controllers that can do it:** rumble, light bar, phone buzz.

### The four cases

Controller state and slot existence are independent, because they belong to different entities.

| The controller is | A slot holds it | What that is |
|---|---|---|
| Available | no | Connected and listed, with no player. It doesn't play: its buttons and sticks are not game input, apart from the press that binds a slot. |
| Available | yes | Playing. |
| Unavailable | yes | Switched off, out of range or disconnected, and still bound. When it is Available again it plays for the same player, with no press. |
| Unavailable | no | Not usable, and not listed. |

## Controller: Available and Unavailable

**Available** means connected and reporting:

- A controller that reports continuously (the Steam Controller) is Available while reports arrive, and Unavailable after 4 seconds without one.
- A controller that reports only when something changes (most gamepads) is Available while it is connected. Lying still is not Unavailable.
- A phone controller is Available while its page is open and connected to the game.

**Unavailable** has three causes. They are a detail for diagnostics (`controller.unavailableBecause`), not three states, because a player and a game treat them the same:

| Cause | Meaning |
|---|---|
| `never-reported` | The device was found, but we have never heard from it. A Steam Puck exposes receiver interfaces that stay like this until a controller is switched on. |
| `stopped-reporting` | Still attached to the computer, but its reports stopped: switched off or asleep. Only controllers that report continuously can be caught this way. |
| `disconnected` | The browser told us the device is gone. |

### How a controller becomes Available

Any report from a connected controller makes it Available. A button press is a report, so a press always does it; it is not the only thing that does.

| It was | It becomes Available when |
|---|---|
| Not yet a controller (a Gamepad API pad the browser hasn't shown the page) | Its first button press. The browser hides a pad until then. |
| Unavailable, `never-reported` | Its first report. |
| Unavailable, `stopped-reporting` (switched off) | Its first report after it is switched on. A controller that reports continuously sends one without any press. |
| Unavailable, `disconnected` | It reconnects. A Gamepad API pad may again need a press before the browser shows it. |

**In the desktop app (Electron)** controllers are Available sooner. The app grants itself every WebHID device, so a known controller that is connected at start, or connected later, is read straight away with no pick and no press. A browser page can do that only for devices the person has picked before. The one thing neither can do without a click or press is ask for a device it has never been granted.

Becoming Available does not bind a slot. What happens next depends on the slot:

- **A slot still holds it:** it plays at once for the same player. No press is needed.
- **No slot holds it:** it is Available and listed. A fresh press binds a slot, and the press that made it Available counts as that press.

### Two timers

| Timer | Decides | Setting |
|---|---|---|
| **Detection** | An Available controller becomes Unavailable after this long without a report. Only for controllers that report continuously; a disconnect the browser reports is immediate. | `controllerUnavailableAfterMs` (4000) |
| **Slot kept** | A slot is unbound after its controller has been Unavailable this long. | `unbindPlayerControllerSlotAfterUnavailableMs` (see *PlayerControllerSlot*) |

During the detection time a controller may already be switched off and we can't know yet. That is not a third state: the controller is Available until we decide otherwise. A game that wants to react sooner reads `controller.msSinceLastReport` (for example, to dim a blade after half a second of nothing).

**Keyboard and mouse** are one kind of controller. They never report as disconnected, so they are always Available.

**Before a controller exists.** A device the browser hasn't shown us is not a controller yet: WebHID needs the person to pick the device once, and a Gamepad API pad appears only after its first button press. The interface asks for that with the word **connect** ("Connect a controller"). "Pair" is kept for real Bluetooth and Steam Puck radio pairing.

**Recognising the same controller.** A slot remembers its controller's identity, so the controller is recognised when it is Available again. A browser can't always tell two identical controllers apart (WebHID gives no serial number). So:

- A controller that was already there when the slot's controller went away is never taken for it. An identical controller nobody joined with stays Available with no slot.
- A controller that comes back goes back to its slot with no press only when it is the one controller of its model not in use: no other controller of that model is Available with no slot (WebHID or Gamepad API).
- When identical controllers like that are present, the returning controller presses a button to go back to its slot.

Two players with identical controllers that both drop could still come back swapped (the first to press takes the first waiting slot). This is a known limit and a rare case.

**"Active" is a different thing.** In a controller list, `active` and the "in use now" dot mean "has had input in the last second". An Available controller with no slot can be active.

## PlayerControllerSlot

A slot holds: its player, its controller, when it was bound, and how (`'press'`, `'qr'`, `'code'`).

**Bind slot** creates it: `bindPlayerControllerSlot(player, controller)`.

- A fresh button press on an Available controller that no slot holds binds a slot. In a lobby that press makes a new player first ("first to press").
- A navigator screen, a QR scan or the game can bind a slot from code.

**Unbind slot** removes it: `unbindPlayerControllerSlot(slot)`. Four things do that:

- **The player:** the leave gesture (hold the PS button for 2 s), or Leave on a phone. After a deliberate leave a short cooldown (1.5 s) stops the press still held on that controller from binding a new slot. Only that controller waits; another controller's press binds a slot at once. There is no cooldown when the game or the time unbinds a slot (a controller that went Unavailable isn't holding a button).
- **The game.**
- **Time:** the slot's controller has been Unavailable for longer than the game allows (next section).
- **A duplicate:** the slot turned out to hold Steam's copy of a controller that already has a slot.

### How long a slot outlasts an Unavailable controller

One setting: `unbindPlayerControllerSlotAfterUnavailableMs`.

| Value | Effect | Use |
|---|---|---|
| `0` | The slot is unbound as soon as its controller is Unavailable. | A lobby: the place is free for the next press. |
| A duration | The slot is kept that long. If the controller is Available again in time, it plays on. If not, the slot is unbound. | The lab's apps keep a slot for 30 s (one shared value, `UNAVAILABLE_SLOT_KEPT_MS`): Energy Blade, for a phone and for any other controller; the player navigator, whose position says "Reconnecting…" meanwhile; and the multi overlay, whose panel says Unavailable. |
| `Infinity` | The slot is kept until the player or the game unbinds it. | Mid-game: pause and wait. |

A controller that becomes Available after its slot was unbound is Available with no slot. It needs a press to bind a new one.

### Position belongs to the game

The lab has slots and nothing more. A **position** (Captain and Stoker in Tandemonium, a place in the row in Energy Blade) is the game's own attribute of its own entities. The lab doesn't store it or know what it means.

- A controller list says "slots" and SLOTTED by default ("2 of 4 slots taken"). A game with positions passes its own labels to the list ("2 of 2 seats taken", SEATED, "Captain").
- How many slots can exist is a limit the game sets (`maxPlayerControllerSlots`). There are no empty slots waiting.

## Player

A player has an id, a number, a name, a colour, a score, achievements, optionally a House Tandem account (lab #146), and its list of PlayerControllerSlots.

- **A player with no slots** is a player with no controller. This is what lets someone swap controllers and keep their score, and it is the normal start in a Discord Activity, where the player (the Discord user) exists before any controller is bound.
- **When a player is removed** is the game's decision: when its last slot is unbound (a lobby today), after a wait, or never until the round ends (so its score stays on the results).

**Future intent, not built: an optional House Tandem account.** A player may sign in to a House Tandem account (lab #146), and only if they want to: signing in is never required to play. A phone controller that is signed in can carry that account to its player: when the phone is Available and bound to a player, the player takes the phone's account (its name, picture and progress). The account belongs to the player, never to the controller; the phone only brings it. Nothing in core or the apps does this yet.

## How the three move together

| What happens | Controller | PlayerControllerSlot | Player |
|---|---|---|---|
| A controller is connected | Available | none | none |
| It presses a button in the lobby | Available | created | created |
| It is switched off mid-game | Unavailable | kept | still there |
| It comes back in time | Available | the same slot | the same player, no press |
| It doesn't come back in time | Unavailable | unbound | kept or removed, as the game decides |
| The player holds the leave gesture | Available | unbound | kept or removed, as the game decides |

## How games use it

| Game phase | A press binds a slot | `unbindPlayerControllerSlotAfterUnavailableMs` |
|---|---|---|
| **Lobby** | Yes. Or no, if a navigator screen binds slots itself. | `0`, or a short duration so a controller that drops out keeps its player (the lab's player navigator: 30 s) |
| **Playing** | No, unless the game allows drop-in. | `Infinity` or a duration; pause while a player has no Available controller. |
| **Results** | No. | As in Playing. |

A game can also refuse a controller it can't use (`padFilter`). That is the game's choice and not a controller state: the controller is still Available.

## Phones are controllers

**Words.** "Phone as controller" is the feature a player chooses, so it is what buttons and headings say (hyphenated only before a noun: "the phone-as-controller page"). "Phone controller" is the thing once it exists, so it is what status and lists say ("Phone controller connected"). We don't say "remote". In code it is a Controller whose kind is `phone`.

A phone is a controller like any other: a standard-mapping synthetic gamepad (D-pad, OK, Back, Menu) plus what else it can do (motion, touch pad, buzz, a screen of its own). See lab #140 and `docs/PHONE-CONTROLLER-PLAN.md`.

| The phone | Controller | PlayerControllerSlot |
|---|---|---|
| Scans the QR and connects | Available | none |
| Presses **Join** (for a motion game: "Point at the screen and press Join", which also sets straight ahead) | Available | created |
| Locks, or loses its connection | Unavailable | kept, for as long as the game allows |
| Comes back in time | Available | the same slot, the same player |
| Taps **Leave** | Available | unbound |

On a TV, **Join** makes the player and binds its slot in one step. In a Discord Activity the player exists first, and their phone binds a slot on that player. Both are "bind slot".

## How we name things

| What it is | Part of speech | Examples |
|---|---|---|
| An entity: a thing we create, store and list | A **noun**, long enough to carry its context | `Player`, `Controller`, `PlayerControllerSlot` |
| A state an entity holds | An **adjective** pair | a controller is `available` or not |
| A function that changes something | A **verb + the full noun** | `bindPlayerControllerSlot`, `unbindPlayerControllerSlot` |
| An event (it has happened) | The noun + a **past participle** | `player-controller-slot-bound` |
| A yes/no check | An **adjective**, or `is…` | `controller.available` |

- **Each state belongs to exactly one entity.** If a word seems to describe two entities at once, it is not a state. "Slotted" is the example: it is the existence of a third entity.
- **Don't add a concept that the three entities already answer.** "Is this player playing?" is a question about slots and controllers, not a new player state.
- **An event is never a state.**

### Names in the API

| Name | What it does |
|---|---|
| `controller.available` | `true` or `false`. |
| `controller.msSinceLastReport` | Time since its last report. |
| `controller.unavailableBecause` | `'never-reported'`, `'stopped-reporting'`, `'disconnected'`, or `null` while Available. |
| `mgr.controllers()` | Every Available controller, and every Unavailable one a slot holds. |
| `mgr.players` | The players. Each has `playerControllerSlots`. |
| `mgr.playerControllerSlots` | Every slot that exists. Each has `player`, `controller`, `how`, `boundAt`. |
| `mgr.bindPlayerControllerSlot(player, controller, { how })` | Creates the slot and returns it. Refused when the controller is already in a slot, or the game's limit is reached. |
| `mgr.unbindPlayerControllerSlot(slot, { reason, cooldown })` | Removes the slot. The `reason` in the event: `'gesture'` or `'left'` (the player), `'unavailable'` (time), `'duplicate'`, `'game'` (the default from code). Only `'gesture'` and `'left'` arm the 1.5 s cooldown; `cooldown: true` or `false` overrides that. |
| `mgr.joinPlayerWithController(controller, { how })` | The lobby's one step: makes a player and binds its slot. Returns the player. |
| `mgr.addPlayer(…)`, `mgr.removePlayer(player)` | For a game that makes players itself (a Discord Activity). Removing a player unbinds its slots. |
| `mgr.removePlayerWhenLastPlayerControllerSlotUnbound` | Setting: `true` (a lobby, the default) or `false` (the game removes players itself). |
| `mgr.playerControllerSlotOf(controller)` | The slot that holds it, or `null`. |
| `mgr.bindPlayerControllerSlotOnPress` | Setting: does a fresh press bind a slot? |
| `mgr.controllerUnavailableAfterMs` | Setting: the detection time. |
| `mgr.unbindPlayerControllerSlotAfterUnavailableMs` | Setting: how long a slot is kept. `0`, a duration or `Infinity`. |
| `mgr.maxPlayerControllerSlots` | Setting: the game's limit. |
| event `'player-controller-slot-bound'` | `{ slot }` |
| event `'player-controller-slot-unbound'` | `{ slot, reason }` |
| event `'controller-availability-changed'` | `{ controller, available, unavailableBecause }` |

Events are heard with `mgr.on((type, data) => …)` or `mgr.on(type, fn)`.

## Where the code is today

controller-core 0.11, the UI kit 0.8 and the lab's own apps follow the model (lab #176 step 6).

**What matches**

| The model | The code |
|---|---|
| A controller is Available or Unavailable | `controller.available`, `controller.unavailableBecause`, `controller.msSinceLastReport`. The event `'controller-availability-changed'`. |
| A PlayerControllerSlot exists only while bound | `mgr.playerControllerSlots` lists the slots that exist. `bindPlayerControllerSlot(player, controller)` returns a new one; after `unbindPlayerControllerSlot(slot)` it is in no list and `slot.exists` is `false`. A slot has `player`, `controller`, `how`, `boundAt` and no state. |
| A player has slots and no state | `mgr.players`, `player.playerControllerSlots`, `mgr.addPlayer`, `mgr.removePlayer`. A player can have no slot, or more than one. |
| Two timers | `controllerUnavailableAfterMs` (4000) and `unbindPlayerControllerSlotAfterUnavailableMs` (`0`, a duration or `Infinity`), for both `stopped-reporting` and `disconnected`. |
| The game sets the limit | `maxPlayerControllerSlots`. |
| Position belongs to the game | Core stores none. `<uf-controller-roster>` says "slots" and SLOTTED, and takes a game's words in `labels`. `<uf-player-controller position="…">` prints the game's word. |
| Events carry `{ slot }` | `mgr.on(…)`: `'player-controller-slot-bound'` `{ slot }`, `'player-controller-slot-unbound'` `{ slot, reason }`. |
| Apps | The multi overlay, the player navigator and Energy Blade use only these names. Energy Blade's own players (`blade-players.js`) have the same shape. All three keep a slot for 30 s after its controller became Unavailable, then unbind it (`apps/overlay/src/js/slot-grace.js`). |

**Details the model doesn't say**

- After a disconnect, the browser gives a returning device a new handle, so `slot.controller` is a new record for the same physical controller. The slot and the player are the same objects.
- `slot.id` is the id of the place the manager keeps the slot in (`P1`…). A later slot can have the same id; the older API finds a slot by it.
- `mgr.controllers()` leaves out a pad the game refused (`padFilter`), though that pad is Available.
- A slot whose controller is disconnected is a row of `controllerRoster()` only with `{ includeUnavailable: true }`, so the rows older callers get did not change.
- When `unbindPlayerControllerSlotAfterUnavailableMs` is not set (`null`, the default), the manager behaves as 0.9 did: `releaseSilentSeats` decides for a controller that stopped reporting, and a disconnected controller's slot is kept. Tandemonium runs this way today.

**Older names that still work**

They behave as they did in 0.9, with no console warning, and are removed at the end of #176, when Tandemonium has moved off them:

- `Slot`, `mgr.slots`, `mgr.getSlot(id)`, `slot.state` (`'empty'`, `'claimed'`, `'orphan'`), `slot.connected`, `slot.unit`, `slot.releaseReason`.
- `claimUnitForSlot`, `claimPadForSlot`, `claimHidDeviceForSlot`, `claimFirstAvailable`, `releaseSlotToPool`, `autoClaimSuspended`, `releaseSilentSeats`, `slotIds`, `silentAfterMs`.
- The events `'claimed'`, `'released'`, `'orphaned'`, `'presence'` on a slot's own listeners, and `ingestFrame()`'s `{ claimed, released, why }` with `'silent'` and `'twin'`.
- "Unit" for a controller (`mgr.units()`, `mgr.allUnits()`, `unitForSlot`), and `unit.presence` (`'discovered'`, `'present'`, `'silent'`, `'gone'`). Available is `presence === 'present'`; the other three are the causes of Unavailable.
- In roster rows: `state` (`'connected'`, `'joined'`, `'seated'`, `'ready'`), `seat`, and the option `seatOf`.
- In the UI kit: `<uf-seat seat="…">` and `team.seats()`.

`'rebound'` on a slot means it moved from Steam's XInput copy of a controller onto the controller's own WebHID source. It is not an older name.

The names 0.10 added for an earlier draft of this page are deprecated aliases onto the model, removed in step 8 of #176: `slot.bound`, `slot.binding`, `player.participation`, `mgr.controllerAvailability()`, `mgr.isControllerAvailable()`, `unbindPlayerControllerSlotWhenSilent`, and the slot events `'-disconnected'` and `'-reconnected'` (see the core README, *Changed in 0.11.0*). Three 0.10 meanings could not be kept: `Slot` and `PlayerControllerSlot` are different classes, `mgr.playerControllerSlots` lists only slots that exist, and the unbound reason for a controller that stopped reporting is `'unavailable'`. The roster field `availability` is gone.

## Words we don't use

- **Seat.** Not in the lab. A game may use it as its own position word; Tandemonium does, for places on the bike. The element is `<uf-player-controller>`; `<uf-seat>` is its older name.
- **Slot** on its own, **PlayerController** on its own (in Unreal that is the player's agent object). Say `PlayerControllerSlot`.
- **Slotted** as a controller state, **participation**, **presence**, **latent**, **discovered**, **silent**, **gone**, **orphan**, **claimed**, **released**, **active** (for "in a slot").
- **Remote** for a phone controller. **Hook up** and **plug in** for connecting a controller.

## Related

- `docs/controller-units.md`: how one physical controller is recognised across WebHID, the Gamepad API and Steam, in today's code
- `docs/PHONE-CONTROLLER-PLAN.md` (lab #177): phones as controllers
- lab #140 phones as a controller source, #101 the navigator screen, #137 shared rooms, #146 identity, #174 games site and TV play, #176 the refactor
