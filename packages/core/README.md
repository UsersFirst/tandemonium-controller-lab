# @usersfirst/controller-core

Vendor-agnostic gamepad drivers, WebHID sensor fusion, and the `ControllerManager` (players, controllers and PlayerControllerSlots) extracted from [Tandemonium](https://github.com/petegordon/Tandemonium).

## Subpath exports

| Specifier                                                  | What it exports                                                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@usersfirst/controller-core`                              | Barrel: `ControllerManager`, `SensorFusion`, all drivers + registry, `DEVICES`, `PROTOCOLS`, helpers     |
| `@usersfirst/controller-core/manager`                      | `ControllerManager`, `Player`, `Team`, `PlayerControllerSlot` + synthetic-gamepad helpers |
| `@usersfirst/controller-core/units`                        | `Controller` (one physical controller across its sources, Available or Unavailable), Steam XInput helpers |
| `@usersfirst/controller-core/sensor-fusion`                | `SensorFusion` (gyro orientation + bias calibration + drift correction)                                  |
| `@usersfirst/controller-core/roll-zero`                    | `RollZero` (what counts as level for this controller as it is held; three-free)                          |
| `@usersfirst/controller-core/swing`                        | Swing games (0.9): grip calibration (`heldRotation`, `recenterYaw`), swept hit test (`sweepSegment`), `TouchGate`, `SwipeDetector`; three-free |
| `@usersfirst/controller-core/device-identity`              | What a UI shows for a controller: `identifyGamepadId`, `identifyHidDevice`, `identityOf`, `connectionOf`, `glyphFamilyOf` |
| `@usersfirst/controller-core/drivers/controller-registry`  | Registry lookup (`getEntry`, `getDriver`, `identifyFromGamepadId`, `getGamepadQuirks`, ...)              |
| `@usersfirst/controller-core/drivers/base-driver`          | Abstract `ControllerDriver` (protocol interface)                                                         |
| `@usersfirst/controller-core/drivers/playstation-driver`   | PlayStation (DualSense + DualShock 4) protocol — gyro, accel, touchpad, lightbar. Registered under the `'dualsense'` protocol key. |
| `@usersfirst/controller-core/drivers/switch-pro-driver`    | Switch Pro protocol — IMU enable + gyro                                                                  |
| `@usersfirst/controller-core/drivers/xbox-driver`          | Xbox identity stub (Gamepad-API only on Chromium; no WebHID capabilities today)                          |
| `@usersfirst/controller-core/drivers/steam-controller-driver` | Steam Controller 2026 identity stub (placeholder for full Steam Input parsing)                        |

## What it does

`ControllerManager` keeps the controllers, the players, the teams the players are in, and the PlayerControllerSlots that bind a controller to a player, up to limits the game sets (`maxTeams`, `maxPlayersPerTeam`, `maxPlayerControllerSlots`). WebHID devices live in a separate pool; granting a device starts its own `SensorFusion` + synthetic-gamepad immediately, and a slot only takes ownership *when it is bound* (so "first to press" order is preserved). When the slot is unbound, the entry returns to the pool with fusion still running, so the next bind is seamless. See the original design in Tandemonium issues #222 / #224.

`SensorFusion` keeps orientation, gravity, stillness detection, and bias-calibration state internal — replacing ~250 lines of duplicated gyro math that used to live inside each consumer. Its algorithms are derived from [JibbSmart/GamepadMotionHelpers](https://github.com/JibbSmart/GamepadMotionHelpers) by Julian "Jibb" Smart (MIT) and the [GyroWiki](http://gyrowiki.jibbsmart.com/) write-ups; see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for the upstream license.

No bundler is required — this is plain ESM. Designed for direct use in Electron + browser contexts via importmap, as well as bundlers (Vite, webpack, esbuild) for web apps.

## Players, controllers and PlayerControllerSlots (0.11)

The manager follows the model of [`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md). Three entities, and only one has a state:

- A **controller** (`Controller`) is **Available** or **Unavailable**: `controller.available`. Why it is Unavailable is a diagnostic detail (`controller.unavailableBecause`: `'never-reported'`, `'stopped-reporting'`, `'disconnected'`).
- A **PlayerControllerSlot** is the binding of one controller to one player. It **exists from bind to unbind**. There is no empty slot and no slot state.
- A **Player** has zero or more PlayerControllerSlots and no state.

```js
const mgr = new ControllerManager({
  maxPlayerControllerSlots: 4,                       // the game's limit
  unbindPlayerControllerSlotAfterUnavailableMs: 0,   // a lobby: an Unavailable controller's slot is unbound at once
});

mgr.on((type, data) => {                             // or mgr.on('player-controller-slot-bound', (data) => …)
  if (type === 'player-controller-slot-bound') show(data.slot.player, data.slot.how);     // 'press' | 'qr' | 'code'
  if (type === 'player-controller-slot-unbound') hide(data.slot.player, data.reason);     // 'gesture' | 'unavailable' | 'left' | 'duplicate' | 'game'
  if (type === 'controller-availability-changed') {
    const slot = mgr.playerControllerSlotOf(data.controller);
    if (slot) data.available ? resume(slot.player) : pause(slot.player);                  // the slot is kept
  }
});

// A lobby: the first press on an Available controller with no slot makes a player and binds its slot.
mgr.ingestFrame(navigator.getGamepads(), performance.now());
mgr.controllers();              // every Available controller, and every Unavailable one a slot holds
mgr.playerControllerSlots;      // only the slots that exist: [{ player, controller, how, boundAt }]
mgr.players;                    // [Player { id: 'P1', number: 1, playerControllerSlots: [slot] }]

// A game that makes players itself (a Discord Activity), or a navigator screen:
mgr.bindPlayerControllerSlotOnPress = false;
const ann = mgr.addPlayer({ name: 'Ann' });                              // a player with no slots
const slot = mgr.bindPlayerControllerSlot(ann, controller, { how: 'qr' });   // creates the slot, or null if refused
mgr.joinPlayerWithController(controller);                                 // or: make the player and bind in one step
mgr.unbindPlayerControllerSlot(slot, { reason: 'left' });                 // the slot no longer exists
mgr.removePlayer(ann);

// Mid-game: keep slots while a controller is Unavailable, and pause.
mgr.unbindPlayerControllerSlotAfterUnavailableMs = Infinity;              // or a duration: 30_000
mgr.removePlayerWhenLastPlayerControllerSlotUnbound = false;              // a score outlasts a controller swap
```

