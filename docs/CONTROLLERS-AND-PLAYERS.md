# Controllers and players

**Status:** the vocabulary and design for the lab and every House Tandem game (lab #174). It defines three entities, the state each one holds, and the names new code uses. controller-core has these names from 0.10; *Older names in the code* lists the ones it had before, which still work.

## How we name things

| What it is | Part of speech | Examples |
|---|---|---|
| A thing we create, store and list (an entity) | A **noun**, long enough to carry its context | `Player`, `Controller`, `PlayerControllerSlot` |
| State an entity holds, that we inspect or keep | A **noun** | a controller's **presence** and **availability**, a slot's **binding**, a player's **participation** |
| A value of that state | An **adjective** | presence is `discovered`, `present`, `silent` or `gone`; availability is `unavailable`, `available` or `slotted` |
| A function that changes state | A **verb + the full noun** | `bindPlayerControllerSlot`, `unbindPlayerControllerSlot` |
| An event (it has happened) | The noun + a **past participle** | `player-controller-slot-bound` |
| A yes/no check | An **adjective**, or `is…` | `slot.connected`, `isControllerAvailable(controller)` |

Two consequences:

- **Each state belongs to exactly one entity.** A state may be worked out from other state (a controller's availability, a player's participation), but it still has one owner and one name.
- **An event is never a state.** "Released" is something that happened to a slot, so it is an event with a reason, not a state a controller is in.

## The three entities

| Entity | What it is | State it holds |
|---|---|---|
| **Controller** | One physical input device: a DualSense, a Steam Controller, any Gamepad API pad, a phone, keyboard and mouse. | Its identity, its capabilities (buttons, navigation, motion, touch, rumble, a screen), its **presence** and its **availability**. |
| **Player** | A person taking part in the game. What games count, score and show. | Number, name, colour, score, achievements, a House Tandem account when one is available, its **participation**, and its list of PlayerControllerSlots. |
| **PlayerControllerSlot** | One controller's place on a player. | Its player, and its **binding**: which controller is in it, since when, and how it got there. |

The rules:

- A player has **one or more** PlayerControllerSlots. Today every player has exactly one, but the player holds a **list**, so a player can later have a phone and a Bluetooth controller at once.
- A PlayerControllerSlot belongs to one player for its whole life, and holds **at most one** controller.
- A controller is in **at most one** PlayerControllerSlot.
- **A controller knows nothing about players, and a player knows nothing about devices.** Everything that connects them is on the slot.
- **Games read input per player, never per controller.** A navigation press from any of the player's controllers counts. A continuous input (an aim, a swing, a steer) comes from the controller that moved last.
- **Feedback goes to the player's controllers that can do it:** rumble, light bar, phone buzz.
- **Score, colour, achievements and the account belong to the player.** Swapping, losing or adding a controller keeps them.

## Controller: presence

A controller's presence is what we know about the device itself. It says nothing about players.

```
               first report                 no report for a while
 discovered ─────────────────▶ present ───────────────────────────▶ silent
                                  ▲                                    │
                                  └──────────── next report ◀──────────┘
 any ── disconnected ──▶ gone
```

| Presence | Meaning |
|---|---|
| **Discovered** | We have found the device and it is connected, but we have never heard from it. It may never report: a Steam Puck exposes receiver interfaces that stay empty until a controller is switched on. Not listed, can't be bound. |
| **Present** | Connected and reporting. Its sensor fusion already runs, so a slot can be bound to it at once. |
| **Silent** | Still connected, but it has stopped reporting: switched off. Only controllers that report continuously (the Steam Controller) can be told apart this way; for the rest, "off" arrives as "gone". |
| **Gone** | Disconnected. It leaves the controller list. A slot binding to it keeps its identity, so the same controller is recognised when it returns. |

**Before a controller exists.** A device the browser hasn't shown us is not a controller yet, so it has no presence: WebHID needs the person to pick the device once, and a Gamepad API pad appears only after its first button press. The UI's job there is to ask for that pick or press.

### Controller: availability

A controller's second state says whether a player can take it. It is worked out from the controller's presence and whether it is in a PlayerControllerSlot, so nothing stores it twice, but it has a name and values like any other state: `mgr.controllerAvailability(controller)`.

| Availability | Means | Listed? | Plays? |
|---|---|---|---|
| **Unavailable** | Presence is discovered, silent or gone; or the game refuses this controller. | No | No |
| **Available** | Presence is `present`, and it is in no PlayerControllerSlot. | Yes | **No.** Its buttons and sticks are not game input, apart from the press that binds a slot. |
| **Slotted** | Presence is `present`, and it is in a PlayerControllerSlot. | Yes, with its player | Yes |

We say **Slotted**, not "Active". "Active" already means "has had input in the last second" (the "in use now" dot in a controller list, `active` on `<uf-controller-roster>`), and an Available controller can be active in that sense.

## PlayerControllerSlot: binding

A slot's binding is the record that a controller is in it: which controller, since when, and how (a button press, a QR scan, a choice on a screen). Putting a controller in is **binding the slot**; taking it out is **unbinding the slot**. Always say which: "bind slot" or "unbind slot".

| The slot is | Its binding | `slot.connected` | Meaning |
|---|---|---|---|
| **Unbound** | none | no | Empty: waiting for a controller. |
| **Bound and connected** | kept | yes | Its controller is present. This is the only case that plays. |
| **Bound, binding kept** | kept | no | Its controller is silent or gone. The slot keeps its binding, so the same controller goes straight back in when it returns, with no press. |

How a slot changes:

- **Bind slot.** A fresh button press on an available controller binds the first unbound slot. In a lobby that press creates the player and its slot first ("first to press"). A navigator screen or a QR scan can bind a slot too.
- **Unbind slot.** Three things unbind a slot: the player (the release gesture: hold the PS button for 2 s), the game, or a policy. After the gesture a short cooldown (1.5 s) stops the held press from binding a slot again.
- **Keep the slot binding.** When its controller goes silent or gone, the slot keeps its binding and reads `slot.connected === false`. Whether to keep the slot binding or unbind the slot is the game's policy (see *How games use it*).
- **Bind a slot to a different controller** is always unbind slot, then bind slot, by an explicit choice ("who are you?"). It is never guessed.

## Player: participation

| Participation | Meaning |
|---|---|
| **Joined** | At least one of its slots is bound and connected. |
| **Waiting** | None of its slots is connected. Score and account are kept. The game decides whether to pause, and how long to wait. |
| **Left** | The wait ran out, or the player chose to leave. Its slots are unbound and removed. The game may still show its score on the results. |

## How the three move together

| What happens | Controller presence | PlayerControllerSlot | Player participation |
|---|---|---|---|
| A controller is hooked up | discovered, then present (**Available**) | none | none |
| It presses a button in the lobby | present (**Slotted**) | created and bound | created, joined |
| It is switched off or drops mid-game | silent or gone | bound, binding kept | waiting |
| The same controller comes back | present (**Slotted**) | bound and connected | joined |
| The player holds the release gesture | present (**Available**) | unbound | left |

## How games use it

| Game phase | Press binds a slot | A controller goes silent or gone |
|---|---|---|
| **Lobby** | Yes. Or no, if a navigator screen binds slots itself. | Unbind the slot, so the place is free for the next press. |
| **Playing** | No, unless the game allows drop-in. | Keep the slot binding, and pause while the player is waiting. |
| **Results** | No. | As in Playing. |

A game can also refuse a controller it can't use (`padFilter`), and a lobby lists Available and Slotted controllers together so people can see the ones waiting for a press.

## Phones are controllers

**Words.** "Phone as controller" is the feature a player chooses, so it is what buttons and headings say (hyphenated only before a noun: "the phone-as-controller page"). "Phone controller" is the thing once it exists, so it is what status and lists say ("Phone controller connected"). We don't say "remote". In code it is a Controller whose kind is `phone`.

A phone is a controller like any other: a standard-mapping synthetic gamepad (D-pad, OK, Back, Menu) plus its capabilities (motion, touch pad, buzz, a screen of its own). See lab #140.

| The phone | Controller presence | PlayerControllerSlot |
|---|---|---|
| Scans the QR and connects | present (**Available**) | none yet |
| Presses **Join** on its screen (for a motion game: "point at the screen and press Join", which also sets straight ahead) | present (**Slotted**) | bound |
| Locks, or leaves the page | gone | bound, binding kept |
| Comes back | present (**Slotted**) | bound and connected, same player |
| Taps **Leave** | present (**Available**) | unbound |

On a TV, **Join** creates the player and binds its slot in one step. In Discord the player exists first (the Discord user), and pairing a phone binds a slot on that player. Both are "bind slot".

A player whose slot is bound to a phone carries the House Tandem account when one is available and the player opts in (lab #146).

## Function and event names

New API names use **bind** and **unbind**, and **PlayerControllerSlot** in full. They don't use "claim", "release", "seat", "pair", "assign" or "orphan".

In `@usersfirst/controller-core` from **0.10** (`ControllerManager`, `packages/core/src/manager.js`):

| Name | What it does |
|---|---|
| `mgr.players` | The players taking part, each a `Player` with `id`, `number`, `playerControllerSlots` and `participation`. |
| `mgr.playerControllerSlots` | Every slot, bound or not. Each has `binding` (`{ controller, how, boundAt }` or `null`), `bound`, `connected` and `player`. |
| `mgr.controllers()` / `mgr.allControllers()` | Present controllers / every controller, discovered and silent included. Each has `presence`. |
| `mgr.bindPlayerControllerSlot(slot, controller, { how })` | Puts the controller in the slot and makes the slot's player. Returns the slot, or `null` if the slot is bound or the controller is in another slot. `how`: `'press'`, `'qr'`, `'code'` (a navigator screen or the game; the default). |
| `mgr.bindPlayerControllerSlotToGamepad(slot, gamepad)`, `…ToHidDevice(slot, device)`, `…ToFirstAvailableGamepad(slot, pads)` | Bind slot, starting from a browser device, not a controller. |
| `mgr.unbindPlayerControllerSlot(slot, { reason })` | Takes the controller out; if it is present, it is Available again. The player leaves with its last slot. `reason`: `'gesture'`, `'silent'`, `'gone'`, `'left'`, `'twin'`, `'game'` (the default). |
| `mgr.joinPlayerWithController(controller, { how })` | The lobby's one step: binds the first unbound slot. Returns the player. |
| `mgr.playerControllerSlotsOf(player)` | The player's slots (one today). |
| `mgr.playerControllerSlotOf(controller)` | The slot the controller is in, or `null`. |
| `mgr.controllerAvailability(controller)` | `'unavailable'`, `'available'` or `'slotted'`. |
| `mgr.isControllerAvailable(controller)` | Availability is `'available'`. |
| slot event `'player-controller-slot-bound'` | `{ how, player }` |
| slot event `'player-controller-slot-unbound'` | `{ reason, player }` |
| slot event `'player-controller-slot-disconnected'` / `'-reconnected'` | `{ presence }`. The binding is kept; `slot.connected` changed. |
| policy `mgr.bindPlayerControllerSlotOnPress` | Whether a fresh press binds a slot. |
| policy `mgr.unbindPlayerControllerSlotWhenSilent` | Whether a silent controller's slot is unbound, or keeps its binding. |

Not built yet, and named here so they are ready:

- `addPlayerControllerSlot(player)`: a second slot on a player. Today the manager makes a player with exactly one slot when that slot is bound, and the player leaves when it is unbound. So a player can't yet swap controllers and keep its place.
- event `'controller-presence-changed'` (`{ controller, presence, previous }`). Today presence changes reach a slot's listeners only.

A game that keeps players of its own (Energy Blade is the first) uses the same names for its own functions.

## Older names in the code

controller-core predates this vocabulary. The older names still work and mean the same things; new code uses the names above.

| Here | Older name, still in controller-core |
|---|---|
| Controller | A **unit** (`mgr.units()`, `mgr.allUnits()`, `docs/controller-units.md`), backed by a pooled WebHID `HidEntry` and/or a Gamepad API pad |
| Presence `discovered` | Called `'latent'` before 0.10. The value changed; there is no alias. |
| Available | A present unit with no slot: `presentablePoolEntries()`, an unbound row of `controllerRoster()` |
| `PlayerControllerSlot` | `Slot` (the same class), ids `P1`…`P16` |
| Unbound slot | `slot.state === 'empty'` |
| Bound and connected | `slot.state === 'claimed'` and `slot.connected` |
| Bound, binding kept (controller silent) | `slot.state === 'claimed'`, `slot.connected === false`; `'presence'` event |
| Bound, binding kept (controller gone) | `slot.state === 'orphan'`; `'orphaned'` event |
| `'player-controller-slot-bound'` | `'claimed'`, sent just before it. A controller returning to a kept binding sends `'claimed'` then `'-reconnected'`, not `'-bound'`. |
| `'player-controller-slot-unbound'` | `'released'`, sent just before it; `slot.releaseReason` |
| `bindPlayerControllerSlot…` | `claimUnitForSlot()`, `claimPadForSlot()`, `claimHidDeviceForSlot()`, `claimFirstAvailable()` |
| `unbindPlayerControllerSlot` | `releaseSlotToPool()` |
| `bindPlayerControllerSlotOnPress` | `mgr.autoClaimSuspended`, inverted |
| `unbindPlayerControllerSlotWhenSilent` | `mgr.releaseSilentSeats` |
| Cooldown after the release gesture | `reclaimCooldownMs` (1500) |

To know:

- `'rebound'` on a slot is not a controller returning. It means the slot moved from Steam's XInput twin onto the controller's own WebHID source.
- A discovered controller in the code is specifically a Puck receiver interface that has never streamed.
- Inside `manager.js` the private helpers and comments still say claim, release and seat. They are renamed as the code around them is next changed.

## Words we don't use for the entities

- **Seat.** It came from Tandemonium, where a tandem has two places on the bike. A game may still have **positions** or **roles** of its own (Captain and Stoker, Team A, a place in a row), and a player fills one. That belongs to the game, not to this model. `<uf-seat>` is the UI component that shows a player and its controller in a lobby; it becomes `<uf-player-controller>` (lab #176). Tandemonium keeps "seat" for places on the bike.
- **Slot** on its own. It is the older name of the class (see *Older names in the code*). New code says **Player** or **PlayerControllerSlot**, whichever it means.
- **PlayerController** on its own. In other engines (Unreal) it means the player's own agent object. The full name, PlayerControllerSlot, makes clear it is the controller's place on a player.
- **Latent, orphan, released, claimed.** Replaced by `discovered`, "binding kept", and the bound and unbound events.

## Related

- `docs/controller-units.md`: units, presence and the bind paths in today's code
- lab #140 phones as a controller source, #101 the navigator screen, #137 shared rooms, #146 identity, #174 games site and TV play
