# Controllers and players

**Status:** the vocabulary for the lab and every House Tandem game (lab #174). It describes what controller-core does today, the words new code should use, and where the code still uses older names.

## The three things

| Name | What it is | Belongs to it |
|---|---|---|
| **Controller** | One physical input device: a DualSense, a Steam Controller, any Gamepad API pad, a phone, keyboard and mouse. | Its identity (which unit it is), its capabilities, its connection and its state. |
| **Player** | A person taking part in the game. What games count, score and show. | Number, name, colour, score, achievements, and a House Tandem account when one is available. |
| **PlayerControllerSlot** | One controller's place on a player: the link between them. Putting a controller into it is **binding the slot**; taking it out is **unbinding the slot**. Always say which: "bind slot" or "unbind slot". | Which controller, which player, when it was filled and how (a button press, a QR scan, a choice on a screen). |

The rules:

- A controller is in **at most one** PlayerControllerSlot, so it is bound to at most one player.
- A player has **one or more** PlayerControllerSlots, each holding one controller. Today the UI always offers exactly one, but the data holds a **list**, so a player can later have a phone and a Bluetooth controller at once.
- **Games read input per player, never per controller.** A navigation press from any of the player's controllers counts. A continuous input (an aim, a swing, a steer) comes from the controller that moved last.
- **Feedback goes to the player's controllers that can do it:** rumble, light bar, phone buzz.
- **Score, colour, achievements and the account belong to the player.** Swapping, losing or adding a controller keeps them.

### Words we don't use for these

- **Seat** is not one of the three. It came from Tandemonium, where a tandem has two places on the bike. A game may still have **positions** or **roles** of its own (Captain and Stoker, Team A, a place in a row), and a player fills one. That belongs to the game, not to the lab's model. `<uf-seat>` is the UI component for showing a player in a lobby; its name stays for now.
- **Slot** on its own is controller-core's current `Slot` class: a player and its one PlayerControllerSlot rolled together (see *Mapping to today's code*). New code says **Player** or **PlayerControllerSlot**, whichever it means.
- **PlayerController** on its own is avoided: in other engines (Unreal) it means the player's own agent object. The full name, PlayerControllerSlot, makes clear it's the link.

## Controller states

```
 not visible ──▶ latent ──▶ available ──press──▶ active (bound) ──▶ silent / orphan
                               ▲                     │                    │
                               └──── released ───────┘◀── comes back ─────┘
```

| State | Meaning | Shown in a controller list? | Plays? |
|---|---|---|---|
| **Not visible** | The browser hasn't given us the device yet: WebHID needs one pick per device, a Gamepad API pad shows up only after its first press. | No | No |
| **Latent** | Connected, but it has never sent a report (an empty Steam Puck receiver slot). | No | No |
| **Available** | Connected and reporting, not bound to any player. Its sensor fusion already runs, so binding a slot to it is instant. | Yes, with an "in use now" dot | **No** |
| **Active** | Bound to a player, normally by a fresh button press. | Yes, with its player | Yes |
| **Silent** | Still connected but switched off (it stopped streaming). | No | No |
| **Orphan** | It disconnected. Its player keeps it and waits for **the same** controller to come back. | Its player shows "waiting" | No |

How a controller moves between states:

- **Available → active:** a fresh button press binds a slot: the first player without a controller gets a PlayerControllerSlot holding it (in a lobby, the player is created first). This is "first to press".
- **Active → available (released):** holding the release gesture (the PS button for 2 s) unbinds its slot. A short cooldown (`reclaimCooldownMs`, 1.5 s) stops the held press from binding a slot again.
- **Active → silent:** by default its slot is unbound and the controller is available again when it wakes (`releaseSilentSeats`). A game mid-round sets that to `false` to keep the slot bound and pause instead.
- **Silent or orphan → active:** the same controller coming back goes back into its still-bound slot on the same player, with no press needed.

## Player states

Separate from its controllers' states:

| State | Meaning |
|---|---|
| **Joined** | Has at least one active controller. |
| **Waiting** | All its controllers are silent or orphan. Score and account are kept for a grace period. The game decides whether to pause. |
| **Left** | The grace period ran out, or the player chose to leave. |

Binding a waiting player's slot to a **different** controller is always an explicit choice ("who are you?"), never a guess.

## How games use it

| Game phase | Press to join | A controller switches off or drops |
|---|---|---|
| **Lobby / seat select** | On. Or off, if a navigator screen binds slots itself (`autoClaimSuspended = true`). | Unbind the slot (`releaseSilentSeats = true`). |
| **Playing** | Off (`autoClaimSuspended = true`), unless the game allows drop-in. | Keep the slot bound and pause on `slot.connected === false` (`releaseSilentSeats = false`). |
| **Results** | Off. | As in Playing. |