| Name | What it does |
|---|---|
| `controller.available` | `true` or `false`. |
| `controller.unavailableBecause` | `'never-reported'`, `'stopped-reporting'`, `'disconnected'`, or `null` while Available. |
| `controller.msSinceLastReport` | Time since its last report (as of the last `ingestFrame`); `Infinity` if it never reported. |
| `mgr.controllers()` | Every Available controller the game can use, and every controller a slot holds. `mgr.allControllers()` adds the rest (diagnostics). |
| `mgr.players` | The players. Each has `id`, `number`, `playerControllerSlots` and whatever the game put on it. |
| `mgr.playerControllerSlots` | Every slot that exists. Each has `player`, `controller`, `how`, `boundAt`. |
| `mgr.addPlayer({ id?, number?, …})`, `mgr.removePlayer(player)` | A player with no slots; removing one unbinds its slots first. |
| `mgr.bindPlayerControllerSlot(player, controller, { how })` | Creates the slot and returns it. `null` when the controller is already in a slot, the limit is reached, or the player isn't one of `mgr.players`. Also `…ToGamepad(player, gamepad, pads)`, `…ToHidDevice(player, device)`, `…ToFirstAvailableGamepad(player, pads)`. |
| `mgr.joinPlayerWithController(controller, { how })` | Makes a player and binds its slot. Returns the player, or `null`. |
| `mgr.unbindPlayerControllerSlot(slot, { reason, cooldown })` | Removes the slot. A deliberate leave (`'gesture'`, `'left'`) arms the re-bind cooldown on that controller; `'unavailable'`, `'duplicate'` and `'game'` don't. `cooldown: true` / `false` overrides the reason. |
| `mgr.playerControllerSlotOf(controller)` | The slot that holds it, or `null`. |
| `mgr.on(fn)` / `mgr.on(type, fn)` | `'player-controller-slot-bound' { slot }`, `'player-controller-slot-unbound' { slot, reason }`, `'controller-availability-changed' { controller, available, unavailableBecause }`. |
| `mgr.bindPlayerControllerSlotOnPress` | Setting: does a fresh press bind a slot? |
| `mgr.controllerUnavailableAfterMs` | Setting: the detection time (4000). Also the option of the same name. |
| `mgr.unbindPlayerControllerSlotAfterUnavailableMs` | Setting: how long a slot is kept after its controller became Unavailable. `0`, a duration, `Infinity`, `{ stoppedReporting, disconnected }` (0.13: one of those for each cause), or `null`. |
| `mgr.controllerForGamepad(gamepad)`, `mgr.controllerForHidDevice(device)` | (0.13) The controller a Gamepad API pad or a WebHID device belongs to, or `null`. `gamepad` is a Gamepad or its `index`. |
| `mgr.isWaitingForControllerIdle(player)` | (0.13) `true` from the moment the player's last slot was unbound until the next `ingestFrame()` sees no button held. Takes a player or a player's number. While it is `true`, a bind from code for that player gets another `slot.id` than the one with the player's number, so a game that needs the two to match binds when it is `false`. |
| `mgr.connectHidDevice({ prompt, playerControllerSlot })` | (0.13) Connect a WebHID controller from a Connect button. Returns the device, or `null`. |
| `mgr.playerControllerSlotIdentity(slot)` | (0.13) What to call the controller in a slot: `{ name, shortName, glyphFamily, swapAB, entry }`. |
| `mgr.maxPlayerControllerSlots` | Setting: how many slots can exist. |
| `mgr.removePlayerWhenLastPlayerControllerSlotUnbound` | Setting: `true` (default) removes a player with its last slot. |

**A slot.** While it exists a `PlayerControllerSlot` also gives the controller's WebHID side, which is what a view needs: `slot.driver`, `slot.fusion`, `slot.synthetic`, `slot.hidDevice`, `slot.gamepadIndex`, `slot.effectiveGamepad(pads)`, `slot.ringPct` (the leave gesture) and `slot.on((slot, event, data) => …)` for `'ring'`, `'hid-bound'`, `'hid-unbound'`, `'calibration-start'`, `'rebound'` and its own `'player-controller-slot-unbound'`. After unbind `slot.exists` is false and those read null; `player`, `controller`, `how` and `boundAt` stay readable. `slot.id` is the id of the place it takes among `maxPlayerControllerSlots` (`'P1'`…); a later slot can reuse it.

**The time setting.** `unbindPlayerControllerSlotAfterUnavailableMs` as a number covers both ways a slotted controller becomes Unavailable (it stopped reporting, or it disconnected), and the slot is unbound with reason `'unavailable'` when the time runs out. As `{ stoppedReporting, disconnected }` (0.13) it gives each cause its own time. `null`, the default, is the behaviour before this setting: a controller that stopped reporting follows the older yes/no `releaseSilentSeats` (default: unbound at once), and a disconnected controller's slot is kept until something unbinds it.

**A controller that comes back.** If its slot still exists it plays on in the same slot for the same player, with no press, and there is no bound event. A browser gives a returning device a new handle, so `slot.controller` is then a new record of the same physical controller.

The browser can't tell identical controllers apart, so a controller goes back with no press only when it is the one controller of its model not in use. When an identical controller is Available with no slot (WebHID or Gamepad API), the returning one presses a button to go back. A controller that was already connected when the slot's controller went away is never taken for it.

**The re-bind cooldown** (`opts.rebindCooldownMs`, 1.5 s) follows the unbind reason: only a deliberate leave (`'gesture'`, `'left'`) arms it, and it holds off only that controller's next press, never another controller binding a free slot.

## Teams (0.12)

