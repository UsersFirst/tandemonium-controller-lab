# UI kit: components for the TV lobby

Status: proposal, 2026-10-20. Nothing here is built yet.
Source: the Tandemonium desktop/TV review ([petegordon/Tandemonium#428](https://github.com/petegordon/Tandemonium/issues/428), mockups on draft PR [#429](https://github.com/petegordon/Tandemonium/pull/429), `scripts/ui-audit/layouts/` rounds 1–5).
Builds on: [UI-DESIGN-SYSTEM-PLAN.md](UI-DESIGN-SYSTEM-PLAN.md) (D1–D4, "Next" item 5: `uf-card` / `uf-sheet` "when the second use appears").

**Names (ui 0.8, lab #176):** this document uses the vocabulary of [CONTROLLERS-AND-PLAYERS.md](CONTROLLERS-AND-PLAYERS.md). The lobby element is `<uf-player-controller>` (it was `<uf-seat>`, which still works as a deprecated alias), its label attribute is `position` (was `seat`), and the roster says a controller is **Available** (no slot yet) or **Slotted** (a PlayerControllerSlot binds it to a player); its older words were CONNECTED and JOINED. A slotted controller that is Unavailable says so. "Seat" is left only where it is Tandemonium's own word for a place on the bike, or the name of something in the game's code. See *Names and deprecated aliases* at the end.

The review settled on one TV/desktop lobby layout:
- The painting is a fixed panel on the right, with the wordmark on it.
- The menus take the remaining 1385px.
- A bottom system bar holds Back, Help, Leaderboard, Profile, a Controls pill and Music.
- Players are in team boxes, with a strip of every connected controller under them.
- Controls, phone as controller and help open as sheets.

Building it screen by screen would repeat what already happened: the lab lobby and the game both hand-built the same team box, player card and "controllers not in the game yet" strip. This document lists what to build once, which layer it belongs in, and the order.

## Summary

| # | Piece | Layer | Status | Replaces (game · lab) |
|---|---|---|---|---|
| 1 | Device display identity (`shortName`, `glyphFamily`, connection) | core | new fields | game `_prettyGamepadName`, mock name maps · lab `devName()` |
| 2 | Roster snapshot (every controller + whether it has a slot + position) | core | new function | game `_versusCandidates` + `_renderVersusControllers` · lab lobby-app `cstate/gstate` derivation |
| 3 | `uf-controller-glyph` | kit | new | hand-typed `<b>A</b>` / `✕` in hints, spinner icons, join hints |
| 4 | `uf-button` `sub` + `icon` | kit | extend | game two-line mode buttons, `.lobby-toggle` round icons, bar pills |
| 5 | `uf-player-controller` (was `uf-seat`) TV size, `candidate` state, glyph hint | kit | extend | game `.versus-player-card` (+ `.vp-join` / `.vp-empty`), `.lobby-btn-p2-*` join buttons |
| 6 | `uf-team` | kit | new | game `.versus-team*` · lab `.team` / `.tandem` / `.tandem-seats` |
| 7 | `uf-controller-roster` (strip / list) | kit | new | game "Controllers ▴" list · lab `.lounge` chips + Controllers panel |
| 8 | `uf-sheet` | kit | new | game: about 15 shells (`#phone-pad-panel`, `#help-modal`, `#leaderboard-modal`, `#profile-popup`, `#motion-recal-popup`, `#keyboard-confirm-popup`, `#options-overlay`, `#quick-menu-sheet`, `#daily-mode-overlay`, …) |
| 9 | `uf-system-bar` (system bar / step footer) | kit | new | game `.lobby-toggle-col`s, `.gamepad-back-hint`, `.lobby-credits` footer |
| 10 | `uf-setting` (setting row) | kit | new | game Stick / Gyro / Music toggles, Motion popup slider row |
| 11 | `uf-card` | kit | new (planned) | game `.level-card` |
| 12 | `uf-keypad` + `uf-join-code` | kit | new | game `.code-spinner` ×4 + `.room-code-prefix-vert`, `.room-code` display |
| 13 | `uf-qr` | kit | new, optional | game `.ppp-qr`, `#room-qr` |
| — | TV type scale, stage inset | tokens | change | the game's `calc(N * var(--ls))` system (about 400 rules) |

Compositions built from these pieces (not new elements): **Player select** (co-op, versus, lab lobby), the **Controls sheet**, **Join with a code**, and the **Invite** column.

## Core (`packages/core`)

### 1. Device display identity
`DEVICES` already has a full `name` and a `protocol` for every controller. The UI needs three more things, and today each screen works them out itself.

- **`shortName`**: the name a `uf-player-controller` or chip shows, for example "DualSense", "DualShock 4", "Switch Pro", "Super Nova", "Steam Controller" or "Xbox". Today the game shows the full name in caps ("STEAM CONTROLLER 2026 (DIRECT USB-C)"), and the mockups had to keep their own map.
- **`glyphFamily`**: `'playstation' | 'xbox' | 'nintendo' | 'steam' | 'generic'`. It defaults from `protocol` (`dualsense` → playstation, `switch-pro` → nintendo, `xbox` → xbox, `steam-controller` → steam). An entry overrides it when needed: GameSir DS4 mode → playstation, Cyclone Switch mode → nintendo. `quirks.swapAB` stays where it is and `uf-controller-glyph` reads it, so confirm is always the button the player thinks of as confirm.
- **`connection`** on the live slot: `'usb' | 'bluetooth' | 'puck' | 'webhid' | 'steam-input' | 'gamepad-api' | 'keyboard'`. The Controls sheet list shows it, so it stops being baked into the name.

Bug to fix while doing this: with a Puck (`28de:1304`) the game labels the controller "Steam Controller 2026 (direct USB-C)". The registry has the right `via Puck` entry, so the lookup picks the wrong one. It was seen with the review's simulated Puck, so confirm it on real hardware.

### 2. Roster snapshot
Both the strip and the list need the same thing: every controller the page can see, whether a slot holds it, and its player's position in the game. The lab lobby derived this in `lobby-app.js` (`STATE_LABEL`: CONNECTED → JOINED → SEATED → READY), and the game derived it again in `_renderVersusCards` / `_renderVersusControllers`. It is in core:

```js
manager.controllerRoster() → [{ id, device /* DEVICES entry */, shortName, glyphFamily, connection,
                      available: boolean, slotted: boolean,
                      state: 'connected' | 'joined' | 'seated' | 'ready',   /* the older field */
                      seat?: { team, role, label, tone },                  /* the game's position, in the app's words */
                      active: boolean /* input in the last ~1 s */ }]
```

How the fields read:

| Row | Means | Older `state` |
|---|---|---|
| `slotted: false` | The controller is Available and no PlayerControllerSlot holds it. It waits for a press. | `'connected'` |
| `slotted: true` | A PlayerControllerSlot holds it, so it plays for a player. | `'joined'`; `'seated'` and `'ready'` once the app has given the player a position |
| `available: false` | Only on a slotted row: the slot is kept while its controller is Unavailable. The roster says "Unavailable". A row for a disconnected controller needs `controllerRoster(pads, { includeUnavailable: true })`. | none |
| `active` | Input in the last second: the "in use now" dot. An Available controller can be active, so this is never the word for Slotted. | same |

An Unavailable controller that no slot holds is not a row, and neither is one the game refused. `uf-controller-roster` reads `slotted` and `available` when a row has them and works them out from `state` when it doesn't, so rows from an older core show the same thing. It also reads the game's position from `position`, or from the older field name `seat`.

The keyboard is a row too, so the roster is complete (the game's versus list already lists it). Which position a player fills stays with the app. Core only reports it.

## Kit (`packages/ui`)

Every new element goes through `npm run ui:new-element`: typed props, a gallery section with every state, and a screenboard capture at phone, desktop and TV. Shared rules:
- Light DOM.
- Token-only styles.
- `render()` is a pure function of props.
- Lists take data through a property, not authored children.

### 3. `uf-controller-glyph`: button prompts
```html
<uf-controller-glyph button="confirm"></uf-controller-glyph>           <!-- ✕ on PlayStation, A on Xbox, B-position A on Nintendo -->
<uf-controller-glyph button="back" family="nintendo"></uf-controller-glyph>
<uf-controller-glyph button="delete"></uf-controller-glyph> Delete     <!-- □ / X / Y -->
```
- **Props:** `button` (`confirm | back | alt | menu | start | dpad | dpad-h | dpad-v | lb | rb | lt | rt | ls | rs`), `family` (`auto` by default, which follows the active P1 controller through a document-level `uf:glyph-family` event the app dispatches), `size`.
- **Renders:** the shape glyph (✕ ◯ □ △), the Xbox letter colours, the Nintendo letters in Nintendo positions, and Steam's letters. On the keyboard it shows the key (`Enter`, `Esc`, `Backspace`).
- **Fixes:** finding 13 (Switch Pro and Steam Controller show generic glyphs; the ride hint says "LB/RB" whatever the pad).
- **Unlocks:** `uf-step`'s `hint` and `uf-player-controller`'s hint can say `<uf-controller-glyph button="confirm">` instead of hard-coding `<b>A</b>`.

### 4. `uf-button`: `sub` and `icon`
- **`sub="Couch co-op, online or versus"`**: a second, smaller line. The kit's CSS already styles a `.sub` child, so this makes it a prop. Used by the mode buttons, level-select CTAs and Controls rows.
- **`icon`**: a leading icon slot (an `<svg>` or a `uf-controller-glyph`). With `size="pill"` it's the bar pill: icon + label, 56px high at TV scale. It replaces the 64px round `.lobby-toggle`s, whose icons ("ALL", joystick) the review found unreadable without a label.

### 5. `uf-player-controller` (was `uf-seat`): extend, don't replace
`uf-player-controller` shows a player and its controller in a lobby (position / who / dev / state / tone / badge). It already covers the lab lobby and the game's room step. The game's versus step didn't use it: it built `.versus-player-card` by hand, which is why its labels ended up near-black and 9.9px. Extensions:
- **`state="candidate"`**: an Available controller offered for this position ("Switch Pro · press ✕ / A"). It replaces `.vp-join` and the stack of "JOIN AS PLAYER 2" buttons. `open` stays the plain empty one.
- **`hint`**: the `dev` line can hold a `uf-controller-glyph` ("press <uf-controller-glyph button=confirm> on any controller").
- **TV sizing:** the position, who and dev lines move from `xs` / `sm` to `sm` / `lg`, so the TV token scale (below) carries them. The mockups used 26px for who and 18px for dev at 1080p.
- **`focus` styling:** it is focusable when `candidate` or `open` (FocusController picks it up through `uf-step.focusables()`).

**Attributes.** `position` is the game's own word for the place the player fills ("First", "Player 3"); the kit prints it and never reads it. `who` is the player, or the controller on offer before there is a player. `dev` is the controller line, and `hint` (authored HTML, may hold a glyph) replaces it. `tone` and `badge` colour and number it; `pic` and `source` show a signed-in player as a `uf-person`. `seat` is the older name of `position` and still works.

**States.** What each one looks like and means is unchanged. In the words of CONTROLLERS-AND-PLAYERS.md:

| `state` | Player | Controller | PlayerControllerSlot |
|---|---|---|---|
| `open` | none yet | none here: waiting for a press on any Available controller | none |
| `candidate` | none yet | Available, no slot holds it, offered for this position. Its press joins. | none yet |
| `joined` | in this position | Available or Unavailable | exists |
| `ready` | in this position, and ready | Available or Unavailable | exists |
| `locked` | none: the game has closed this position (a solo ride) | none | none |

These are looks, not states of a player or a slot: neither has a state. "Ready" is the game's own flag. While a slot is kept for an Unavailable controller, the app keeps `joined` and says "Unavailable" in `dev` or `hint`.

### 6. `uf-team`: the team box
```html
<uf-team tone="team-a" heading="TEAM BLUE"> <uf-player-controller …></uf-player-controller><uf-player-controller …></uf-player-controller> </uf-team>
<uf-team tone="coop"   heading="YOUR TANDEM"> <uf-player-controller position="First" tone="first" …> <uf-player-controller position="Second" tone="second" …> </uf-team>
```
- A titled, tinted frame that lays out its `uf-player-controller` children in a row (TV) or a column (narrow). `<uf-seat>` children are laid out the same; `team.playerControllers()` lists both (`team.seats()` is its older name).
- **Props:** `tone` (`team-a | team-b | coop`), `heading`, `capacity`, `layout` (`row | column | auto`).
- **From a lab Team (ui 0.9):** `team` takes core's Team (an ordered group of players, [CONTROLLERS-AND-PLAYERS.md](CONTROLLERS-AND-PLAYERS.md) *Team*). The box renders the players in order, then open places up to `capacity`. The lab has no names for the places, so the game passes them in `labels.places` (e.g. `['First', 'Second']` for order 0 and 1; Tandemonium passes Captain / Stoker as labels). Each `uf-player-controller` gets `order` and the game's word as `position`.
- **Used by:** versus (two, with a `vs` separator from the parent layout), local co-op (one: First + Second; the review's round 4–5 "Local multiplayer" column), and the lab lobby (it replaces `.teams` / `.team` / `.tandem` / `.tandem-seats`).

### 7. `uf-controller-roster`: every connected controller
One element, two densities, fed by core's `controllerRoster()`.
- **`variant="strip"`** (lobby screens): one chip per controller. A Slotted controller whose player has a position carries that position's badge in its team or order colour (First, P1–P4). The other chips say "press ✕ / A", or "slots full" once the screen is full. The header reads "Connected controllers · 8" and "4 of 4 slots taken". A game passes its own words in `labels` (Tandemonium: "4 of 4 seats taken", "seats full", "take a seat"). It's always visible and wraps to a second row.
  - This settles the review's question: the expandable list hid controllers, and a one-line "Also connected" didn't scale to 8.
  - It replaces the lab's `.lounge` chips and the game's collapsed list.
- **`variant="list"`** (the Controls sheet, the lab's Controllers panel): one row per controller with `shortName`, connection (`Gamepad`, `WebHID · gyro`, `Steam`) and chips in the existing `uf-chip` tones: **AVAILABLE** or **SLOTTED** (these read CONNECTED and JOINED before ui 0.7), the game's own chip for a player in a position when it passes one (`labels.positioned`: Tandemonium's SEATED), READY, and UNAVAILABLE while a slotted controller is. This is the troubleshooting view: "does the game see my controller?"
- **`active`** pulses the lab's "being used now" dot. It means input in the last second, whether or not a slot holds the controller.
- **Events:** `uf-controller-roster:select` (`detail.id`), for "Change controller".

### 8. `uf-sheet`: one shell for panels and dialogs
- The game has about 15 hand-made overlays with different backdrops, close rules and focus handling. Several don't close on ◯ / B (finding: Garage), and the phone sheet re-implements its own pad polling to close.
```html
<uf-sheet id="controls" heading="Controls" placement="center" open> …content… <div slot="actions">…</div> </uf-sheet>
```
- **Props:** `title`, `open`, `placement` (`center | side | bottom`), `size` (`sm | md | lg`), `dismissible` (default true).
- **Behaviour:** a scrim plus a card. It covers only the stage (`inset-inline-end: var(--uf-stage-inset)`), so a lobby painting stays visible. Back (◯ / B / Esc) closes it. It's its own FocusController scope while open, with focus restored on close.
- **Events:** `uf-sheet:open`, `uf-sheet:close`.
- **Header:** title plus a "◯ Close" `uf-controller-glyph`. The `actions` slot is a right-aligned footer row.
- **Used by:** the Controls sheet, phone as controller, help, leaderboard, profile, settings, and the in-ride options / quick menu. End-of-ride screens can use `placement="center" size="lg"` with one shared action bar; the review found game over, victory and demo end all different.

### 9. `uf-system-bar`: the system bar
```html
<uf-system-bar>
  <uf-controller-glyph slot="back" button="back"></uf-controller-glyph>            <!-- "◯ Back", hidden on the root step -->
  <uf-button size="pill" icon="help">Help</uf-button> … <uf-button size="pill" id="controls-pill">…</uf-button>
</uf-system-bar>
```
- Fixed to the stage bottom (84px at TV scale).
- **Layout:** Back on the left (reads `uf-flow`'s history: hidden when there's nothing to go back to), a start group, and an end group.
- **Focus (decided):** no dedicated button. The bar is a focus row below the step, reached with ↓ on the d-pad or the left stick (FocusController already reads both) from the step's last row.
  - ↑ returns to the item you left, because the step's focus is remembered.
  - ← / → move along the bar.
  - Long steps don't get in the way: Back (◯ / B) is the most-used bar action and is a button already, and nothing else in the bar is urgent.
  - A shortcut can be added later if playtests show players hunting for it.
  - This is the "toggle columns outside the steps need a home" problem in the plan's "Next" item 1, solved by giving them one.
- **Also absorbs:** the version and credits, which move into Help, ending the overlap between the footer and Back.

### 10. `uf-setting`: a setting row
- Label, a muted description, and an On/Off pill. Variants: `toggle` and `value` ("Automatic ›").
- An optional `slot="detail"` holds an indented sub-row (the gyro "Steering feel" slider + Recalibrate).
- Confirm toggles it. **Event:** `change`.
- **Used by:** the Controls sheet, settings and music volume. A `uf-slider` can wait until a second slider exists.

### 11. `uf-card`: selectable content card (already planned)
- Icon, title, description, a footer line (record / medal), `selected`, `locked`, `tone` (the game's tutorial dashed style and the gold Today's Road style become tones).
- Laid out by the parent in a row: four across fits 1385px. It fixes finding 1 (level select ran 140px off a 1080 screen while START RIDE had focus).
- **Also used by:** Garage items and Slingshot upgrades.

### 12. `uf-keypad` + `uf-join-code`: entering and showing short codes
- **`uf-join-code`**:
  - Display mode (`value="TNDM-K9NE"`): mono, tone-coloured; the inviting player's room code.
  - Entry mode (`prefix="TNDM–" length="4"`): empty slots with a cursor; the joining player's join screen.
  - Because both screens use the same element, they visibly match.
- **`uf-keypad`**:
  - An on-screen keyboard for d-pads. `alphabet` defaults to the room-code set `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, which fills an 8×4 grid exactly.
  - Delete and Done keys; a physical keyboard types straight into the linked `uf-join-code`.
  - About 4 moves per character, against up to 16 spinner steps today.
  - Events: `input` and `submit`.
  - Generic enough for profile names later.

### 13. `uf-qr`
- A QR code at couch-scanning size (≥ 420px at 1080p, white quiet zone), a caption, and a short link line.
- An optional "Can't scan?" disclosure shows the full link with its secret.
- Takes either `value` (the link; the kit draws it with a vendored QR encoder, as the game already does with `qrcode-generator`) or a prebuilt `svg`.
- **Decided: lives in the lab.** It's used by both the room invite and phone as controller.

### Tokens
- **TV scale:** the existing `@media (min-width: 1600px)` block in `tokens.css` sets `sm 14 / md 18 / lg 22 / xl 26 / 2xl 34`. The review's mockups needed `xs 16 / sm 20 / md 26 / lg 30 / xl 36 / 2xl 44` at 1080p to read from a couch.
  - **Decided: automatic on larger screens.** No opt-in. The sizes ramp with the viewport (`clamp()` on `vw`) instead of jumping at one breakpoint: phone values below about 1024px, reaching the TV values at 1920px and growing to 4K.
  - A 1080p desk monitor gets the TV sizes too. That's accepted: one look on every large screen.
  - The game's `--ls` scaling (`calc(N * var(--ls))`, from 1.8px at 1080p) then goes away screen by screen.
- **`--uf-stage-inset`:** the width reserved for an art panel (Tandemonium: 535px). Sheets, the bar and the stage all respect it.
- Existing tones cover a team's places: `--uf-color-first`, `-second`, `-team-a`, `-team-b` (the kit 0.8 names of the first two still work, deprecated). `uf-team tone="coop"` uses the first place's colour for its frame.

## Kit 0.4 (added 2026-10-20): room, Garage, end of ride

The review's remaining screens, built in the lab (#127) and then adopted in the game:
- `uf-player-card`: who a player is (avatar or initials, name, position line, stats, extra content). Replaces the room's video tiles; video sharing has been off since Tandemonium #400 D7.
- `uf-achievement`: earned · new · locked · progress. Used in the room, the end-of-ride "unlocked this ride" list and the toast.
- `uf-stat`, `uf-ledger`: figures and earnings. Used for victory stats, versus team results and every coin breakdown.
- `uf-pips`, plus `uf-card layout=row` with `meta` and levels: Garage upgrades.
- `uf-sheet tone` + `headline`: every result screen (game over, victory, demo end, versus, slingshot) with one action row.

## Compositions (documented, not new elements)

| Composition | Built from | Where |
|---|---|---|
| **Player select** | `uf-team` ×1 (co-op) or ×2 (versus) + `uf-controller-roster variant=strip` + `uf-step hint` with `uf-controller-glyph` | game versus + local co-op, lab lobby. The lab lobby adopts it first (it has the most state), then the game. |
| **Controls sheet** | `uf-sheet` + `uf-player-controller` (you) + `uf-controller-roster variant=list` + `uf-setting` rows (stick, gyro + feel/recalibrate, prompts, use phone) | game bottom bar "DualSense · stick" pill. The lab overlay can reuse it for per-controller settings. |
| **Join with a code** | `uf-join-code` (entry) + `uf-keypad` + `uf-controller-glyph` hints | game join step |
| **Online invite** | `uf-join-code` (display) + `uf-qr` + a status line ("Waiting for partner…") | game invite step, left column |
| **Lobby frame** | stage + art panel (`--uf-stage-inset`) + `uf-system-bar` | game only; the painting and wordmark are Tandemonium's |

## Stays in Tandemonium
- The art panel, the wordmark placement and the mode-button copy.
- Level content and level rules.
- The game's words for its positions (Tandemonium's two seats on the bike; team colours). Tandemonium passes Captain / Stoker as labels. Core and the kit take position words from the app: core's roster passes the app's position object through untouched (the row field is `seat` today), and the roster UI shows the `label` / `tone` the app supplies.
- End-of-ride content: only the sheet and action bar are shared.
- The bike preview (also fix: it sizes its renderer once at startup and never on resize).

## Moves to the lab after the UI step: rooms, join codes, phone as controller
**Decided (Pete, 2026-10-20):** the room / join-code logic and phone as controller move into the lab as shared packages. They are controller and multiplayer plumbing, not game rules, and the lab is where controllers are already proven.
- **Phone as controller:** the game's `js/phone-controller/` (`pad-protocol.js`, `phone-pad.js`, `phone-pad-host.js`, `phone-pad-ui.js`), the `phone/` phone page and the relay client become a lab package (working name `@usersfirst/controller-remote`). A phone then shows up as one more controller in `controllerRoster()` (connection `'phone'`), slotted like any pad, and the lab overlay can take phone controllers too. The game keeps only where its "Use your phone instead" entry sits.
- **Rooms and join codes:** creating a room, the `TNDM-XXXX` code format, joining by code or link, and partner presence become a lab package (working name `@usersfirst/rooms`). The game supplies its prefix and what a room carries (bike, level). `uf-join-code`, `uf-keypad` and `uf-qr` are its UI.
- **Order:** after the UI kit (steps 1–5) lands in the lab and the game. Each move is its own lab PR plus a game PR that deletes the game-side copy, same as the controller drivers before it (`sync-controller-core`).
- **Until then:** the game keeps running its own room and phone-as-controller code. The kit components only display what it hands them, so nothing is blocked.

## Bugs found by the review that these components must not hide
These are filed under #428. They're behaviour, not layout, and the new components should surface them correctly rather than draw over them.
1. With several pads connected at boot, no slot is bound for P1. In versus the last joiner becomes P1. On the invite step the game shows "Player 1: —" and offers every pad, the first player's own included, as Player 2.
2. A fifth versus controller appears nowhere once the teams are full. `uf-controller-roster` lists it, but the candidate logic should also stop dropping it.
3. The Puck is labelled "direct USB-C" (see §1).
4. Disconnecting a controller mid-ride does nothing. The player's `uf-player-controller` should say "Unavailable", and ask the player to connect it again.

## Order of work
1. **Core:** `shortName`, `glyphFamily`, `connection`, `controllerRoster()`, with tests in `packages/core/test`. The lab lobby switches its `devName()` / state derivation to them.
2. **Kit basics:** `uf-controller-glyph`, `uf-button` `sub` / `icon` / `pill`, the TV token block. Small, and used everywhere after.
3. **Players and controllers:** `uf-player-controller` (then `uf-seat`) extensions, `uf-team`, `uf-controller-roster`. The lab lobby migrates first (its `.teams` / `.tandem` / `.lounge` CSS goes away), then the game's versus and the invite step (round 5 of the mockups).
4. **Shells:** `uf-sheet`, `uf-system-bar`, `uf-setting`, then the Controls sheet composition. The game's toggle columns, back hint and footer go away, and plan item 1 (focus scoping) is closed by the bar's scope.
5. **Entry and cards:** `uf-join-code`, `uf-keypad`, `uf-card`, and `uf-qr` if the lab needs it.
6. **Game layout A** on top: the art panel, the wordmark on the art, the level row, the TV scale opt-in. Re-run `node scripts/ui-audit/capture.mjs` and `layout-mock.mjs` and compare against the mockups.

Each step is one lab PR (kit version bump plus a `ui-vX` tag) and one game PR (`npm run sync-ui` plus adoption). `ui:audit --check` ratchets the counts down as hand-built shells disappear.

## Naming
The rule:
- **Generic UI pieces** keep a short noun.
- **Domain pieces** spell out their domain as a word.
- **No abbreviations** (`cntrl`, `mp`): they don't read in markup, and `mp` could mean several things.

Everything keeps the `uf-` prefix, since it all ships from `@usersfirst/ui`.

| Kind | Elements | Why |
|---|---|---|
| Generic UI | `uf-button`, `uf-chip`, `uf-sheet`, `uf-card`, `uf-setting`, `uf-system-bar`, `uf-keypad`, `uf-qr` | Nothing about them is specific to controllers or multiplayer. `uf-setting` (was `uf-switch`): a row can be a toggle or a value. `uf-system-bar` (was `uf-bar`): "bar" alone says nothing. |
| Controllers | `uf-controller-glyph` (was `uf-glyph`), `uf-controller-roster` (was `uf-roster`) | Both are about physical controllers. "Roster" alone was ambiguous; "controller roster" says it is every controller and who it plays for, and it shares its name with core's `controllerRoster()`, so the element and its data are easy to find together (Pete's suggestion). |\| "list"` reads naturally on `uf-controller-roster`. |
| Multiplayer | `uf-player-controller` (was `uf-seat`), `uf-team`, `uf-join-code` (was `uf-code`) | `uf-player-controller` shows a player and its controller, the two things a lobby puts side by side. It was `uf-seat` until ui 0.7: "seat" is Tandemonium's word for a place on the bike, not a word of the shared model (Pete, 2026-12-06, lab #176). "Join code" says what the code is for. |

Core field names (`shortName`, `glyphFamily`, `connection`) stay short, because they sit on device entries inside `@usersfirst/controller-core`. The roster function is `controllerRoster()`, the same words as `uf-controller-roster`, so searching for one finds the other.

## Decisions (Pete, 2026-10-20)
1. **`uf-qr` lives in the lab.** It's used by the room invite and by phone as controller (§13).
2. **TV text size is automatic** on larger screens, ramping with the viewport. No opt-in (Tokens).
3. **No button jumps to the system bar.** You reach it with ↓ on the d-pad or the left stick, and ↑ returns where you were (§9).
4. **Lab first, then the game.** Each component is built in `packages/ui` and proven in the lab's apps (the lobby for players, teams and the controller list; the overlay pages for the sheet, settings and glyphs). Then it's vendored into Tandemonium with `npm run sync-ui` and adopted there (Order of work).
5. **Naming** as in the section above, with Pete's "controller roster" (`uf-controller-roster` + core `controllerRoster()`).
6. **No game vocabulary in shared packages.** Core's roster types a position's `team` / `role` as the app's own strings (passed through, with optional `label` / `tone` for display), not one game's place names. Fixed in #125.
7. **Rooms, join codes and phone as controller move into the lab** after the UI step (section above). Supersedes the earlier "stays in Tandemonium" line.

## Names and deprecated aliases (ui 0.7, lab #176)

The kit moved to the vocabulary of [CONTROLLERS-AND-PLAYERS.md](CONTROLLERS-AND-PLAYERS.md) in 0.7. Every older name still works, so a page written for 0.6 needs no change. The older names are removed with the kit's next major (lab #176, step 8).

| New name | Older name, still working | Where |
|---|---|---|
| `<uf-player-controller>`, class `UfPlayerController`, `elements/uf-player-controller.js` | `<uf-seat>`, class `UfSeat` (a thin subclass), `elements/uf-seat.js` (a re-export) | the lobby element |
| attribute and property `position` | `seat` (either works on either tag; on `<uf-seat>` the reflected attribute is still `seat`) | `uf-player-controller` |
| class names `uf-player-controller__position`, `__who`, `__dev`, `__badge`, `__check` | `uf-seat__role`, `__who`, `__dev`, `__badge`, `__check`: printed beside the new ones on `<uf-seat>` only | `uf-player-controller` |
| keyframes `uf-player-controller-pop`, `-bob` | `uf-seat-pop`, `uf-seat-bob` | `uf-player-controller` |
| `team.playerControllers()` | `team.seats()` | `uf-team` |
| row fields `slotted` and `available` (booleans) | `state: 'connected'` (no slot) and `'joined' \| 'seated' \| 'ready'` (slotted) | `uf-controller-roster` |
| row field `position` | `seat` | `uf-controller-roster` |
| chips AVAILABLE and SLOTTED | CONNECTED and JOINED. The words changed; there is no alias for visible text. | `uf-controller-roster variant="list"` |


Not renamed, and why:
- The states `open`, `candidate`, `joined`, `ready`, `locked`, and `who`, `dev`, `hint`, `tone`, `badge`: none of them is a retired word.
- `'seated'` in the older `state` field: it goes with that field.

Decided in ui 0.9: a lab team's places have no names. `uf-team` and the roster take the game's words for each order (`labels.places`) and each team (`labels.teams`); `positioned` / `takePosition` stay for a game that keeps positions of its own.

Decided in ui 0.8: the roster's wording about places. It says "slots" by default ("2 of 4 slots taken", "slots full", SLOTTED), and a game supplies its own words in `roster.labels`. Tandemonium, where a position is a seat on the bike, passes `{ slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' }` to keep what its players see today.