Other switches:

- `padFilter`: refuse a controller the game can't use.
- `controllerRoster()` / `<uf-controller-roster>` lists available **and** active controllers, so a lobby can show "available" ones waiting for a press.
- Only active controllers' input reaches the game. An available controller's buttons and sticks are not game input, apart from the press that binds a slot.

## Phones go through the same states

A phone is a controller like any other: a standard-mapping synthetic gamepad (D-pad, OK, Back, Menu) plus capabilities (motion, touch pad, buzz, a screen of its own). See lab #140.

| Phone | Controller state |
|---|---|
| Scans the QR and connects | **Available**: listed, with no player yet |
| Presses **Join** on its screen (for a motion game: "point at the screen and press Join", which also sets straight ahead) | **Active**, bound to a new player; in Discord, bound to the player who paired it |
| Locks, or leaves the page | **Orphan**: keeps its player for the grace period, then comes back to the same player |
| Taps **Leave** | **Released**: unbound |

In Discord the player exists first (the Discord user). Pairing a phone binds a slot on that player. On a TV, the player is created and its slot bound in the same step. Both are "bind slot".

A player bound through a phone carries the House Tandem account when one is available and the player opts in (lab #146).

## Function and event names

Functions say what they do to the slot: **bind** or **unbind**, and **PlayerControllerSlot** in full. No "claim", "release", "seat", "pair" or "assign" in new API names.

| Name | What it does |
|---|---|
| `bindPlayerControllerSlot(player, controller, { how })` | Puts the controller into a new PlayerControllerSlot on the player and returns the slot. Refused if the controller is already in a slot. `how`: `'press'`, `'qr'`, `'navigator'`, `'returned'`. |
| `unbindPlayerControllerSlot(slot, { reason })` | Takes the controller out; the controller becomes available. `reason`: `'gesture'`, `'silent'`, `'left'`, `'twin'`, `'game'`. |
| `playerControllerSlotsOf(player)` | The player's slots (one today). |
| `playerControllerSlotOf(controller)` | The slot the controller is in, or `null` when it's available. |
| event `'player-controller-slot-bound'` | `{ slot, player, controller, how }` |
| event `'player-controller-slot-unbound'` | `{ slot, player, controller, reason }` |

A bound slot whose controller is silent or orphan stays bound: it reads `slot.connected === false`. Only `unbindPlayerControllerSlot` (by the player, the game or a policy like `releaseSilentSeats`) empties it.

These are the names to use when controller-core's `Slot` is split (future work). Until then they map to today's calls below, and a game with its own `Player` (Energy Blade) uses them for its own functions.

## Mapping to today's code

controller-core predates this vocabulary. Until it's renamed, read it like this:

| Term here | In controller-core today |
|---|---|
| Controller | A **unit** (`mgr.units()`, `docs/controller-units.md`), backed by a pooled WebHID `HidEntry` and/or a Gamepad API pad |
| Latent / available / silent | Unit `presence`: `'latent'`, `'present'` (unbound), `'silent'`; `presentablePoolEntries()` |
| Player + its one PlayerControllerSlot | A **`Slot`** (`P1`…`P16`); `slot.state` is `'empty'`, `'claimed'` or `'orphan'` |
| Bind slot (press) → `bindPlayerControllerSlot` | `'claimed'` event; `ingestFrame()` returns `why[slotId] === 'gesture'` |
| Unbind slot → `unbindPlayerControllerSlot` | `'released'` event; `slot.releaseReason`; `releaseSlotToPool()` |
| Orphan | `slot.state === 'orphan'`, `'orphaned'` event; the same unit returning emits `'rebound'` |
| Silent while bound | `slot.connected === false`, `'presence'` event |
| Bind slot from code (a navigator screen) | `claimFirstAvailable()`, `claimPadForSlot()`, `claimHidDeviceForSlot()`, `claimUnitForSlot()` |
| Turn off press to join | `mgr.autoClaimSuspended` |

A `Slot` holds **one** controller. Splitting it into a Player that holds a list of PlayerControllerSlots is future work. Until then a game that wants players of its own keeps them itself and stores a list of controllers on each (Energy Blade's `Player` is the first to move).

## Related

- `docs/controller-units.md`: units, presence and the claim paths in detail
- lab #140 phones as a controller source, #101 seat-select navigator, #137 shared rooms, #146 identity, #174 games site and TV play