A **Team** is an ordered group of players ([`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md), *Team*). The manager makes `maxTeams` teams, each holding up to `maxPlayersPerTeam` players, and enforces both. It counts players, not slots: a player with two controllers takes one place. Defaults: **2 teams of 2 players**.

```js
const mgr = new ControllerManager({ maxPlayerControllerSlots: 4, maxTeams: 1, maxPlayersPerTeam: 4 });   // Energy Blade: one co-op team of four

mgr.teams;                          // [Team { id: 'T1', number: 1, players: [p1, p2] }, …]: they exist as configured, empty ones too
player.team;                        // its Team; its order is player.team.players.indexOf(player)
mgr.teamForNewPlayer();             // the team the default rule picks, or null when every team is full
mgr.addPlayer({ team: mgr.teams[1] });                     // the game names the team (Versus: the bike the player chose)
mgr.joinPlayerWithController(controller, { team: 'T2' });  // a Team, or its id
mgr.movePlayerToTeam(player, 'T1', { order: 0 });          // to another team, or to another order in its own

mgr.on('player-added-to-team', ({ player, team }) => …);
mgr.on('player-removed-from-team', ({ player, team, reason }) => …);   // 'player-removed' | 'moved'
mgr.on('controller-refused', ({ controller, reason }) => …);           // 'no-team-has-room': it stays Available
```

- **The order is the place.** The lab has no name for a player's place in a team. A game maps the order to its own words (index 0 First, index 1 Second, say). Tandemonium passes Captain / Stoker as labels.
- **Close the gap.** When a player leaves a team (removed, or moved), the players after it move up.
- **Where a new player goes.** The first team with no players; otherwise the team with the fewest players that still has room (ties: the first such team). `addPlayer` and `joinPlayerWithController` take `team` to name it instead.
- **Every team full.** A press that would make a player binds no slot: the controller stays Available, and the manager sends `'controller-refused'` (at most once a second per controller). `addPlayer` and `joinPlayerWithController` return `null`.
- **With `maxPlayerControllerSlots`.** Both limits apply; whichever is reached first refuses. `maxPlayerControllerSlots` counts slots (a player with two controllers has two), the team limits count players. A manager made with only `slotIds` or `maxPlayerControllerSlots` gets 2 × 2: for four places or fewer that changes nothing. An app with more than four players sets the team limits (the lab's multi overlay: 1 × 16).
- **A player with no slots keeps its place** (`removePlayerWhenLastPlayerControllerSlotUnbound: false`) and still counts. When the last slot takes the player (the lobby default, or the slot time after its controller became Unavailable), it leaves its team; the team event comes before `'player-controller-slot-unbound'`.
- **Changing the teams while players exist** is `mgr.configureTeams({ maxTeams, maxPlayersPerTeam })` (Tandemonium: 1 × 2 in its menus, 2 × 2 for Versus). Setting `maxTeams` or `maxPlayersPerTeam` is the same call. **Limits govern joining, never removal** (the owner's rule): growing makes the new teams, empty, at once. Lowering a limit never unbinds, removes or moves anyone. A team past `maxTeams` keeps its players and their slots and is listed after the teams within the limit; players past `maxPlayersPerTeam` stay in their team after the others, in order (close the gap still applies, so a player can move back within it). "Past the limit" is worked out from the current limits, never stored: `team.withinTeamLimit`, `player.withinPlayerLimit`. Whether such players play is the game's decision (Tandemonium leaving Versus: team 2 watches). New players join only teams within the limits, and a team at or over its size takes none (a press leaves the controller Available). A team past `maxTeams` that empties goes away; raising the limit again brings a team that kept its players back, with the same players in the same order.

- **Roster rows** of a slot carry `teamNumber`, `orderInTeam` and `withinLimits` (null on rows with no slot).

| Name | What it does |
|---|---|
| `mgr.teams` | The teams, in order. Each has `id` (`'T1'`…), `number`, `players` (in order, a copy) and `full`. |
| `mgr.maxTeams`, `mgr.maxPlayersPerTeam` | Settings (options of the same name): how many teams, how many players each holds. Defaults 2 and 2. |
| `player.team` | The player's team, or `null`. |
| `mgr.teamForNewPlayer()` | The team the default rule picks, or `null`. |
| `mgr.addPlayer({ team })`, `mgr.joinPlayerWithController(controller, { team })` | Name the team. `null` when it is full. |
| `mgr.movePlayerToTeam(player, team, { order })` | Moves a player; `false` when the other team is full. |
| `mgr.configureTeams({ maxTeams, maxPlayersPerTeam })` | Changes the limits at runtime. Never unbinds, removes or moves anyone. |
| `team.withinTeamLimit`, `player.withinPlayerLimit` | False for a team past `maxTeams` / a player past `maxPlayersPerTeam` after a limit was lowered. Worked out, not stored. |
| `'player-added-to-team'`, `'player-removed-from-team'`, `'controller-refused'`, `'teams-configured'` | Team events, heard with `mgr.on`. |

### Changed in 0.17.1

Fix: **frozen motion** (Tandemonium #822). Steam can take over a controller's motion sensor while its reports keep arriving over WebHID: the buttons work and the six motion values stop changing. The last lean then held forever, and a calibration during it learned the frozen value as the stillest zero ever seen.

- `slot.motionFrozen` (and the entry's): true after 250 ms of reports in which no motion value changed. Don't steer by `slot.fusion` meanwhile. A sensor at rest never reads as frozen, because its noise still changes the values.
- Frozen samples are not fed to the fusion, and a calibration under way starts again when motion returns.
- `SensorFusion.resumeFrom(ax, ay, az, accelScale)`: when motion returns, down is taken from the accelerometer at once.
- Both moments are logged as warnings ("Motion froze", "Motion is back after … ms").

### Changed in 0.17.0

Additive: **the Steam Input check** (`src/steam-input.js`). Under Steam a DualSense, DualShock 4 or Switch Pro that Steam Input holds reaches the page only as Steam's virtual XInput pad: no motion sensors, and a pad id that says "Xbox 360". A playtester's DualSense showed up as "Xbox Wireless (BT)" with gyro steering "not available" for exactly this reason.

- **The check.** `mgr.steamInputCheck({ pads, launch, appName })` (or the pure `steamInputCheck({ steamMap, controllers, pads, launch })`) returns a plain report: `verdict` (`'not-steam'`, `'ok'`, `'steam-holds-gyro'`), a `summary` sentence, the `steps` a player takes, `held` (motion controllers Steam lists that WebHID does not read, by type), and the slots, controllers and pads behind it. `steamInputCheckText(report)` is the same as text for a log or the clipboard. A controller counts as held when Steam's slot map lists more controllers of its family than WebHID reads, so the verdict is known at launch, before any press.
- **A held controller is named for what it is.** `controller.heldBySteam` is true for a pad-only controller whose Steam slot is a PS4, PS5 or Switch Pro type. Its `identity`, its slot's (`playerControllerSlotIdentity`) and its roster row are then `DualSense (Steam Input)` (PlayStation prompts) instead of the first Xbox entry; `identity.entry` stays `null`, so it has none of our capabilities, and `identity.viaSteamInput` is `true`. Xbox pads, unknown types and Steam Controllers keep their identity.
- **What Steam said at launch.** `parseSteamLaunch(env)` reads `SteamAppId` and `EnableConfiguratorSupport` (the mask of controller types Steam Input is on for in this launch; not in Valve's public docs, so it is shown as evidence and the slot map decides). `steamControllerSettingsUrl(appId)` is the `steam://controllerconfig/<appid>` link.
- **What an app cannot do.** Steam has no call that lets a running game switch Steam Input off. The fixes are the game's Steamworks settings (per app id, per controller type) and the player's own setting for the game, which the app can open with the link above.

The lab's **Steam Input check** window (tray menu, `apps/overlay/src/steam-input.html`) renders the report for the controllers here, and replays the cases without Steam (`?show=held`).

### Changed in 0.16.0

Additive: **Host** (lab #196, `docs/CONTROLLERS-AND-PLAYERS.md`, *Host*). One player leads the game: the host's controller drives the game's menus (the keyboard and mouse drive them too; they are not lab controllers). The role is on the Player, so it survives that player's controller changing, and at most one player has it.

- **Who is the host.** When there is no host, the next player to join becomes the host (`addPlayer`, `joinPlayerWithController`, or a press that binds a slot), so the first player to join is. The game can name another (`setHost`).
- **It never passes on its own, and taking it is explicit** (owner's decisions). When the host's controller has been Unavailable for `hostPromptAfterUnavailableMs` (10 s, `HOST_PROMPT_AFTER_UNAVAILABLE_MS`, counted from the moment it became Unavailable, never from its last input), the **host prompt** shows: `'host-prompt-changed'` `{ shown: true, reason: 'unavailable' }`. It shows only while another controller that could take the role is here (`hostTakerConnected()`: any Available controller other than the host's, a phone controller too); with none (a solo player) there is no prompt, and one connecting later brings it then. The host's controller coming back ends it (`'returned'`) and nothing changes. Otherwise **only the confirm button** takes the role: A on Xbox, Steam and other pads, ✕ on PlayStation, the right face button in Nintendo order (`controller.confirmButton`). Pedals, bumpers, sticks, the d-pad and other buttons never do. Its controller's player becomes the host (`'host-changed'` reason `'prompt'`); a controller in no slot is first bound to a new player by the free-place rule (a press refused because every team is full changes nothing. While any host prompt shows, a free controller joins only with the confirm button (or a phone's Become host): other presses do nothing then (no join, no seat, no refusal); outside a prompt joining is unchanged). A button already held when the prompt shows is no press.
- **The host leaving** (its last slot unbound, or the player removed) while other players stay shows the "left" prompt at the next frame (while a controller that could take it is here). It has **no DONE**: it stays until a controller takes the role (a free controller's confirm joins it and takes the role) or the game joins a player itself (who becomes the host). With no player left there is no prompt: the next player to join is the host. A game that removes the host and joins another player in one go shows no prompt; core unbinding Steam's XInput twin of a controller another slot holds hands the role to that slot's player.
- **DONE** (`dismissHostPrompt()`) ends the "unavailable" prompt, or cancels it in the first 10 s: nothing takes the role after that, and the prompt comes back only when the host's controller is Available again and is then lost again (or there is a new host). It returns `false` on "left".
- A phone controller takes the role with a "Become host" button the game shows on the phone: the game calls `takeHostWithController(phone)`. Core reads the confirm button on WebHID and Gamepad API controllers itself; `takeHostOnPress: false` leaves it to the game too. A game that cannot carry out a take (Tandemonium moving the controller into Player 1, refused) names the host back with `setHost` and calls `showHostPrompt(reason)` to show it again at once.

| Name | What it does |
|---|---|
| `mgr.host` | The host (a `Player`), or `null`. |
| `mgr.setHost(player)` | Names the host (`null` for nobody); ends the prompt. `false` for a player that is not one of `mgr.players`. |
| `mgr.isHostController(controller)` | Should this controller drive the menus? `true` when a slot of the host holds it. |
| `mgr.hostControllers()` | The controllers in the host's slots. |
| `mgr.hostControllerUnavailableSince` | When the host's controller became Unavailable (frame time), or `null`. |
| `mgr.hostTakerConnected()` | Is a controller here that could take the role (any Available one that is not the host's, a phone controller too)? The prompt needs one. |
| `mgr.showHostPrompt(reason)` | Shows the prompt again at once (a take the game undid). `false` with no players or one showing. |
| `controller.confirmButton`, `controller.backButton` | The menu confirm / back button's standard-mapping index (null for a phone). Only confirm takes the host. |
| `mgr.hostPrompt` | `{ reason: 'unavailable' \| 'left', since, host }` while the prompt shows, else `null`. |
| `mgr.dismissHostPrompt()` | DONE ("unavailable" only; `false` on "left"). |
| `mgr.takeHostWithController(controller)` | Taking the role on purpose while the prompt shows (a phone's Become host button): that controller's player becomes the host. Returns it, or `null`. |
| `mgr.hostPromptAfterUnavailableMs`, `mgr.takeHostOnPress` | Settings (options of the same name): 10 000 and `true`. |
| `'host-changed'` | `{ host, previous, reason, controller? }`: `'joined'`, `'game'`, `'prompt'` (with the controller that pressed), `'removed'`. Sent after `'player-controller-slot-bound'` / `'-unbound'`. |
| `'host-prompt-changed'` | `{ shown, reason, host }`: shown with `'unavailable'` or `'left'`; ended with `'returned'`, `'taken'`, `'dismissed'`, `'game'` or `'no-players'`. |

The prompt only offers a way back: core unbinds nothing and keeps every slot as `unbindPlayerControllerSlotAfterUnavailableMs` says. Nothing changes for an app that reads none of this, apart from the two new events.

One small change that is not only additive: a game unbinding a slot kept for a disconnected pad (`bound-gone`) no longer leaves that place waiting for the controller to be seen idle (nothing on a controller that is gone can be held, and it is not there to be seen). A game putting another controller in that place, as Tandemonium does from the host prompt, can bind it at once. A phone place already worked this way.

### Changed in 0.15.0

Additive: **phone controllers.** A phone is a controller like any other (`docs/CONTROLLERS-AND-PLAYERS.md`, *Phones are controllers*), so it can hold a real PlayerControllerSlot. Core cannot find a phone (it reaches the game through the game's own relay), so the game adds it and says whether it is connected:

| Name | What it does |
|---|---|
| `mgr.addPhoneController({ name, available })` | Adds a phone controller and returns its `Controller` (`kind` and `connection` are `'phone'`). Available unless `available: false`. |
| `mgr.setPhoneControllerAvailable(controller, available)` | The phone is connected, or not (`unavailableBecause` `'disconnected'`). Sends `'controller-availability-changed'` when that changes. |
| `mgr.removePhoneController(controller, { reason })` | The game let the phone go: its slot is unbound (reason `'game'` unless given) and the controller is forgotten. |
| `mgr.phoneControllers()` | The phone controllers the game added, Available or not. |
| `controller.kind` | `'phone'`, `'webhid'` or `'gamepad'`. New on every controller. |

The game binds a phone from code: `joinPlayerWithController(phone, { how: 'qr' })`, or `bindPlayerControllerSlot(player, phone)`. From then on the lab's rules hold for it as for any controller: its slot takes a place, so a press binds the next free place and never the phone's; the team limits count its player, so a press that would make one player too many is refused and that controller stays Available; a controller is in one slot; and its slot is kept while it is Unavailable as `unbindPlayerControllerSlotAfterUnavailableMs` says (not set: until the game unbinds it), and plays on when it is Available again. Unbinding a phone's slot does not wait for idle (nothing core reads is held on a phone), so its place is free for a bind from code at once. Core never binds a phone on a press and never reads its buttons: the phone's input is the game's. `controllerRoster()` lists an Available phone in no slot as a row of kind `'phone'`, and a phone in a slot as that slot's row (`connection: 'phone'`). Nothing changes for an app that adds no phone.

### Changed in 0.14.0

**Breaking: every older name is removed** (step 8 of lab #176). The package has only the names of [`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md); that page's table *Older names, removed in step 8* gives each removed name and what to use. In short:

- No `Slot`, `mgr.slots` or `mgr.getSlot(id)`. `mgr.playerControllerSlots` lists the slots that exist; a slot has `exists`, `player`, `controller`, `how`, `boundAt` and no state. The pre-made places are private.
- No `claim…` or `releaseSlotToPool`. Bind for a player: `bindPlayerControllerSlot(player, controller)`, `…ToGamepad(player, gamepad, pads)`, `…ToHidDevice(player, device)`, `…ToFirstAvailableGamepad(player, pads)`; unbind with `unbindPlayerControllerSlot(slot, { reason, now })`. A slot takes the place with its player's number (`addPlayer({ id: 'P2', number: 2 })` binds in `P2`) when that place is free.
- No `autoClaimSuspended`, `releaseSilentSeats` or `unbindPlayerControllerSlotWhenSilent`. `bindPlayerControllerSlotOnPress` and `unbindPlayerControllerSlotAfterUnavailableMs`. Not set (`null`, the default), the manager keeps the rule it always had: a slot that holds its controller's WebHID source is unbound at once when that controller stops reporting (switched off), and every other slot is kept, a disconnected controller's too. `{ stoppedReporting: 0, disconnected: Infinity }` does the same for those slots and also unbinds a slot that does not hold the WebHID source. This is exactly what `releaseSilentSeats: true` did.
- The options are `maxPlayerControllerSlots` (no `slotIds`), `controllerUnavailableAfterMs`, `leaveGestureHoldMs`, `rebindCooldownMs`, `twinBindHoldMs`; `mgr.opts` has them under those names, readable and writable at any time, and has no older name (`mgr.opts.reclaimCooldownMs` is `undefined`). A manager given a removed option name warns once with `console.warn`, names the option to use, and ignores it; `controllerRoster()` does the same for `seatOf`.
- A slot's own listeners (`slot.on`) hear `'ring'`, `'calibration-start'`, `'hid-bound'`, `'hid-unbound'`, `'rebound'`, `'hid-report'` and `'player-controller-slot-unbound'`; no `'claimed'`, `'released'`, `'orphaned'`, `'presence'`, `'-disconnected'` or `'-reconnected'`. Availability is the manager's `'controller-availability-changed'`.
- `ingestFrame()` returns `{ bound, unbound }` only.
- A controller is a `Controller` (no `ControllerUnit`), with `available` and `unavailableBecause`; no `presence`, `connected` or `slot`. `mgr.controllers()`, `mgr.allControllers()`, `controllerForGamepad`, `controllerForHidDevice`.
- Roster rows have `slotted`, `available`, `position`, `ready` and `controllerKey`; no `state`, `seat`, `connected` or `unitKey`, and the option is `positionOf`.

Nothing else changed: no behaviour, timer or default is different for an app that already used these names.

### Changed in 0.13.0

Additive. This release gave the last older calls a name in the model's words, so a game could leave every older name before they were removed (0.14).

| New in 0.13 | The older name it replaced (removed in 0.14) |
|---|---|
| `mgr.controllerForGamepad(gamepad)`: a Gamepad or its `index` | `mgr.unitForPad(index)` |
| `mgr.isWaitingForControllerIdle(player)`: a player or its number | reading the private `mgr.slots[n]._awaitingIdle` |
| `mgr.controllerForHidDevice(device)` | `mgr.unitForDevice(device)` |
| `mgr.connectHidDevice({ prompt, playerControllerSlot })` | `mgr.connectHidForSlot(slotId, { prompt })` |
| `mgr.playerControllerSlotIdentity(slot)` (a slot, or its id) | `mgr.slotIdentity(slotOrId)` |
| `mgr.hidEntriesWithoutPlayerControllerSlot()` | reading `[...mgr._hidPool.values()]` / `mgr._hidPool.size` |
| `mgr.hidEntryWithoutPlayerControllerSlot(device)` | reading `mgr._hidPool.get(device)` |
| `mgr.availableHidEntriesWithoutPlayerControllerSlot()` | `mgr.presentablePoolEntries()` |
| `isHidEntryAvailable(entry, now, controllerUnavailableAfterMs)` | `isPresentableEntry(…)` |
| `Controller` (the class) | `ControllerUnit` |
| `DEFAULT_CONTROLLER_UNAVAILABLE_AFTER_MS` | `DEFAULT_SILENT_AFTER_MS` |
| options `leaveGestureHoldMs`, `rebindCooldownMs`, `twinBindHoldMs`, `controllerUnavailableAfterMs`. On `mgr.opts` in 0.13 each was the same value as its older name. | `releaseHoldMs`, `reclaimCooldownMs`, `twinClaimHoldMs`, `silentAfterMs` |
| `controllerRoster(pads, { positionOf })`, answering `{ player, position, ready }` | the option `seatOf`, answering `{ player, seat, ready }` |
| roster rows: `position`, `ready`, `controllerKey` (and `available`, `slotted` since 0.11) | `seat`, `state`, `unitKey`, `connected` |
| `ingestFrame()` returns `bound` (the slots created) and `unbound` (`{ slot, reason }`) | its `claimed`, `released` and `why` |

- **One setting takes one more value.** `unbindPlayerControllerSlotAfterUnavailableMs` can be `{ stoppedReporting, disconnected }`: the time for each cause of Unavailable, each `0`, a duration or `Infinity` (a cause left out is kept). `{ stoppedReporting: 0, disconnected: Infinity }` is what the manager does while the setting is `null` (for a slot that holds its controller's WebHID source; it also unbinds one that does not, which `null` keeps), so a lobby can now ask for it by name (free the place of a controller that was switched off; keep the slot of one that disconnected). A number still covers both causes.
- A WebHID **entry** (what the three `hidEntr…` calls return) has `device`, `driver`, `fusion`, `synthetic` (its gamepad-shaped input) and `hidActiveSince`. While a slot holds the device, read the same from the slot (`slot.hidDevice`, `slot.driver`, …).
- Not renamed, because the model has no word for them yet: `poolDevice(device)`, `autoPoolApprovedHid()`, and the roster row's `kind: 'pool'`.

### Changed in 0.12.1

- Fixed (lab #186): the older API read a WebHID-only controller (no Gamepad pad of its own, such as a Steam Controller on its Puck) as connected after the browser reported it disconnected. `slot.connected`, on the pre-made place and on the PlayerControllerSlot, and the roster row's `connected` now read `false` until it returns, as `controller.available` already did. Only the reading changed: the slot is kept as before, its `state` stays `'claimed'`, the same events are sent, and the controller goes back to its slot with no press. An app whose disconnect pause reads `slot.connected` now pauses for this controller too.

### Changed in 0.12.0

- New: teams (above), `Team` in the barrel and `./manager`.
- `addPlayer` returns `null` when the team it would join is full (default: a fifth player). It returned `null` only for a taken id.
- A press that would make a player is refused when every team is full, with `'controller-refused'`. With the defaults that is a fifth player; an app that makes more players by press sets the team limits.

### Changed in 0.11.0

Only names that came in with 0.10 changed; nothing older did.

- `mgr.playerControllerSlots` lists only slots that exist (it listed every pre-made place). `PlayerControllerSlot` is its own class; `Slot` is no longer the same class under an older name.
- `bindPlayerControllerSlot(player, controller)` takes a player (it took a pre-made place), and the `…ToGamepad` / `…ToHidDevice` / `…ToFirstAvailableGamepad` variants all return the slot or `null`.
- Deprecated, still working until step 8 of lab #176 (no console warning): `player.participation` (`'joined'` while a slot holds an Available controller, `'waiting'`, `'left'` once removed), `mgr.controllerAvailability()` and `mgr.isControllerAvailable()` (`'available'` means Available and in no slot), `slot.bound` and `slot.binding` (on a PlayerControllerSlot and on a pre-made `Slot`), `mgr.unbindPlayerControllerSlotWhenSilent` (the same as `releaseSilentSeats`), the events `'player-controller-slot-disconnected'` and `'-reconnected'` (`{ presence }`, on a slot's own listeners only; new code uses the manager's `'controller-availability-changed'`), `bindPlayerControllerSlot(slot, controller)` with a pre-made `Slot` (binds that place and returns it), and `how` / `player` on the bound and unbound events (not enumerable). The private `_attachEntryToSlot` and `_findClaimedUnboundSlotForEntry` are kept too.
- Not kept, because the model changed what they meant: `Slot` is no longer the same class as `PlayerControllerSlot`; `mgr.playerControllerSlots` no longer lists empty pre-made places (use `mgr.slots`); and the unbound event's reason for a controller that stopped reporting is `'unavailable'`, not `'silent'` (`Slot.releaseReason` keeps `'silent'`).
- Removed: the roster row field `availability` (rows have `available` and `slotted`).
- The bound and unbound events carry `{ slot }` and `{ slot, reason }`. The reasons `'silent'` and `'twin'` are now `'unavailable'` and `'duplicate'` (`Slot.releaseReason` keeps the older words).
- Fixed: a controller coming back no longer takes an identical controller's place. With three identical DualSenses (two joined, one spare), when one joined DualSense dropped, the spare was pulled into its slot. Now a controller that was already connected when the slot's controller went away is never taken for it; a returning controller goes back with no press only when it is the one controller of its model not in use, and presses a button to go back when identical spares are present. This holds with `bindPlayerControllerSlotOnPress` on or off, for WebHID entries and Gamepad API pads; with presses on, the spare's press binds a slot of its own.
- Changed: the re-bind cooldown (`reclaimCooldownMs`) follows the unbind reason. Only a deliberate leave (`'gesture'`, `'left'`, the older `releaseSlotToPool`) arms it; `unbindPlayerControllerSlot` with `'unavailable'`, `'duplicate'` or `'game'` (the default) no longer does, so a controller the game unbound presses straight back in. `unbindPlayerControllerSlot(slot, { cooldown: true })` (also on `removePlayer`) asks for it explicitly. The cooldown is now kept per controller (its Gamepad index, its WebHID device), not per slot: before, a WebHID press waited up to 1.5 s whenever the first free slot was cooling down, even from a different controller.
- Fixed: `bindPlayerControllerSlotOnPress` set to false (`autoClaimSuspended` true) governs only binding a new slot. A controller going back to the slot it already has is never gated: a WebHID controller that disconnects and returns gets its WebHID source (the gyro) back in its kept slot, and a WebHID slot adopts its own Gamepad pad. Before, with presses binding no new slot (a full game, a navigator screen), a returning Steam Controller or a DualSense whose WebHID handle came back after its pad was never re-attached, and its slot ran out its time.

## One controller, one unit (0.7)

A pad can reach the page through WebHID, a live or **frozen** Gamepad-API pad, and Steam's virtual XInput twin at once. `ControllerManager` folds those into one `Controller` per physical controller, every frame, and binding, the roster and `controllers()` work on them: one controller is one row, one card, one slot. Each is Available or Unavailable, so a Steam Controller switched off on a Puck that stays connected is Unavailable (`'stopped-reporting'`; and by default its slot is unbound) instead of slotted forever.

```js
const mgr = new ControllerManager({ maxPlayerControllerSlots: 4 });
// each frame, before ingestFrame (only under Steam; null otherwise):
mgr.setSteamInputMap(window.steam?.input?.getXInputMap?.() ?? null);
const { bound, unbound } = mgr.ingestFrame(navigator.getGamepads(), performance.now());
// bound: the slots created this frame. unbound: [{ slot, reason }], reason 'unavailable' | 'duplicate' | 'gesture':
// tell the lobby screen whose slot was unbound and why (the 'player-controller-slot-unbound' event says the same)

for (const u of mgr.controllers()) {    // one per physical controller, slotted ones included
  u.key; u.identity.shortName; u.available; mgr.playerControllerSlotOf(u);
  u.sources;                            // [{ kind: 'webhid' | 'gamepad' | 'steam-xinput', … }]
  u.frame();                            // its input as ONE gamepad (OR of live sources)
}
mgr.bindPlayerControllerSlot(player, u);    // a navigator screen binds a slot to a controller, never a raw source
mgr.isTwinPad(gp);                      // Steam's echo of a controller we already read
mgr.unbindPlayerControllerSlotAfterUnavailableMs = state === 'lobby' ? 0 : Infinity;
                                        // keep slots mid-game, unbind on lobby screens
```

The model, the platform facts it encodes and the 0.6 → 0.7 migration: [`docs/controller-units.md`](../../docs/controller-units.md).

## The roll zero: what counts as level (0.8)

`gravityRollRadians()` cannot drift, but a consumer still needs a zero: the roll that means "no lean" for the way this player holds the controller. The lab owns it now (#112), so every consumer agrees and none has to guess when the controller is at rest.

```js
const fusion = slot.fusion;   // a PlayerControllerSlot

// "Recenter" button: the way it is held right now is level.
const r = fusion.setRollZero();
if (!r.still) showHint('Hold the controller steady to centre it');   // it was committed, and it says it moved

// A fixed moment the game chose (a countdown): take the zero at the next still moment instead.
fusion.rollZero.onResult = (r) => console.log(r.source, r.still, r.zero);
fusion.requestRollZero({ timeoutMs: 3000, fallback: 'best' });       // or 'keep'

// Every frame: roll from the zero. Deadzone, sensitivity and smoothing stay in the game.
const lean = fusion.rollRelativeRadians();
```

- **Still** means the accelerometer's own roll stayed within 1.5 degrees for 400 ms. A zero taken at rest is that roll, and the tracked gravity vector is put on it, so `rollRelativeRadians()` reads 0 at once and stays there. This matters after `reset()`: the gravity roll takes seconds to come back to the real pose, and a zero read from it in that time is wrong by the whole tilt.
- **Not still**: `setRollZero()` commits the roll of that moment and returns `still: false`. `requestRollZero()` keeps waiting; at the timeout it uses its steadiest window (`source: 'best'`, `still: false`) or leaves the old zero (`fallback: 'keep'`, `source: 'kept'`).
- `reset()` keeps the zero (it is the grip, not fusion state). `clearRollZero()` forgets it.
- Roll only. Pitch and yaw have no zero here; yaw has `recenter()` and the at-rest yaw return.
- `RollZero` by itself (`@usersfirst/controller-core/roll-zero`) has no three dependency: feed it a roll and a time with `sample(roll, nowMs)`.

## Showing controllers in a UI: identity and roster

Lobby screens, controller lists and button prompts all need the same three things about a controller. Core answers them once, so the lab lobby and Tandemonium stop naming controllers per screen (see [`docs/UI-KIT-TV-COMPONENTS.md`](../../docs/UI-KIT-TV-COMPONENTS.md) §1–2).

```js
import { identifyGamepadId } from '@usersfirst/controller-core/device-identity';
identifyGamepadId(gp.id);
// → { name: 'Sony DualSense', shortName: 'DualSense', glyphFamily: 'playstation', swapAB: false, entry }

manager.playerControllerSlotIdentity(slot);   // same shape; prefers the attached HID driver's entry (a GameSir
                                              // Super Nova reads as a Sony pad until its HID handle is attached)

manager.controllerRoster(navigator.getGamepads(), {
  // The app's own words: core passes `position` through and never reads its names.
  positionOf: (slotId) => ({ player: 2, position: { team: 'red', role: 'player', label: 'P2', tone: 'team-b' }, ready: false }),
  keyboard: true,
  includeUnavailable: true,   // (0.11) also a row for a slotted controller that is disconnected
});
// → one row per controller the page can see:
//   { key, kind: 'slot'|'pool'|'pad'|'keyboard', slotId, gamepadIndex,
//     available: boolean, slotted: boolean,         (0.11)
//     player, position, ready,                      (0.13)
//     name, shortName, glyphFamily, swapAB,
//     connection: 'usb'|'bluetooth'|'puck'|'webhid'|'gamepad'|'keyboard',
//     vendorId, productId, hwName, active, device, controllerKey }
```

- **`shortName`** is what a player card or chip shows. **`glyphFamily`** (`playstation` · `xbox` · `nintendo` · `steam` · `generic` · `keyboard`) picks the button prompts. It comes from the entry's protocol unless the entry sets `glyphFamily`.
- **`available` and `slotted` (0.11):** two independent facts. `available` is the controller's: connected and reporting. `slotted` says a PlayerControllerSlot exists for it. An Available controller with no slot is listed, but it doesn't play until a press binds a slot. A slotted controller that stopped reporting stays in the list with `available: false`; one that disconnected has a row only when you pass `includeUnavailable: true`. The keyboard row is always Available, and core makes no slot for it: it reads `slotted` when the app gives it a player or a position.
- **What the roster filters:** one row per controller (0.7): a pad that belongs to a WebHID controller (live or frozen) is that controller's row, Steam's XInput twins are never rows, and Unavailable controllers no slot holds, stuck-stick Bluetooth ghost pads and pads the host's `padFilter` rejects are left out. Rows carry `controllerKey` (the controller's `key`).
- **A player's position in the game belongs to the app.** Core stores no position. The roster's `position` field and `positionOf` option carry it (a team, a role, a place on the bike). Core only reports what the app tells it through `positionOf`, and it has no vocabulary for positions: `team` and `role` are whatever the game calls them, and `label` / `tone` tell a UI what to print on the row's badge and how to colour it. Each game passes its own words.

## Connecting a second controller (host HID picker)

A renderer can only use HID devices the user has **granted**, and `requestDevice()`
lets the host choose which one to hand back. Get that choice wrong and a second
controller can never be connected: every prompt re-grants the pad you already have.
The policy is `pickNewHidDevice`, so every host answers it the same way.

```js
// renderer — right before a prompt
window.electronAPI.setHeldHidDevices(manager.heldHidDescriptors());
await manager.connectHidDevice({ prompt: true });

// main process — inside Electron's select-hid-device
const { device, reason } = pickNewHidDevice(details.deviceList, {
  held: heldHidDevices,      // what the renderer told us it has
  grantedIds: alreadyPicked, // deviceIds handed out this session
});
console.log('granting', device.name, '—', reason);
callback(device.deviceId);
```

It ranks candidates by evidence rather than excluding by vid:pid:

| Evidence | Meaning |
|---|---|
| serial not among the held serials | certainly new — picked first |
| model not held at all | certainly new |
| more units of that model attached than held | a spare exists — this is what makes **two identical pads** work |
| same model, no spare | probably one we hold — picked last |

`grantedIds` only breaks ties within a rank, so repeated prompts walk through
the attached controllers instead of repeating one. `reason` is meant to be
logged: it distinguishes "nothing new is attached" from "we picked the wrong
one", which is otherwise invisible from outside the picker.

## Swinging a controller: grip, swept hits, touch (0.9)

`swing.js` holds what a game needs to swing a controller like a blade, a mallet or a bat (lab #165; first used by the overlay's `blade.html`).

- **Grip calibration.** Ask the player to point at the screen and touch the pad, and keep the fusion orientation at that moment as `grip`. The held object's world rotation is then `heldRotation(q, grip, yawOffset)`. It points `FORWARD` (into the screen) in that pose whatever the grip, so there are no axis flips or per-model tables. Pitch and roll stay gravity-anchored; only the heading needs a fresh "point at the screen" in a new session: `recenterYaw(q, grip)`. Turn off the fusion's at-rest yaw return (`fusion.yawReturnHalfLife = 0`), or it pulls a blade held still to one side back to the centre.
- **Swept hit test.** Run `sweepSegment` between consecutive IMU samples, not once per frame: a 10 rad/s swing moves a 1 m tip about 16 cm per 60 fps frame. It sub-steps so the tip never moves more than the target's radius per step.
- **`TouchGate`**: on the moment a touch arrives, off once it has been gone for `releaseMs` (50 ms). **`SwipeDetector`**: horizontal touchpad swipes.

## Device dictionary

All controller identity lives in [`src/devices.js`](./src/devices.js). Driver classes are pure protocol implementations; the dictionary maps physical (`vendorId`, `productId`) pairs to a protocol + per-device metadata.

### Entry shape

```js
{
  name:             'Sony DualSense',           // full display name (logs, pickers)
  shortName:        'DualSense',                // what a player card / chip / roster row shows
  glyphFamily:      'playstation',              // optional — button prompts, when they differ
                                                //   from the protocol default
  vendorId:         0x054c,
  productId:        0x0ce6,
  protocol:         'dualsense',                // key in PROTOCOLS map
  mode:             'ds5',                      // optional protocol sub-mode hint
  capabilities:     { gyro: true, accel: true, touchpad: true },
  gamepadIdPattern: /playstation|dualsense/i,   // primary Gamepad-API matcher
  gamepadIdMatch:   /^Gamepad/i,                // optional secondary filter
  quirks:           { swapAB: true },           // optional runtime hints
  controllerProfile: 'gamesir-super-nova',      // optional — visualizer GLB key,
                                                //   defaults to `protocol`
}
```

The `controllerProfile` field decouples the 3D visualizer model from the protocol family. By default an entry uses its `protocol` as the visualizer profile key, so Sony's DualSense/DualShock 4 entries all get the same `dualsense.glb` model. Set it explicitly to point a clone at its own GLB once that asset exists — for example, a GameSir Super Nova entry would set `controllerProfile: 'gamesir-super-nova'` after a corresponding `PROFILES['gamesir-super-nova']` block + GLB file land in the visualizer package. See [`docs/ADDING-A-CONTROLLER.md`](../../docs/ADDING-A-CONTROLLER.md) for the GLB-authoring story.

`identifyFromGamepadId` runs a two-pass walk over `DEVICES`: entries with a `gamepadIdMatch` secondary filter win first, then entries without one act as defaults. That ordering is what lets the GameSir Cyclone (Switch mode) entry claim the Gamepad-API string before the broader Switch Pro entry does — both share vid:pid `057e:2009`, but only Cyclone reports a `gamepad.id` starting with `"Gamepad"`.

### Adding a new controller that speaks an existing protocol

One line in [`src/devices.js`](./src/devices.js):

```js
{ name: 'Whatever Controller', shortName: 'Whatever', vendorId: 0xabcd, productId: 0x1234,
  protocol: 'dualsense', capabilities: PS_CAPS, gamepadIdPattern: /whatever/i },
```

That's the whole change: registry lookups, HID filters, capability checks, the names lists show and button prompts all read from `DEVICES`. Give every entry a `shortName` (16 characters at most; `test/device-identity.test.js` checks it), and set `glyphFamily` only if the controller's printed buttons don't match its protocol's.

### Adding a new protocol

1. Write a class under `src/drivers/` extending `ControllerDriver`. Override `parseReport`, `init`/`destroy`, `detectConnectionType`, and optionally `makeHidFilter` (the default returns `{vendorId, productId, usagePage: 0x0001, usage: 0x0005}` — Switch Pro is the one that overrides because the macOS Chrome Gamepad API claims the gamepad interface exclusively).
2. Register it in `PROTOCOLS` at the top of [`src/devices.js`](./src/devices.js).
3. Add one or more `DEVICES` entries referencing the new protocol key.

The dictionary entry is attached to each driver instance as `driver.entry`, so consumers can read `driver.entry.name` / `driver.entry.capabilities` / `driver.entry.mode` / `driver.entry.quirks` without re-querying the registry.

### Pending entries

`PENDING_DEVICES` documents controllers we plan to support but for which the product ID isn't captured yet (GameSir Super Nova in DS4 mode, Steam Controller 2026). They are not registered with the runtime registry — moving an entry from `PENDING_DEVICES` to `DEVICES` once the pid is captured is the activation step. The comments in `devices.js` describe how to capture a pid on Windows / macOS / Linux.
