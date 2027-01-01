# Controller units: one physical controller and its sources

**Status:** shipped in `@usersfirst/controller-core` **0.7.0** (lab #141, hand-off from Tandemonium #607 / the #581 TV playtests).
**Code:** `packages/core/src/units.js` (the unit record and platform helpers), `packages/core/src/manager.js` (`_reconcileUnits` and the bind, roster and presence paths).
**Vocabulary:** players, controllers and PlayerControllerSlots, and the controller states games use, are in [CONTROLLERS-AND-PLAYERS.md](./CONTROLLERS-AND-PLAYERS.md). This document is about the layer under that model, as shipped in 0.7, and it keeps that layer's names in code font: a **unit** is a Controller (the class `Controller`; `ControllerUnit` until 0.14), and `unit.presence` was the record behind `controller.available` and `controller.unavailableBecause`:

| `unit.presence` | In the model |
|---|---|
| `'present'` | Available |
| `'discovered'` | Unavailable, `never-reported` |
| `'silent'` | Unavailable, `stopped-reporting` |
| `'gone'` | Unavailable, `disconnected` |

**The 0.7 names are gone since controller-core 0.14** (lab #176 step 8). The rules, platform facts and decisions on this page still hold, and the tests named below still run them; the API names it uses (`units()`, `unitFor…`, `claim…ForSlot`, `releaseSilentSeats`, `silentAfterMs`, `twinClaimHoldMs`, `autoClaimSuspended`, `unit.presence`, `slot.connected`, `slot.state`, `ingestFrame().why`, the `'presence'` and `'released'` events) are how 0.7 said it. Each one, with what to use now, is in the table *Older names, removed in step 8* of [CONTROLLERS-AND-PLAYERS.md](./CONTROLLERS-AND-PLAYERS.md). "Slot" here is the manager's pre-made place, which is private since 0.14; a PlayerControllerSlot exists only while a place is bound.
**Tests:** `packages/core/test/units-acceptance.test.js` (the game's MC/IN cases), `units-bugs.test.js` (the #581 bug table), `units-api.test.js` (API and twin-rule edges), all on the fake-device rig in `packages/core/test/harness/`.

## 1. The problem

Up to 0.6.3 the `ControllerManager` modelled **sources**, not controllers. A WebHID `HidEntry` was one thing, a Gamepad-API pad another, and they were joined only by heuristics when a slot was bound (`_entryMatchesPlayerControllerSlot`, `_findUnslottedPadForHidPlayerControllerSlot`, `_correlateEntryByInput`) plus an app-supplied veto (`opts.padFilter`). It also knew device connect/disconnect, but not whether a controller was actually **there**. Two days of TV playtests (two Steam Controllers on one Puck, a Bluetooth DualSense, the Steam build) produced eight bugs from those two gaps, and the game papered over them with a layer of heuristics. The next app on the lab would have hit every one of them again.

## 2. Platform facts the lab owns

These are why the rules below look the way they do. Each is encoded in a test.

| # | Fact | Consequence |
|---|---|---|
| F1 | Chromium reveals a Gamepad pad only after its **first button press**. | Pad counts drift exactly while players press A/B. Any rule that ranks or counts pads breaks during joins. |
| F2 | Under Steam (emulation mode, no IGA) every captured controller is re-emitted as an **XInput pad**: `"Xbox 360 Controller (XInput STANDARD GAMEPAD)"`, no vid:pid. Its press lands **a few ms after** the hardware's. Across a frame boundary it can even read first. | A quick tap can be fully released on WebHID before the twin reads pressed. Twin detection needs a time window and has to hold a pending bind. |
| F3 | Steam always captures a Steam Controller. Other pads (DualSense, Switch Pro) only when the game's Steamworks settings let it. | A Steam Controller can have a twin even with no Steam map; any WebHID pad can when the page runs under Steam. |
| F3a | A motion controller Steam holds (F3) reaches the page **only** as its XInput pad: no WebHID source, no gyro, an id that says "Xbox 360". Steam has no call that lets a running game switch Steam Input off. | Core names it from Steam's slot type (`controller.heldBySteam`, `DualSense (Steam Input)`) and reports it (`mgr.steamInputCheck()`, 0.17, `steam-input.js`). The fix is in Steamworks or the player's Steam settings. |
| F4 | Switching a DualSense to full reports (0x31) **freezes** its Gamepad entry (Chromium can't parse 0x31) instead of removing it, when it was listed first. | A listed pad can be a source that will never show a press. It must never be what a bind waits for. |
| F5 | A Steam Controller streams STATE (IMU included) **continuously**, even lying still. | A few seconds of silence means it's switched off. |
| F6 | The Puck exposes **five** HID interfaces; each paired body streams on its own; the rest never stream. The Puck never disconnects while a body is off. | "Never streamed" (discovered) and "stopped streaming" (silent) are different states. Neither arrives as a `disconnect`. |
| F7 | Steam's XInput slot map (`getControllerForGamepadIndex` + `getInputTypeForHandle`) can be matched to Chromium's XInput pads **by rank**, but only while the counts agree (see F1). A Steam Controller switched on after launch keeps type 0 (#535). | The map is evidence, not truth: used when sound, press correlation otherwise. |

## 3. The model

### 3.1 `ControllerUnit`

One per physical controller. The manager creates and maintains units every frame; apps only read them.

```
ControllerUnit
  id, key                 stable for the unit's life in the page ('u7')
  entry                   its WebHID HidEntry, or null
  padIndex, padId         its own Gamepad pad (live or frozen), or null
  padFrozen               that pad stopped changing while WebHID keeps pressing (F4)
  twinPadIndex, twinPadId Steam's XInput twin, or null (F2)
  steamSlot               { index, handle, type } from Steam's map, when known
  presence                'discovered' | 'present' | 'silent' | 'gone'
  presenceSince, lastReportAt (never zeroed)
  slot                    the PlayerControllerSlot holding it, or null
  sources                 [{ kind: 'webhid' | 'gamepad' | 'steam-xinput', … }]
  identity, connection    what a UI calls it (driver entry first)
  frame()                 its input as one gamepad: buttons OR'd over live sources,
                          largest stick deflection; a frozen pad adds nothing,
                          the twin is left out (it echoes late and would stretch presses)
```

### 3.2 Merging sources (`_reconcileUnits`, every frame, before any slot is bound)

1. **WebHID.** One unit per `HidEntry`, pooled or in a slot. Its presence comes from §3.3.
2. **Every Gamepad pad** is classified, sticky until its index empties or shows another id:
   1. A slot holds it **together with** a WebHID entry → it is that unit's own pad.
   2. It has a vid:pid, or its id contains a WebHID entry's product name (the same candidate rule a slot's HID entry is picked by; vid:pid alone picks the wrong handle for a GameSir that shows 0ce6 while its HID handle is 09cc) → that unit's own pad (`linked`). Several look-alike candidates → the 0.6 Tier 1/Tier 2 correlation, on a press only. Until a press decides, the pad is `ambiguous`: hidden, and a press on it can still bind a slot through the Gamepad path as before.
   3. An **XInput** pad (no vid:pid) is checked against the units Steam could be mirroring: present WebHID units with no twin yet that are Steam Controllers (F3), or any WebHID unit while the app says it runs under Steam.
      - **Rank evidence:** Steam's map resolves this pad by rank (F7) to a type of the same family as exactly one eligible unit → its twin. For type 0 the #535 rule applies: when WebHID holds more Steam Controllers than Steam named, the first unnamed XInput slots are their twins.
      - **Press mirror:** every button the pad pressed within `twinWindowMs` (500) was also pressed on exactly one eligible unit within that window → its twin. Several match (two players hit A together) → a twin whose unit a later unique press settles, never more twins than eligible units.
      - **Pending:** a press nothing mirrors yet, while some unit could still be mirrored, holds the pad's bind for `twinClaimHoldMs` (200). A pad never seen before stays unlisted meanwhile (a twin must not flash up as a controller); an already-listed pad keeps its row. When the hold expires the press still binds a slot, even if the button is already up (a real Xbox pad's quick tap still joins).
      - **Revocation:** a twin that presses while its unit pressed nothing around that moment was a real pad all along. It becomes a pad-only unit.
   4. Anything else is a **pad-only unit** (Xbox, a Steam-only Steam Controller, any pad with no WebHID driver). A Steam-captured one carries its `steamSlot`, so the app knows its stick may be Steam's gyro.

### 3.3 Presence

```
            first report                       silentAfterMs without a report
 discovered ───────────────▶ present ───────────────────────────────────▶ silent
 (fan-out interface,          ▲   (streamsWhileIdle drivers only)            │
  never streamed)             └───────────── next report ◀───────────────────┘
 any ── disconnect ──▶ gone (dropped)
```

- `discovered`: a fan-out receiver interface (Puck) that has never streamed. Not a controller a player can take: never listed, can't be bound (F6).
- `present`: connected. For drivers that declare `static streamsWhileIdle = true` (the Steam Controller, F5), it also means a report within `silentAfterMs` (4000).
- `silent`: connected device, controller switched off. Its slot reads `slot.connected === false` and emits `'presence'`. If `mgr.releaseSilentSeats` is true (the default), the slot is unbound with reason `'silent'`, without the cooldown, so the first press back binds a slot again. If it is false, the slot is kept. (From 0.11 a game sets one time instead, `unbindPlayerControllerSlotAfterUnavailableMs`, and `releaseSilentSeats` is read only while that is not set.) Its first report back makes it `present` again with no press needed.
- Non-streaming sources (Gamepad pads, controllers that only report on change) can't tell "off" from "idle". They are `present` while listed, and their disconnect is the existing path where the slot is kept (`slot.state === 'orphan'`, the `'orphaned'` event).
- `HidEntry.lastReportAt` / `firstReportAt` are **never zeroed**. `slot.effectiveGamepad()` no longer zeroes `hidActiveSince` when stale (0 used to mean both "never streamed" and "switched off").

### 3.4 Slots are bound to units

- **A bind is per unit.** A unit binds a slot once, from whichever source pressed first. The 0.6 skip in the HID bind path ("a Gamepad pad in no slot shares this productName, leave it to the Gamepad path") is gone; it deadlocked a frozen DualSense (bug 6).
- The Gamepad bind path skips twins, pending pads, and pads whose unit is already slotted over WebHID. Binding a slot to a `linked` pad attaches **that** unit's entry.
- **A twin never holds a slot.** If a slot was bound to one before it could be recognised (F2: twin first, hardware late), the next frame either **moves the slot to the twin's controller** (same slot, same player, now on its WebHID source; slot emits `'rebound'`) when that controller is in no slot, or unbinds the slot with reason `'twin'` when the controller is in another slot. This runs even while a press does not bind a slot (`bindPlayerControllerSlotOnPress` false; older name `autoClaimSuspended` true).
- **Bind at boot** (`bindPlayerControllerSlotToFirstAvailableGamepad`, older name `claimFirstAvailable`; a press-free convenience) skips twins, pending and ambiguous pads, pads whose controller is already slotted, and any XInput pad while a mirrorable WebHID controller has no twin yet: with no press there is no evidence it isn't that controller's echo.
- `bindPlayerControllerSlotToGamepad` (older name `claimPadForSlot`) on a twin binds the slot to its controller. `claimUnitForSlot(slotId, unit)` (from 0.11: `bindPlayerControllerSlot(player, controller)`) is the call a navigator screen makes: WebHID source plus its own pad, never the twin.
- `Slot` keeps `_hidEntry` and `gamepadIndex` (the sources of the unit in it) for compatibility. `slot.unit` and `slot.connected` are new.

### 3.5 Roster and lists

`controllerRoster()` and `units()` list **units**: the ones in bound slots, present WebHID units, and pad-only units. A pad linked to a WebHID unit is that unit's row. Twins, pending pads, ambiguous look-alikes, discovered and silent units, stuck-stick ghosts and `padFilter` rejects are not listed. Rows gain `connected` and `unitKey`. From 0.11 each row also has `slotted` (a PlayerControllerSlot holds the controller) and `available` (`false` on a slotted row while the slot is kept for an Unavailable controller). The optional keyboard row is slotted when the app gives it a player or a position. A slot whose controller is disconnected is a row only with `{ includeUnavailable: true }`.

## 4. Public API (0.7)

| API | What |
|---|---|
| `mgr.units()` | Present controllers, one per physical unit, oldest first, slotted ones included. |
| `mgr.allUnits()` | Every unit incl. discovered/silent (diagnostics). |
| `mgr.unitForSlot(slot\|id)`, `mgr.unitForPad(index)`, `mgr.unitForDevice(hidDevice)` | Lookups. `unitForPad` resolves a twin to its controller (rumble: send to `unit.twinPadIndex` / `unit.steamSlot.handle`). |
| `mgr.isTwinPad(gp\|index)` | Steam's echo of a controller already read over WebHID. |
| `mgr.claimUnitForSlot(slotId, unit)` | Bind a slot to a unit (navigator screens with `autoClaimSuspended`). From 0.11: `mgr.bindPlayerControllerSlot(player, controller)`. |
| `mgr.setSteamInputMap(map\|null)` | Feed Steam's XInput slots each frame before `ingestFrame`; `null` = not under Steam. Core never talks to Steam. |
| `mgr.releaseSilentSeats` | Writable policy: unbind a silent controller's slot. From 0.11 a game sets `mgr.unbindPlayerControllerSlotAfterUnavailableMs` instead; this is read only while that is not set. |
| `ingestFrame()` → `{ claimed, released, why }` | The ids of the slots bound (`claimed`) and unbound (`released`) this frame. `why[slotId]` is `'gesture'`, `'silent'` or `'twin'`. |
| `slot.connected`, `slot.unit`, `slot.releaseReason` | Per slot. Slot events add `'presence'` ({ connected, presence }) and `'rebound'`. |
| `unit.frame()` | The unit's merged input (replaces app-side merges). |
| options | `silentAfterMs` 4000, `releaseSilentSeats` true, `twinWindowMs` 500, `twinClaimHoldMs` 200, `createFusion(device)` (tests inject a stub; default lazy `SensorFusion`). |
| `DEFAULT_YAW_RETURN_HALF_LIFE_S` | 2. `SensorFusion.yawReturnHalfLife` now defaults to it (#596). |

**One app hook remains:** `opts.padFilter`, the host's veto over Gamepad pads. Core no longer needs it for Steam twins; it stays for genuinely app-specific exclusions.

## 5. What moves out of apps (Tandemonium inventory)

| Game workaround | Replaced by |
|---|---|
| `isSteamTwinPad` + `steamSlotForGamepad` rank match, passed as `padFilter` | §3.2 rank evidence + press mirror; `mgr.isTwinPad`; no `padFilter` |
| `pressesMirrorSteamController` / `noteSteamControllerPresses` (500 ms history for every live Steam Controller) | `_recordInput` keeps history for entries in a slot **and** pooled entries; `twinWindowMs` |
| `claimedSteamTwinSlots` → unbind the slot on lobby screens | §3.4 a slot bound to a twin is moved or unbound by core; `ingestFrame().why` tells the app (`'twin'`) |
| `mergedPollGp` (frozen Gamepad entry + WebHID synthetic as one) | `unit.frame()` |
| `withoutHeldTwins` (drop a Gamepad candidate whose pad a slot holds over WebHID) | candidates come from `mgr.units()`; a linked pad is its unit |
| `frozenTwinHidEntries` → game-side bind | the HID bind path has no same-name skip (bug 6 can't happen) |
| `isSilentSteamControllerSlot` (`PUCK_SILENT_MS`) → not `gamepadConnected`, slot unbound in the lobby | `slot.connected`, `mgr.releaseSilentSeats = (state === 'lobby')`, `why: 'silent'` |
| `_lastStateAt` (remembered last report) | `HidEntry.lastReportAt` / `unit.lastReportAt`, never zeroed |
| `_twinLinks` / `steamTargetForEntry` rumble routing (#617) | `mgr.unitForDevice(d).twinPadIndex` / `.steamSlot.handle` |
| at-rest yaw return turned on by the game (#599) | core default |

## 6. The #581 bug table, and what prevents each

| # | TV symptom | Root cause | Prevented by | Test |
|---|---|---|---|---|
| 1 | DualSense listed, ✕ never binds a slot to it in versus | two bind paths (the game's Steam snapshot, since deleted) | one bind path per unit; Steam is evidence fed in, not a bind path; `claimUnitForSlot` | `bug 1` |
| 2 | DualSense connected after launch: the join card is the frozen Gamepad entry, ✕ only in the WebHID synthetic | two sources, no unit | linked pad + WebHID = one unit; `unit.frame()` reads the synthetic | `bug 2`, `MC-19` |
| 3 | Slotted DualSense listed twice | two sources, no unit | roster lists units; a linked pad is never its own row | `bug 3` |
| 4 | Steam's "Xbox" twin shows, flickers, takes the second player's slot; the rank match breaks because of F1 | no twin model | press mirror (rank only as evidence); twins are never listed and never bind a slot | `bug 4`, `MC-17` |
| 5 | Quick taps: twin JOINED, twice became P1 | twin late (F2) + no history for entries in a slot | history for all entries, `twinWindowMs`, pending hold, a slot bound to a twin is moved or unbound | `bug 5`, `bug 5b`, `MC-18` |
| 6 | DualSense switched on later: seen, presses seen, never P1 | HID bind skipped for a same-name pad in no slot, which was frozen: deadlock | skip removed; the unit binds a slot from whichever source pressed | `bug 6`, `MC-19` |
| 7 | Steam Controllers switched off stay JOINED, holding P1 | no presence | `silent` presence, `slot.connected`, `releaseSilentSeats` | `bug 7`, `MC-20` |
| 8 | "Switched off" read as "never streamed" | `effectiveGamepad` zeroed `hidActiveSince` | `lastReportAt` never zeroed; `discovered` vs `silent` | `bug 8` |

On core 0.6.3, 14 of the 18 acceptance and bug tests fail (all eight bug rows, MC-12, MC-17, MC-18, MC-19, MC-20). IN-10, MC-11, MC-16 and IN-19 already passed there; they stay as regression guards.

## 7. Migration: 0.6.x → 0.7.0

0.7.0 is a minor bump, which pre-1.0 means **breaking where noted**:

- **Behaviour:** an XInput pad's first press waits up to 200 ms while a Steam-capturable WebHID controller has no twin. A Steam Controller silent for 4 s has its slot unbound by default (set `releaseSilentSeats = false` to keep slot bindings, e.g. mid-game, and pause on `slot.connected`). A slot bound to a twin moves to its controller.
- **Breaking:** `isPresentableEntry(entry, now?, silentAfterMs?)` now means *present* (a silent Steam Controller is not presentable). `slot.effectiveGamepad()` no longer zeroes `entry.hidActiveSince`; read `lastReportAt` / unit presence for liveness. The roster no longer lists twins or pads linked to a WebHID controller. `SensorFusion.yawReturnHalfLife` defaults to 2 (set 0 to restore raw yaw).
- **Unchanged:** slot ids, `claimPadForSlot` / `claimHidDeviceForSlot` / `releaseSlotToPool`, `autoClaimSuspended`, `padFilter`, the slot event names (plus two new ones), `controllerRoster` row shape (plus two fields).
- **Apps should:** call `setSteamInputMap()` each frame under Steam; drop twin and silence heuristics; build join lists from `units()` with `unit.frame()`; read `ingestFrame().why` to tell their lobby UI why a slot was unbound.

## 8. Engineering decisions taken (and why)

- **Units sit inside the existing manager**, not as a rewrite. Slots keep their source fields, so every 0.6 consumer keeps working and the change is testable increment by increment. Slots bind to units through those fields.
- **The press mirror is index-based to link, time-based to revoke.** Linking needs the same buttons (strong evidence). Revoking needs only "the unit pressed nothing then", so a Steam layout that remaps a paddle to A can't un-twin a real twin.
- **A slot bound to a twin moves rather than being unbound** when its controller is in no slot. The player pressed to join; they keep the slot, now on the right source.
- **Unbinding a silent controller's slot has no cooldown** (`reclaimCooldownMs`). The cooldown guards against a held release gesture; a switched-off controller holds nothing.
- **The 200 ms hold applies only to XInput pads**, and only while a mirrorable unit lacks a twin. Pads with vid:pid never wait.

## 9. Hands-on verification (Steam build, TV): 3 → 4 → 5+ controllers

Run on the Windows Steam build. Between steps watch the Controls list / roster: **one row per physical controller, never an "Xbox" row for a Steam Controller.**

1. **3 controllers.** Two Steam Controllers on one Puck, both on, plus a Bluetooth DualSense **switched on after launch**.
   - Press A on SC-1, then SC-2: P1 and P2, each on its own body. Three rows: two slotted, the DualSense available.
   - Press ✕ on the DualSense: it becomes P3 (and P1 if P1 is free).
   - Quick-tap A/B on each Steam Controller ten times: no extra slot is bound, no "Xbox Wireless" row, P1 never moves.
   - In Tandemonium's versus seat select (the game's own screen, where a seat is a place on the bike): B stands SC-2 up, A sits it back down on SC-2.
2. **4 controllers.** Add a wired or wireless **Xbox pad** after launch.
   - Its A joins it as the next player (a 0.2 s hold on its first press is expected).
   - The roster shows one Xbox row (the real pad), still no twin rows.
3. **5+ controllers.** Add a second DualSense (or any fifth pad).
   - Each joins on its own press; slots never cross-wire; two DualSenses each keep their own lightbar colour.
4. **Switch-off.** Switch SC-1 off in the lobby: within ~4 s its slot is unbound and its row disappears. Switch it on, press A: it binds a slot again. Mid-ride, switch SC-2 off: the disconnect pause shows. Switch it on: the ride resumes without a press.
5. **Gyro.** The overlay's DualSense model doesn't drift in yaw when set down (at-rest yaw return on).
6. If anything misbehaves, attach `%USERPROFILE%\tandemonium-diag.log`. The manager logs `[manager] … twin` / `… went silent` lines.
