# Controllers and players

**Status:** the model and vocabulary for the lab and every House Tandem game (lab #174, refactor plan #176). The model is the first half of this page. controller-core does not match it yet in every detail; *Where the code is today* says where.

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

**Recognising the same controller.** A slot remembers its controller's identity, so the controller is recognised when it is Available again. A browser can't always tell two identical controllers apart (WebHID gives no serial number). When it can't, the first of them to return takes the first waiting slot, so two players with identical controllers that both drop could come back swapped. This is a known limit and a rare case.

**"Active" is a different thing.** In a controller list, `active` and the "in use now" dot mean "has had input in the last second". An Available controller with no slot can be active.

## PlayerControllerSlot

A slot holds: its player, its controller, when it was bound, and how (`'press'`, `'qr'`, `'code'`).

**Bind slot** creates it: `bindPlayerControllerSlot(player, controller)`.

- A fresh button press on an Available controller that no slot holds binds a slot. In a lobby that press makes a new player first ("first to press").
- A navigator screen, a QR scan or the game can bind a slot from code.

**Unbind slot** removes it: `unbindPlayerControllerSlot(slot)`. Four things do that:

- **The player:** the leave gesture (hold the PS button for 2 s), or Leave on a phone. After the gesture a short cooldown (1.5 s) stops the held press from binding a new slot.
- **The game.**
- **Time:** the slot's controller has been Unavailable for longer than the game allows (next section).
- **A duplicate:** the slot turned out to hold Steam's copy of a controller that already has a slot.

### How long a slot outlasts an Unavailable controller

One setting: `unbindPlayerControllerSlotAfterUnavailableMs`.

| Value | Effect | Use |
|---|---|---|
| `0` | The slot is unbound as soon as its controller is Unavailable. | A lobby: the place is free for the next press. |
| A duration | The slot is kept that long. If the controller is Available again in time, it plays on. If not, the slot is unbound. | Energy Blade keeps a phone's slot for 30 s. |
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
| **Lobby** | Yes. Or no, if a navigator screen binds slots itself. | `0` |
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

### Names in the target API

| Name | What it does |
|---|---|
| `controller.available` | `true` or `false`. |
| `controller.msSinceLastReport` | Time since its last report. |
| `controller.unavailableBecause` | `'never-reported'`, `'stopped-reporting'`, `'disconnected'`, or `null` while Available. |
| `mgr.controllers()` | Every Available controller, and every Unavailable one a slot holds. |
| `mgr.players` | The players. Each has `playerControllerSlots`. |
| `mgr.playerControllerSlots` | Every slot that exists. Each has `player`, `controller`, `how`, `boundAt`. |
| `mgr.bindPlayerControllerSlot(player, controller, { how })` | Creates the slot and returns it. Refused when the controller is already in a slot, or the game's limit is reached. |
| `mgr.unbindPlayerControllerSlot(slot, { reason })` | Removes the slot. `reason`: `'gesture'`, `'unavailable'`, `'left'`, `'duplicate'`, `'game'`. |
| `mgr.joinPlayerWithController(controller, { how })` | The lobby's one step: makes a player and binds its slot. Returns the player. |
| `mgr.addPlayer(…)`, `mgr.removePlayer(player)` | For a game that makes players itself (a Discord Activity). |
| `mgr.playerControllerSlotOf(controller)` | The slot that holds it, or `null`. |
| `mgr.bindPlayerControllerSlotOnPress` | Setting: does a fresh press bind a slot? |
| `mgr.controllerUnavailableAfterMs` | Setting: the detection time. |
| `mgr.unbindPlayerControllerSlotAfterUnavailableMs` | Setting: how long a slot is kept. |
| `mgr.maxPlayerControllerSlots` | Setting: the game's limit. |
| event `'player-controller-slot-bound'` | `{ slot }` |
| event `'player-controller-slot-unbound'` | `{ slot, reason }` |
| event `'controller-availability-changed'` | `{ controller, available, unavailableBecause }` |

## Where the code is today

controller-core 0.10 (on `main`) was written to an earlier draft of this page. It works, and it differs from the model in these ways. Bringing it into line is part of lab #176.

| The model | controller-core 0.10 |
|---|---|
| A PlayerControllerSlot exists only while bound | The manager pre-makes slots (`P1`…`P16`); `mgr.playerControllerSlots` lists them all, bound or not. `slot.bound` says which. |
| `bindPlayerControllerSlot(player, controller)` creates the slot | `bindPlayerControllerSlot(slot, controller)` fills a pre-made one, and makes the player. |
| A player can have zero slots | The player is made when its slot is bound and removed when it is unbound. |
| The player has no state | `player.participation` (`joined`, `waiting`, `left`). To be removed. |
| `controller.available` | `controller.presence` (`discovered`, `present`, `silent`, `gone`) and `mgr.controllerAvailability(controller)` (`unavailable`, `available`, `slotted`). Available is `presence === 'present'`; the other three are the causes of Unavailable. |
| One time setting | A yes/no: `unbindPlayerControllerSlotWhenSilent`. A disconnected controller's slot is always kept. |
| `controllerUnavailableAfterMs` | `silentAfterMs` (4000). |
| Events carry `{ slot }` | Slot events `'player-controller-slot-bound'`, `'-unbound'`, `'-disconnected'`, `'-reconnected'` on each slot's own listeners. |

Older names that still work, and are removed at the end of #176: `Slot`, `slot.state` (`'empty'`, `'claimed'`, `'orphan'`), `claimUnitForSlot`, `claimPadForSlot`, `claimHidDeviceForSlot`, `claimFirstAvailable`, `releaseSlotToPool`, `autoClaimSuspended`, `releaseSilentSeats`, the events `'claimed'`, `'released'`, `'orphaned'`, `'presence'`, and "unit" for a controller (`mgr.units()`). `'rebound'` on a slot means it moved from Steam's XInput copy of a controller onto the controller's own WebHID source.

## Words we don't use

- **Seat.** Not in the lab. A game may use it as its own position word; Tandemonium does, for places on the bike. `<uf-seat>` becomes `<uf-player-controller>` (lab #176).
- **Slot** on its own, **PlayerController** on its own (in Unreal that is the player's agent object). Say `PlayerControllerSlot`.
- **Slotted** as a controller state, **participation**, **presence**, **latent**, **discovered**, **silent**, **gone**, **orphan**, **claimed**, **released**, **active** (for "in a slot").
- **Remote** for a phone controller. **Hook up** and **plug in** for connecting a controller.

## Related

- `docs/controller-units.md`: how one physical controller is recognised across WebHID, the Gamepad API and Steam, in today's code
- `docs/PHONE-CONTROLLER-PLAN.md` (lab #177): phones as controllers
- lab #140 phones as a controller source, #101 the navigator screen, #137 shared rooms, #146 identity, #174 games site and TV play, #176 the refactor
