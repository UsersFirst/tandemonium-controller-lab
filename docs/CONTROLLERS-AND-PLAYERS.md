# Controllers and players

**Status:** the model and vocabulary for the lab and every House Tandem game (lab #174, refactor plan #176). The model is the first half of this page. controller-core 0.14, the UI kit 0.10 and the lab's apps follow it and have only these names; controller-core 0.15 adds phone controllers (*Phones are controllers*), and 0.16 the host (*Host*, lab #196). *Where the code is today* says what matches, and lists the older names that were removed.

## The model

Four entities. Only one of them has a state. One player has a role: the host (*Host*).

| Entity | What it is | State |
|---|---|---|
| **Controller** | One physical input device: a DualSense, a Steam Controller, any Gamepad API pad, a phone, keyboard and mouse. | **Available** or **Unavailable** |
| **Player** | A person taking part in the game. Score, colour, achievements and the House Tandem account belong to the player. | None. A player has zero or more PlayerControllerSlots. |
| **PlayerControllerSlot** | The binding of one controller to one player. | None. If it exists, that player and that controller are slotted together. |
| **Team** | An ordered group of players. | None. A team has a list of players, in order. |

- **A controller is Available** when it is connected and we are getting its reports. Otherwise it is Unavailable. This says nothing about players.
- **A PlayerControllerSlot exists** from the moment a controller is bound to a player until it is unbound. There is no empty slot. "Slotted" is not a state anything holds; it means a PlayerControllerSlot exists.
- **A player is just a player.** Whether a player can play right now is a question about its slots: does one of them hold an Available controller?
- **A player is in one team.** Its place in the team is its order in the team's list. The lab has no other name for it.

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
| Available | no | Connected and listed, with no player. It doesn't play: its buttons and sticks are not game input, apart from the press that binds a slot. A controller whose press was refused because every team is full is here too. |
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
| A duration | The slot is kept that long. If the controller is Available again in time, it plays on. If not, the slot is unbound. | The lab's apps keep a slot for 30 s (one shared value, `UNAVAILABLE_SLOT_KEPT_MS`): Energy Blade, for a phone and for any other controller; the player navigator, whose card for the player says "Reconnecting…" meanwhile; and the multi overlay, whose panel says Unavailable. |
| `Infinity` | The slot is kept until the player or the game unbinds it. | Mid-game: pause and wait. |
| `{ stoppedReporting, disconnected }` | One of the values above for each cause of Unavailable. A cause left out is kept. | A lobby that frees the place of a controller that was switched off and keeps the slot of one that disconnected: `{ stoppedReporting: 0, disconnected: Infinity }`. |

A player and a game treat the causes the same, so one value is the usual setting. The two-value form is for the one difference that matters in a lobby: a controller that reports continuously and was switched off is not coming back soon, and a disconnected one usually is.

A controller that becomes Available after its slot was unbound is Available with no slot. It needs a press to bind a new one.

### Slots, teams and the game's words

A slot binds a controller to a player and says nothing about where the player is. Where a player is, is its **team** and its **order** in that team (see *Team*). The lab has no words for a place; the lab's own screens say First and Second for order 0 and 1, and a game maps the order to its own words. Tandemonium passes Captain / Stoker as labels.

- A controller list says "slots" and SLOTTED by default ("2 of 4 slots taken"). A game passes its own words to the list: for slots ("2 of 2 seats taken"), for each order in a team (First, Second) and for each team (Team blue, Team red).
- How many slots can exist is a limit the game sets (`maxPlayerControllerSlots`). There are no empty slots waiting. How many players there can be is set by the teams (next section).

## Player

A player has an id, a number, a name, a colour, a score, achievements, optionally a House Tandem account (lab #146), and its list of PlayerControllerSlots.

- **A player with no slots** is a player with no controller. This is what lets someone swap controllers and keep their score, and it is the normal start in a Discord Activity, where the player (the Discord user) exists before any controller is bound.
- **When a player is removed** is the game's decision: when its last slot is unbound (a lobby today), after a wait, or never until the round ends (so its score stays on the results).

**Future intent, not built: an optional House Tandem account.** A player may sign in to a House Tandem account (lab #146), and only if they want to: signing in is never required to play. A phone controller that is signed in can carry that account to its player: when the phone is Available and bound to a player, the player takes the phone's account (its name, picture and progress). The account belongs to the player, never to the controller; the phone only brings it. Nothing in core or the apps does this yet.

## Team

A team is an ordered group of players.

- **The lab sets how many teams there are and how many players each team holds**, and enforces both. It counts players, not PlayerControllerSlots: a player may later hold several controllers, and one player is one place.
- **Defaults: 2 teams of 2 players.** A game sets its own in its configuration: Energy Blade is 1 team of 4, a solo game 1 team of 1.
- **Teams exist as configured.** An empty team is still a team. Players joining and leaving don't make or remove teams.
- **A player's place in a team is its order in the team's list.** It has no other name in the lab. A game gives the order its own words (the lab's screens say First and Second).
- **No gaps.** When a player leaves a team, the players after it move up. There are no empty places in a team, for the same reason there is no empty slot.
- **When every team is full,** a controller whose press would add a player stays Available, with no PlayerControllerSlot, like any controller the game refuses.
- **Which team a new player joins:** the first team with no players; otherwise the team with the fewest players that still has room (on a tie, the first such team). A game may name the team instead, for example the bike a player chose in Versus.
- **A player with no slots keeps its place** while the game keeps the player (see *Player*). When the player is removed, it leaves its team.
- **A game can change its teams while players exist** (Tandemonium: 1 team of 2 in its menus, 2 teams of 2 for Versus). **Limits govern joining, never removal.**
  - Raising a limit: every player stays where it is, and the new teams appear empty.
  - Lowering a limit never unbinds, removes or moves anyone. Teams past the new count stay, with their players and slots, listed after the teams within the limit. Players past the new size stay in their team, after the others, in order; when a player leaves, the players after it still move up.
  - Whether those players play is the game's decision. Tandemonium leaving Versus: team 2 watches.
  - "Past the limit" is not a state. It is worked out from where the team or player is against the current limits (`team.withinTeamLimit`, `player.withinPlayerLimit`).
  - New players join only teams within the limits. A team at or over its size takes no one, so a press leaves the controller Available.
  - A team past the limit that empties goes away. Raising the limit again brings a team that kept its players back within it, with the same players in the same order.
  - A game can show players past the limit in its own words (Tandemonium: "watching").

How the team limits and the slot limit work together: both apply, and whichever is reached first refuses. `maxPlayerControllerSlots` counts slots; the team limits count players.

## Host

**One player, the host, leads the game: their controller drives the game's menus** (lab #196). "Host" is the word players already see for online rooms ("HOST INSTEAD"); it is the same idea at a smaller scale. The room host's player leads the room's shared choices; on each screen, the local host leads that screen's menus.

Host is a **role on a Player**, kept by the lab. It is not a state (no entity changes because of it) and not a fifth entity: `mgr.host` names the player who has it, or nobody.

### The rules (owner's decisions, 2026-12-07)

1. **At most one player is the host**, and the role stays with the player when the player's controller changes: a phone that drops, then a controller that player picks up.
2. **The first player to join is the host.** More exactly: when there is no host, the next player to join becomes the host.
3. **Only the host's controller drives the game's menus**, plus the keyboard and mouse (they are not lab controllers). A per-player screen (a Dressing Room, a lobby where each player readies) still lets each player drive their own part.
4. **The role never passes on its own, and taking it is explicit.** When the host's controller has been Unavailable for 10 seconds, the game shows the **host prompt**: connect it again, or press the **confirm button** (A on Xbox, Steam and other pads; ✕ on PlayStation) on another controller, or tap **Become host** on a phone controller. Owner's decisions:
   - **Only the confirm button takes the role.** Pedals (triggers), bumpers, sticks, the d-pad, gyro and every other button never do, so a rider pedalling or a player steering never takes it by accident. Core reads the confirm button per controller (`controller.confirmButton`: the bottom face button, or the right one for a Nintendo-order controller).
   - **A phone controller** takes it with its own "Become host" button, which the game shows on the phone while the prompt is up (the game calls `mgr.takeHostWithController(phone)`).
   - **Only while another controller that could take the role is here** (a pad, WebHID controller or phone controller other than the host's, bound or free). With none, no prompt: the game's own disconnect pause covers it. One that connects later, while the host's is still Unavailable past the 10 seconds, brings the prompt then.
   The host's controller coming back makes the prompt go away, and nothing changes. A controller in no slot that presses confirm is first bound to a new player by the usual rule (the next free place), and that join takes the role; if every team is full that press changes nothing. **While any host prompt shows, a free controller joins only with the confirm button** (or a phone controller's Become host): a trigger, bumper, stick, the d-pad, B, Start or gyro does nothing then (no join, no seat). Outside a prompt joining is unchanged. **DONE** (or Escape, or a pad's back or Start) ends this prompt, or cancels it in the first 10 s: after that nothing takes the role, and the prompt comes back only when the host's controller is Available again and is then lost again.
5. **The host leaving** (its last slot unbound with no return, or the player removed) shows the "left" prompt straight away, while other players stay and a controller that could take the role is here. It has **no DONE**: it stays until a controller takes the role (confirm, or a phone's Become host; a free controller's confirm joins it and takes the role) or the game joins a player itself (who becomes the host), so a game with players always gets a host back. With nobody left there is nothing to ask: the next player to join is the host. Core unbinding Steam's XInput twin of a controller that another slot holds is not a player leaving: that slot's player keeps the role.
6. **Positions are separate.** A player's team and order (Tandemonium's Captain and Stoker) say nothing about the host. The host can be anywhere.

### The 10 seconds

- **Counted from when the host's controller became Unavailable**, never from its last input. Only a controller that reports continuously (the Steam Controller) is judged by silence, and that is the detection time (`controllerUnavailableAfterMs`, 4 s), before the 10 s start. Every other controller is Unavailable only on a real disconnect: the browser's event, or a phone's connection closing. So a controller lying still is never prompted.
- **The prompt changes nothing on its own.** It only offers a way back. The slot is kept as `unbindPlayerControllerSlotAfterUnavailableMs` says; when that time unbinds it, the prompt becomes the "left" one.
- **One named constant**, `HOST_PROMPT_AFTER_UNAVAILABLE_MS` (10 000), the default of the setting `hostPromptAfterUnavailableMs`. Tune it after playtests.
- A game's own disconnect pause (Tandemonium's "Reconnecting…" mid-ride) still shows at once; the prompt comes after 10 s.

### In controller-core (0.16)

| What happens | In core |
|---|---|
| A player joins and there is no host | `'host-changed'` `{ host, previous: null, reason: 'joined' }` (after `'player-controller-slot-bound'`) |
| The game names the host | `mgr.setHost(player)` (or `null`): `'host-changed'` reason `'game'`; it also ends the prompt |
| A menu asks "should this controller drive me?" | `mgr.isHostController(controller)` |
| The host's controller becomes Unavailable | `mgr.hostControllerUnavailableSince` is set (the frame time) |
| 10 s later | `mgr.hostPrompt` `{ reason: 'unavailable', since, host }`, `'host-prompt-changed'` `{ shown: true, reason: 'unavailable' }` |
| The host's last slot unbound, or the host removed, others stay | the next frame: `'host-prompt-changed'` `{ shown: true, reason: 'left' }` (a removed host: `'host-changed'` reason `'removed'`, `mgr.host` null) |
| The host's controller comes back | `'host-prompt-changed'` `{ shown: false, reason: 'returned' }`; the host is the same |
| The confirm button during the prompt (or a phone's Become host: `takeHostWithController`) | `'host-changed'` `{ host, reason: 'prompt', controller }`, then `{ shown: false, reason: 'taken' }` |
| A player joins during the "left" prompt | `'host-changed'` reason `'joined'`, then `{ shown: false, reason: 'taken' }` |
| DONE ("unavailable" only) | `mgr.dismissHostPrompt()`: `{ shown: false, reason: 'dismissed' }`; `false` on "left" |
| A game undid a take it could not carry out | `mgr.setHost(previous)`, then `mgr.showHostPrompt(reason)` shows it again at once |

Core reads the confirm button of WebHID and Gamepad API controllers in `ingestFrame()`; the first look at a controller while the prompt shows only notes whether it is held, so a button already held is no press, and a confirm press that binds a new slot makes its new player the host. During the prompt no other press binds a new slot. A phone's buttons are the game's (core never reads them): the game shows a Become host button on the phone and calls `mgr.takeHostWithController(phone)` when it is tapped. A game that wants every press to itself sets `takeHostOnPress: false` and calls the same. A game may add its own rule on top: Tandemonium moves the controller that takes the role into Player 1's place. The UI kit's `<uf-host-prompt>` says the prompt in the house words (TV and phone sizes), with the confirm glyph of the controllers present (`confirmLabelFor`), an optional QR for a phone, and DONE on the "unavailable" prompt only.

**The play hub** (play.housetandem.com, #174) has a host from the start: its menus read `isHostController`, and its prompt is the same element. What the hub does when a game opens with several players connected is not decided yet.

## How the four move together

| What happens | Controller | PlayerControllerSlot | Player | Team |
|---|---|---|---|---|
| A controller is connected | Available | none | none | unchanged |
| It presses a button in the lobby | Available | created | created | the player joins one (the default rule) |
| It presses a button, and every team is full | Available | none | none | unchanged |
| It is switched off mid-game | Unavailable | kept | still there | the same place |
| It comes back in time | Available | the same slot | the same player, no press | the same place |
| It doesn't come back in time | Unavailable | unbound | kept or removed, as the game decides | if removed, the players after it move up |
| The player holds the leave gesture | Available | unbound | kept or removed, as the game decides | if removed, the players after it move up |

## How games use it

| Game phase | A press binds a slot | `unbindPlayerControllerSlotAfterUnavailableMs` |
|---|---|---|
| **Lobby** | Yes. Or no, if a navigator screen binds slots itself. | `0`, or a short duration so a controller that drops out keeps its player (the lab's player navigator: 30 s) |
| **Playing** | No, unless the game allows drop-in. | `Infinity` or a duration; pause while a player has no Available controller. |
| **Results** | No. | As in Playing. |

A game can also refuse a controller it can't use (`padFilter`). That is the game's choice and not a controller state: the controller is still Available.

**Teams per game.** A game sets its teams once, in its configuration, and may change them between rounds.

| Game | Teams × players | The game's words for the order |
|---|---|---|
| Tandemonium Versus | 2 × 2 (a team is a bike) | the game's labels for 0 and 1 |
| Tandemonium co-op, and its menus | 1 × 2; `configureTeams({ maxTeams: 2 })` on entering Versus, back to 1 on leaving (team 2 stays and watches) | the game's labels for 0 and 1 |
| A solo ride | 1 × 1 | |
| Energy Blade | 1 × 4 (co-op, one team score) | none |
| The lab's multi overlay | 1 × 16 (no sides) | none |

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

**In controller-core (0.15).** Core cannot find a phone: it reaches the game through the game's own relay, not WebHID or the Gamepad API. So the game tells the manager about it, and from then on it is a Controller like any other:

| The phone | The game calls | In core |
|---|---|---|
| Scans the QR and connects | `mgr.addPhoneController({ name })` | an Available Controller, `kind` `'phone'`, listed, no slot |
| Joins (Join, or the QR the game seats it with) | `mgr.joinPlayerWithController(phone, { how: 'qr' })` or `mgr.bindPlayerControllerSlot(player, phone)` | a slot that takes a place |
| Locks, or loses its connection | `mgr.setPhoneControllerAvailable(phone, false)` | Unavailable (`'disconnected'`); the slot is kept as `unbindPlayerControllerSlotAfterUnavailableMs` says |
| Comes back | `mgr.setPhoneControllerAvailable(phone, true)` | the same slot, the same player |
| Leaves | `mgr.unbindPlayerControllerSlot(slot, { reason: 'left' })` | Available, no slot |
| The game lets it go | `mgr.removePhoneController(phone)` | its slot unbound, the controller forgotten |

Because its slot takes a place, the lab's rules hold for a phone without any game code: a press binds the next free place and never the phone's; the team limits count the phone's player, so a press that would make one player too many is refused (`'controller-refused'`) and that controller stays Available; and a controller is in one slot, so a phone and a pad never drive one player through one slot. Core never binds a phone on a press and never reads its buttons: the game reads the phone's input, for the player its slot belongs to.

## How we name things

| What it is | Part of speech | Examples |
|---|---|---|
| An entity: a thing we create, store and list | A **noun**, long enough to carry its context | `Player`, `Controller`, `PlayerControllerSlot`, `Team` |
| A state an entity holds | An **adjective** pair | a controller is `available` or not |
| A function that changes something | A **verb + the full noun** | `bindPlayerControllerSlot`, `unbindPlayerControllerSlot`, `movePlayerToTeam` |
| A setting with a limit | `max` + **the full noun** | `maxPlayerControllerSlots`, `maxTeams`, `maxPlayersPerTeam` |
| An event (it has happened) | The noun + a **past participle** | `player-controller-slot-bound`, `player-added-to-team` |
| A yes/no check | An **adjective**, or `is…` | `controller.available` |

- **Each state belongs to exactly one entity.** If a word seems to describe two entities at once, it is not a state. "Slotted" is the example: it is the existence of a third entity.
- **Don't add a concept that the entities already answer.** "Is this player playing?" is a question about slots and controllers, not a new player state. "Which place is this player in?" is its order in its team, not a new name.
- **An event is never a state.**

### Names in the API

| Name | What it does |
|---|---|
| `controller.available` | `true` or `false`. |
| `controller.kind` | `'phone'`, `'webhid'` or `'gamepad'` (0.15). |
| `controller.msSinceLastReport` | Time since its last report. |
| `controller.unavailableBecause` | `'never-reported'`, `'stopped-reporting'`, `'disconnected'`, or `null` while Available. |
| `mgr.controllers()` | Every Available controller, and every Unavailable one a slot holds. |
| `mgr.players` | The players. Each has `playerControllerSlots`. |
| `mgr.playerControllerSlots` | Every slot that exists. Each has `player`, `controller`, `how`, `boundAt`. |
| `mgr.bindPlayerControllerSlot(player, controller, { how })` | Creates the slot and returns it. Refused when the controller is already in a slot, or the game's limit is reached. |
| `mgr.unbindPlayerControllerSlot(slot, { reason, cooldown })` | Removes the slot. The `reason` in the event: `'gesture'` or `'left'` (the player), `'unavailable'` (time), `'duplicate'`, `'game'` (the default from code). Only `'gesture'` and `'left'` arm the 1.5 s cooldown; `cooldown: true` or `false` overrides that. |
| `mgr.joinPlayerWithController(controller, { how })` | The lobby's one step: makes a player and binds its slot. Returns the player. |
| `mgr.addPhoneController({ name, available })`, `mgr.setPhoneControllerAvailable(controller, available)`, `mgr.removePhoneController(controller, { reason })`, `mgr.phoneControllers()` | Phone controllers (0.15): the game adds one, says whether it is connected, and lets it go. See *Phones are controllers*. |
| `mgr.host`, `mgr.setHost(player)`, `mgr.isHostController(controller)`, `mgr.hostControllers()` | Host (0.16): the player who leads the game, naming it, and "should this controller drive the menus?". See *Host*. |
| `mgr.hostPrompt`, `mgr.hostControllerUnavailableSince`, `mgr.dismissHostPrompt()`, `mgr.takeHostWithController(controller)` | The host prompt (0.16): while it shows, when the host's controller became Unavailable, DONE, and a press core does not read (a phone's). |
| `mgr.hostTakerConnected()`, `mgr.showHostPrompt(reason)`, `controller.confirmButton` / `backButton` | Is a controller here that could take the host (any Available one that is not the host's, a phone controller too)? The prompt shows only while one is. Show the prompt again at once (after a take the game undid). The menu confirm / back button's index. |
| `mgr.hostPromptAfterUnavailableMs`, `mgr.takeHostOnPress`, `HOST_PROMPT_AFTER_UNAVAILABLE_MS` | Settings: 10 000 ms (the exported constant) and `true`. |
| `mgr.addPlayer(…)`, `mgr.removePlayer(player)` | For a game that makes players itself (a Discord Activity). Removing a player unbinds its slots, and the players after it in its team move up. |
| `mgr.removePlayerWhenLastPlayerControllerSlotUnbound` | Setting: `true` (a lobby, the default) or `false` (the game removes players itself). A player kept with no slots keeps its place in its team. |
| `mgr.playerControllerSlotOf(controller)` | The slot that holds it, or `null`. |
| `mgr.bindPlayerControllerSlotOnPress` | Setting: does a fresh press bind a slot? |
| `mgr.controllerUnavailableAfterMs` | Setting: the detection time. |
| `mgr.unbindPlayerControllerSlotAfterUnavailableMs` | Setting: how long a slot is kept. `0`, a duration or `Infinity`, or `{ stoppedReporting, disconnected }` with one of those for each cause. Not set (`null`, the default), the manager keeps the rule it always had: a slot that holds its controller's WebHID source is unbound at once when that controller stops reporting (switched off), and every other slot is kept, a disconnected controller's too. `{ stoppedReporting: 0, disconnected: Infinity }` does the same for those slots and also unbinds a slot that does not hold the WebHID source. |
| `mgr.controllerForGamepad(gamepad)`, `mgr.controllerForHidDevice(device)` | The controller a Gamepad API pad or a WebHID device belongs to, or `null`. `gamepad` is a Gamepad or its `index`. |
| `mgr.isWaitingForControllerIdle(player)` | `true` from the moment the player's last slot was unbound until the next `ingestFrame()` sees no button held. Takes a player or a player's number. While it is `true`, a bind from code for that player gets another `slot.id` than the one with the player's number, so a game that needs the two to match binds when it is `false`. |
| `mgr.connectHidDevice({ prompt, playerControllerSlot })` | Connect a WebHID controller, from a Connect button. Returns the device, or `null`. |
| `mgr.playerControllerSlotIdentity(slot)` | What to call the controller in a slot (name, short name, which button glyphs). |
| `mgr.hidEntriesWithoutPlayerControllerSlot()`, `mgr.hidEntryWithoutPlayerControllerSlot(device)`, `mgr.availableHidEntriesWithoutPlayerControllerSlot()` | The WebHID entries no slot holds: all of them, the one of a device, and those whose controller is Available. |
| `mgr.controllerRoster(pads, { positionOf })` | One row per controller. Rows carry `available`, `slotted`, `position` and `ready` (the game's own, from `positionOf`), `teamNumber`, `orderInTeam`, `controllerKey`. |
| `mgr.ingestFrame(pads, now)` | One game frame. Returns `{ bound, unbound }`: the slots created, and `{ slot, reason }` for each one unbound. |
| `mgr.maxPlayerControllerSlots` | Setting: the game's limit on slots. |
| `mgr.teams` | The teams, in order. Each has `id` (`'T1'`…), `number`, `players` (in order) and `full`. |
| `mgr.maxTeams`, `mgr.maxPlayersPerTeam` | Settings: how many teams, how many players each holds. Defaults 2 and 2. |
| `player.team` | The player's team. Its order is `player.team.players.indexOf(player)`. |
| `mgr.teamForNewPlayer()` | The team the default rule picks, or `null` when every team is full. |
| `mgr.addPlayer({ team })`, `mgr.joinPlayerWithController(controller, { team })` | The game names the team. Refused (`null`) when it is full. |
| `mgr.movePlayerToTeam(player, team, { order })` | Moves a player to another team (last, or at `order`), or to another order in its own team. The old team closes the gap. |
| `mgr.configureTeams({ maxTeams, maxPlayersPerTeam })` | Changes the limits while the game runs. Never unbinds, removes or moves anyone. Setting `maxTeams` or `maxPlayersPerTeam` does the same. |
| `team.withinTeamLimit`, `player.withinPlayerLimit` | `false` for a team past `maxTeams`, or a player past `maxPlayersPerTeam` in its team, after the game lowered a limit. Worked out each time, never stored. |
| event `'teams-configured'` | `{ maxTeams, maxPlayersPerTeam }` |
| event `'player-added-to-team'` | `{ player, team }` |
| event `'player-removed-from-team'` | `{ player, team, reason }`: `'player-removed'` or `'moved'` |
| event `'controller-refused'` | `{ controller, reason: 'no-team-has-room' }`: a press would have added a player and every team is full |
| event `'player-controller-slot-bound'` | `{ slot }` |
| event `'player-controller-slot-unbound'` | `{ slot, reason }` |
| event `'controller-availability-changed'` | `{ controller, available, unavailableBecause }` |
| event `'host-changed'` | `{ host, previous, reason, controller? }`: `'joined'`, `'game'`, `'prompt'`, `'removed'` |
| event `'host-prompt-changed'` | `{ shown, reason, host }`: shown `'unavailable'` / `'left'`; ended `'returned'`, `'taken'`, `'dismissed'`, `'game'`, `'no-players'` |

Events are heard with `mgr.on((type, data) => …)` or `mgr.on(type, fn)`.

## Where the code is today

controller-core 0.14, the UI kit 0.10, rooms-relay 0.4 and the lab's own apps follow the model, and have no older name left (lab #176 step 8).

**What matches**

| The model | The code |
|---|---|
| A controller is Available or Unavailable | `controller.available`, `controller.unavailableBecause`, `controller.msSinceLastReport`. The event `'controller-availability-changed'`. |
| A PlayerControllerSlot exists only while bound | `mgr.playerControllerSlots` lists the slots that exist. `bindPlayerControllerSlot(player, controller)` returns a new one; after `unbindPlayerControllerSlot(slot)` it is in no list and `slot.exists` is `false`. A slot has `player`, `controller`, `how`, `boundAt` and no state. |
| A player has slots and no state | `mgr.players`, `player.playerControllerSlots`, `mgr.addPlayer`, `mgr.removePlayer`. A player can have no slot, or more than one. |
| Two timers | `controllerUnavailableAfterMs` (4000) and `unbindPlayerControllerSlotAfterUnavailableMs` (`0`, a duration or `Infinity`), for both `stopped-reporting` and `disconnected`. |
| The game sets the limits | `maxPlayerControllerSlots`, `maxTeams`, `maxPlayersPerTeam`. |
| A team is an ordered group of players | `mgr.teams`, `team.players`, `player.team`, `movePlayerToTeam`. The placement rule, close the gap and "full → Available" are in core (`packages/core/test/team.test.js`). Roster rows carry `teamNumber`, `orderInTeam` and `withinLimits`. Lowering a limit at runtime keeps everyone (`configureTeams`, `withinTeamLimit`, `withinPlayerLimit`). |
| The game's words for places | Core has none. `<uf-team team>` renders a team's players in order and takes the game's words in `labels.places`; `<uf-controller-roster>` takes `labels.places` and `labels.teams`; `<uf-player-controller>` prints the game's word as `position` and the lab's `order`. |
| One player leads (Host, 0.16) | `mgr.host`, `setHost`, `isHostController`, the host prompt (`hostPrompt`, `'host-prompt-changed'`, `dismissHostPrompt`, `takeHostWithController`) in core (`packages/core/test/host.test.js`); `<uf-host-prompt>` in the UI kit 0.11. The player navigator's mode menu and Energy Blade's own choices (mode, view, inset, hilt, light, debug, the results screen) follow the host's controller; both show the host prompt. |
| Events carry `{ slot }` | `mgr.on(…)`: `'player-controller-slot-bound'` `{ slot }`, `'player-controller-slot-unbound'` `{ slot, reason }`. |
| Apps | Energy Blade is 1 team of 4 and the multi overlay 1 team of 16. The player navigator sets its teams per mode as Tandemonium will: Ride together 1 × 2, Versus 2 × 2, Solo 1 × 1 (the Second place shown locked). A press joins the team the placement rule picks, ◀▶ and ▲▼ are `movePlayerToTeam`, and when every place is taken the controller stays Available. Its words for order 0 and 1 are First and Second. The multi overlay stays 1 × 16: it shows every controller's 3D model and has no places or teams to pick, so its one team only counts players. The three use only these names. Energy Blade's own players (`blade-players.js`) have the same shape; its phone controllers are its own records, not core's (core 0.15's `addPhoneController` is there for a game that wants core to hold its phones). All three keep a slot for 30 s after its controller became Unavailable, then unbind it (`apps/overlay/src/js/slot-grace.js`). |

**Details the model doesn't say**

- After a disconnect, the browser gives a returning device a new handle, so `slot.controller` is a new record for the same physical controller. The slot and the player are the same objects.
- `slot.id` is the id of the place the manager keeps the slot in (`P1`…). A later slot can have the same id. A slot takes the place with its player's number when that place is free.
- `mgr.controllers()` leaves out a pad the game refused (`padFilter`), though that pad is Available.
- A slot whose controller is disconnected is a row of `controllerRoster()` only with `{ includeUnavailable: true }`.
- A manager made with only `maxPlayerControllerSlots` has 2 teams of 2. An app with more than four players sets the team limits.
- `unbindPlayerControllerSlotAfterUnavailableMs`: Not set (`null`, the default), the manager keeps the rule it always had: a slot that holds its controller's WebHID source is unbound at once when that controller stops reporting (switched off), and every other slot is kept, a disconnected controller's too. `{ stoppedReporting: 0, disconnected: Infinity }` does the same for those slots and also unbinds a slot that does not hold the WebHID source.
- The manager keeps its slots in `maxPlayerControllerSlots` pre-made places (a private class, `Place`). No app sees one.

**Older names, removed in step 8 (core 0.14, UI kit 0.10, rooms-relay 0.4)**

None of these exists any more. The right column is what to use.

| Removed | Use |
|---|---|
| `Slot` (the exported class), `mgr.slots`, `mgr.getSlot(id)` | `mgr.playerControllerSlots` (the slots that exist); find one with `.find((s) => s.id === id)` |
| `slot.state` (`'empty'`, `'claimed'`, `'orphan'`) | no slot in the list, `slot.exists`, and `slot.controller.available` |
| `slot.connected` | `slot.controller.available` |
| `slot.unit`, `mgr.unitForSlot(slot)` | `slot.controller` |
| `slot.releaseReason` | the `reason` of `'player-controller-slot-unbound'` |
| `slot.claim()`, `slot.release()`, `slot.orphan()` | the manager's bind and unbind calls |
| `slot.bound`, `slot.binding`, `player.participation` | `slot.exists`, `slot.controller` / `slot.how` / `slot.boundAt`; a player has no state |
| `claimUnitForSlot(id, unit)`, and `bindPlayerControllerSlot(slot, controller)` with a pre-made place | `bindPlayerControllerSlot(player, controller)` |
| `claimPadForSlot(id, gamepad, pads)` | `bindPlayerControllerSlotToGamepad(player, gamepad, pads)` |
| `claimHidDeviceForSlot(id, device)` | `bindPlayerControllerSlotToHidDevice(player, device)` |
| `claimFirstAvailable(id, pads)` | `bindPlayerControllerSlotToFirstAvailableGamepad(player, pads)` |
| `releaseSlotToPool(id, now, reason)` | `unbindPlayerControllerSlot(slot, { reason, now })` |
| `autoClaimSuspended` | `bindPlayerControllerSlotOnPress` (the inverse) |
| `releaseSilentSeats`, `unbindPlayerControllerSlotWhenSilent` | `unbindPlayerControllerSlotAfterUnavailableMs` (`{ stoppedReporting: 0, … }` or `{ stoppedReporting: Infinity, … }`) |
| the option `slotIds`, the export `playerSlotIds` | the option `maxPlayerControllerSlots` (ids are `P1`…) |
| the options `silentAfterMs`, `releaseHoldMs`, `reclaimCooldownMs`, `twinClaimHoldMs` (also as `mgr.opts.…`, which now reads `undefined`) | `controllerUnavailableAfterMs`, `leaveGestureHoldMs`, `rebindCooldownMs`, `twinBindHoldMs`. A manager given a removed option name warns once (`console.warn`) and ignores it. |
| reads of the private `mgr.slots[n]._awaitingIdle` | `mgr.isWaitingForControllerIdle(player)` |
| the events `'claimed'`, `'released'`, `'orphaned'`, `'presence'`, `'player-controller-slot-disconnected'`, `'player-controller-slot-reconnected'` on a slot's own listeners; the fields `how` and `player` on the bound / unbound event data | `mgr.on`: `'player-controller-slot-bound'` `{ slot }`, `'player-controller-slot-unbound'` `{ slot, reason }`, `'controller-availability-changed'` |
| `ingestFrame()`'s `claimed`, `released`, `why` (with `'silent'`, `'twin'`) | its `bound` (slots) and `unbound` (`{ slot, reason }`, with `'unavailable'`, `'duplicate'`) |
| `ControllerUnit`, `mgr.units()`, `mgr.allUnits()` | `Controller`, `mgr.controllers()`, `mgr.allControllers()` |
| `unit.presence` (`'discovered'`, `'present'`, `'silent'`, `'gone'`), `unit.presenceSince`, `unit.connected`, `unit.slot`, `hidPresence()` | `controller.available`, `controller.unavailableBecause` (`'never-reported'`, `'stopped-reporting'`, `'disconnected'`), `mgr.playerControllerSlotOf(controller)` |
| `mgr.controllerAvailability()`, `mgr.isControllerAvailable()` | `controller.available` and `mgr.playerControllerSlotOf(controller)` |
| `unitForPad(index)`, `unitForDevice(device)` | `controllerForGamepad(gamepad)` (a Gamepad or its index), `controllerForHidDevice(device)` |
| `connectHidForSlot(id, { prompt })` | `connectHidDevice({ prompt, playerControllerSlot })` |
| `slotIdentity(slotOrId)` | `playerControllerSlotIdentity(slotOrId)` |
| reads of `mgr._hidPool`, `presentablePoolEntries()`, `isPresentableEntry()` | `hidEntriesWithoutPlayerControllerSlot()`, `hidEntryWithoutPlayerControllerSlot(device)`, `availableHidEntriesWithoutPlayerControllerSlot()`, `isHidEntryAvailable()` |
| `DEFAULT_SILENT_AFTER_MS` | `DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS` |
| `electronAutoRequestDevice()` (did nothing) | nothing |
| roster rows: `state` (`'connected'`, `'joined'`, `'seated'`, `'ready'`), `seat`, `connected`, `unitKey`; the option `seatOf` answering `{ seat }` | `slotted`, `position`, `ready`, `available`, `controllerKey`; `positionOf` answering `{ position }` |
| UI kit: `<uf-seat>`, `UfSeat`, `@usersfirst/ui/elements/uf-seat`, the `seat` attribute and property, the `uf-seat__*` class names, the keyframes `uf-seat-pop` / `uf-seat-bob` | `<uf-player-controller>`, `UfPlayerController`, `position`, `uf-player-controller__*`, `uf-player-controller-pop` / `-bob` |
| UI kit: `team.seats()` | `team.playerControllers()` |
| UI kit: the tones `captain` / `stoker`, the tokens `--uf-color-captain` / `--uf-color-stoker` | `first` / `second`, `--uf-color-first` / `--uf-color-second` |
| UI kit: roster rows with only `state` / `seat`, and the 0.6 words they got by default | rows with `slotted` / `position` / `ready`; the game's words through `roster.labels` |
| rooms-relay: `seatDecision()`, `SEAT_HOLD_MS` | `decideRoomPlayerEntry()`, `ROOM_PLAYER_HOLD_MS` |

`'rebound'` on a slot means it moved from Steam's XInput copy of a controller onto the controller's own WebHID source. It is not an older name.

Not renamed, because they are not public words of the model or because a stored or sent value depends on them: `poolDevice()` and `autoPoolApprovedHid()` (holding a WebHID device), the roster row `kind: 'pool'` and its `slotId`, `MAX_CONTROLLERS`, and the relay's stored key `seats` and field `releasedAt`.

## Words we don't use

- **Seat.** Not in the lab. A game may use it as its own word; Tandemonium does, for places on the bike. The element is `<uf-player-controller>`.
- **Position**, **place**, or a game's place names for where a player is in a team. In the lab it is the player's **order** in its team. A game maps the order to its own words.
- **Slot** on its own, **PlayerController** on its own (in Unreal that is the player's agent object). Say `PlayerControllerSlot`.
- **Slotted** as a controller state, **participation**, **presence**, **latent**, **discovered**, **silent**, **gone**, **orphan**, **claimed**, **released**, **active** (for "in a slot").
- **Remote** for a phone controller. **Hook up** and **plug in** for connecting a controller.

## Related

- `docs/controller-units.md`: how one physical controller is recognised across WebHID, the Gamepad API and Steam, in today's code
- `docs/PHONE-CONTROLLER-PLAN.md` (lab #177): phones as controllers
- lab #140 phones as a controller source, #101 the navigator screen, #137 shared rooms, #146 identity, #174 games site and TV play, #176 the refactor
