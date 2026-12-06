# @usersfirst/controller-core

Vendor-agnostic gamepad drivers, WebHID sensor fusion, and the slot/claim `ControllerManager` extracted from [Tandemonium](https://github.com/petegordon/Tandemonium).

## Subpath exports

| Specifier                                                  | What it exports                                                                                          |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `@usersfirst/controller-core`                              | Barrel: `ControllerManager`, `SensorFusion`, all drivers + registry, `DEVICES`, `PROTOCOLS`, helpers     |
| `@usersfirst/controller-core/manager`                      | Slot/claim manager + synthetic-gamepad helpers (the headless P1/P2/... lifecycle)                        |
| `@usersfirst/controller-core/units`                        | `ControllerUnit` (one physical controller across its sources), presence, Steam XInput helpers            |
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

`ControllerManager` owns N PlayerControllerSlots (typically P1/P2). WebHID devices live in a separate pool; granting a device starts its own `SensorFusion` + synthetic-gamepad immediately, and a slot only takes ownership *when it is bound* (so "first to press" order is preserved). When the slot is unbound, the entry returns to the pool with fusion still running, so the next bind is seamless. See the original design in Tandemonium issues #222 / #224.

`SensorFusion` keeps orientation, gravity, stillness detection, and bias-calibration state internal — replacing ~250 lines of duplicated gyro math that used to live inside each consumer. Its algorithms are derived from [JibbSmart/GamepadMotionHelpers](https://github.com/JibbSmart/GamepadMotionHelpers) by Julian "Jibb" Smart (MIT) and the [GyroWiki](http://gyrowiki.jibbsmart.com/) write-ups; see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) for the upstream license.

No bundler is required — this is plain ESM. Designed for direct use in Electron + browser contexts via importmap, as well as bundlers (Vite, webpack, esbuild) for web apps.

## Players, controllers and PlayerControllerSlots (0.10)

The manager now has the names of [`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md): a `Player` takes part, a controller is a device with a `presence`, and a `PlayerControllerSlot` is one controller's place on a player, with a `binding`.

```js
const slot = mgr.playerControllerSlots[0];
slot.on((slot, event, data) => {
  if (event === 'player-controller-slot-bound') show(data.player, data.how);        // 'press' | 'qr' | 'code'
  if (event === 'player-controller-slot-unbound') hide(data.player, data.reason);
  if (event === 'player-controller-slot-disconnected') pause();                      // binding kept
  if (event === 'player-controller-slot-reconnected') resume();
});

mgr.bindPlayerControllerSlotOnPress = false;          // a navigator screen binds slots itself
mgr.unbindPlayerControllerSlotWhenSilent = false;     // mid-game: keep the slot binding, and pause
const available = mgr.controllers().filter((c) => mgr.isControllerAvailable(c));
mgr.bindPlayerControllerSlot(slot, available[0], { how: 'code' });
mgr.players;                                          // [Player { id: 'P1', number: 1, participation: 'joined' }]
mgr.unbindPlayerControllerSlot(slot, { reason: 'left' });
```

- **Nothing older was removed.** `Slot`, `claim…ForSlot`, `releaseSlotToPool`, `autoClaimSuspended`, `releaseSilentSeats`, `slot.state` and the `'claimed'` / `'released'` / `'orphaned'` / `'presence'` events all still work; each older event is followed by its new one.
- **One breaking change:** the presence value `'latent'` is now `'discovered'`.

**0.10.1** moves the inside of the manager to these names (private helpers, comments, log lines), with no change in behaviour. The older public names are now thin wrappers marked `@deprecated` in JSDoc; they give no console warning. One addition: every `controllerRoster()` row has an **`availability`** field, `'available'` or `'slotted'` (see *Showing controllers in a UI*).

## One controller, one unit (0.7)

A pad can reach the page through WebHID, a live or **frozen** Gamepad-API pad, and Steam's virtual XInput twin at once. `ControllerManager` folds those into one `ControllerUnit` per physical controller, every frame, and binding, the roster and `units()` work on units: one controller is one row, one card, one slot. Each unit also has a **presence** (`discovered` / `present` / `silent` / `gone`), so a Steam Controller switched off on a Puck that stays connected is `silent` (its slot reads `connected === false`, and by default its slot is unbound) instead of JOINED forever.

```js
const mgr = new ControllerManager({ slotIds: ['P1', 'P2', 'P3', 'P4'] });
// each frame, before ingestFrame (only under Steam; null otherwise):
mgr.setSteamInputMap(window.steam?.input?.getXInputMap?.() ?? null);
const { claimed, released, why } = mgr.ingestFrame(navigator.getGamepads(), performance.now());
// claimed / released: the ids of the slots bound / unbound this frame (the older field names)
// why: { P2: 'silent' | 'twin' | 'gesture' }: tell the lobby screen whose slot was unbound and why

for (const u of mgr.units()) {          // one per physical controller, slotted ones included
  u.key; u.identity.shortName; u.presence; u.slot;
  u.sources;                            // [{ kind: 'webhid' | 'gamepad' | 'steam-xinput', … }]
  u.frame();                            // its input as ONE gamepad (OR of live sources)
}
mgr.bindPlayerControllerSlot('P2', unit);   // a navigator screen binds a slot to a unit, never a raw source
                                        // (older name: claimUnitForSlot)
mgr.isTwinPad(gp);                      // Steam's echo of a controller we already read
mgr.unbindPlayerControllerSlotWhenSilent = state === 'lobby';   // keep slot bindings mid-game, unbind on lobby
                                        // screens (older name: releaseSilentSeats)
```

The model, the platform facts it encodes and the 0.6 → 0.7 migration: [`docs/controller-units.md`](../../docs/controller-units.md).

## The roll zero: what counts as level (0.8)

`gravityRollRadians()` cannot drift, but a consumer still needs a zero: the roll that means "no lean" for the way this player holds the controller. The lab owns it now (#112), so every consumer agrees and none has to guess when the controller is at rest.

```js
const fusion = slot.fusion;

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

manager.slotIdentity('P1');   // same shape; prefers the attached HID driver's entry (a GameSir
                              // Super Nova reads as a Sony pad until its HID handle is attached)

manager.controllerRoster(navigator.getGamepads(), {
  // The app's own words: core passes `seat` through and never reads its names.
  seatOf: (slotId) => ({ player: 2, seat: { team: 'red', role: 'player', label: 'P2', tone: 'team-b' }, ready: false }),
  keyboard: true,
});
// → one row per controller the page can see:
//   { key, kind: 'slot'|'pool'|'pad'|'keyboard', slotId, gamepadIndex,
//     state: 'connected'|'joined'|'seated'|'ready',
//     availability: 'available'|'slotted',          (0.10.1)
//     player, seat,
//     name, shortName, glyphFamily, swapAB,
//     connection: 'usb'|'bluetooth'|'puck'|'webhid'|'gamepad'|'keyboard',
//     vendorId, productId, hwName, active, device, connected, unitKey }
```

- **`shortName`** is what a player card or chip shows. **`glyphFamily`** (`playstation` · `xbox` · `nintendo` · `steam` · `generic` · `keyboard`) picks the button prompts. It comes from the entry's protocol unless the entry sets `glyphFamily`.
- **Availability (0.10.1):** a row is `'slotted'` when its controller is in a PlayerControllerSlot and `'available'` when it is present and in no slot (it is listed, but it doesn't play until a press binds a slot). A slotted controller that goes silent while its slot keeps its binding stays `'slotted'` with `connected: false`. The keyboard row, which core has no slot for, is `'slotted'` when the app gives it a player or a seat.
- **States:** a bound slot is `joined`. The app's `seatOf` makes it `seated` or `ready`. Pooled WebHID devices and pads in no slot are `connected`. `state` is unchanged; `availability` sits beside it.
- **What the roster filters:** one row per unit (0.7): a pad that belongs to a WebHID controller (live or frozen) is that controller's row, Steam's XInput twins are never rows, and discovered receiver interfaces, silent (switched-off) controllers in no slot, stuck-stick Bluetooth ghost pads and pads the host's `padFilter` rejects are left out. Rows carry `connected` and `unitKey`.
- **A player's position in the game belongs to the app.** The roster's `seat` field and `seatOf` option carry it (a team, a role, a place on the bike). Core only reports what the app tells it through `seatOf`, and it has no vocabulary for positions: `team` and `role` are whatever the game calls them, and `label` / `tone` tell a UI what to print on the row's badge and how to colour it. Tandemonium passes captain and stoker; another game would pass its own.

## Pairing a second controller (host HID picker)

A renderer can only use HID devices the user has **granted**, and `requestDevice()`
lets the host choose which one to hand back. Get that choice wrong and a second
controller can never be paired: every prompt re-grants the pad you already have.
The policy is `pickNewHidDevice`, so every host answers it the same way.

```js
// renderer — right before a prompt
window.electronAPI.setHeldHidDevices(manager.heldHidDescriptors());
await manager.connectHidForSlot('P2', { prompt: true });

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

That's the whole change: registry lookups, HID filters, capability checks, seat names and button prompts all read from `DEVICES`. Give every entry a `shortName` (16 characters at most; `test/device-identity.test.js` checks it), and set `glyphFamily` only if the controller's printed buttons don't match its protocol's.

### Adding a new protocol

1. Write a class under `src/drivers/` extending `ControllerDriver`. Override `parseReport`, `init`/`destroy`, `detectConnectionType`, and optionally `makeHidFilter` (the default returns `{vendorId, productId, usagePage: 0x0001, usage: 0x0005}` — Switch Pro is the one that overrides because the macOS Chrome Gamepad API claims the gamepad interface exclusively).
2. Register it in `PROTOCOLS` at the top of [`src/devices.js`](./src/devices.js).
3. Add one or more `DEVICES` entries referencing the new protocol key.

The dictionary entry is attached to each driver instance as `driver.entry`, so consumers can read `driver.entry.name` / `driver.entry.capabilities` / `driver.entry.mode` / `driver.entry.quirks` without re-querying the registry.

### Pending entries

`PENDING_DEVICES` documents controllers we plan to support but for which the product ID isn't captured yet (GameSir Super Nova in DS4 mode, Steam Controller 2026). They are not registered with the runtime registry — moving an entry from `PENDING_DEVICES` to `DEVICES` once the pid is captured is the activation step. The comments in `devices.js` describe how to capture a pid on Windows / macOS / Linux.
