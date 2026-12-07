# @usersfirst/ui

Typed, build-free Web Components and design tokens shared by Tandemonium and the controller lab. Plan and rationale: [`docs/UI-DESIGN-SYSTEM-PLAN.md`](../../docs/UI-DESIGN-SYSTEM-PLAN.md).

- `src/tokens.css` — the only place a colour / size / radius is a literal. Host pages `<link>` it.
- `src/uf-element.js` — `UfElement` base: typed `static props`, attribute ↔ property reflection with coercion, batched render, `update()` fast path, `emit()`.
- `src/elements/uf-*.js` — one element per file, light DOM, token-only styles. Scaffold with `npm run ui:new-element -- uf-name --props "…"` from the lab root.
- `src/elements.d.ts` — tag → class map so `document.createElement('uf-button')` is typed.
- `src/focus-controller.js` — `FocusController`: controller-driven focus engine (linear + spatial), the same engine Tandemonium uses; `src/inputs.js` — `GamepadInput` / `ManualInput` sources. `uf-flow.attachFocus(fc)` scopes it to the active `uf-step`'s `focusables()`.
- `gallery.html` — every element in every state; captured by `npm run ui:screenboard -- --manifest ui-gallery`. Published at lab.housetandem.com/ui/gallery.html.
- `test/browser.test.mjs` — the elements in headless Chrome (skips without puppeteer).

## Elements (0.7)

| element | what it is |
|---|---|
| `uf-button` | the one button; `sub` (second line), `align="start"`, `size="pill"` (icon + label) |
| `uf-chip` | status tag |
| `uf-step` / `uf-flow` | a screen / one active screen with history; `attachFocus()` also scopes any linked `uf-system-bar` |
| `uf-player-controller` | a player and its controller in a lobby: open · candidate · joined · ready · locked; `position` is the game's word for the place (Captain, Player 3…); `hint` may hold a glyph. Was `uf-seat`, which still works (deprecated) |
| `uf-team` | the team box around `uf-player-controller`s (`tone` team-a · team-b · coop); `playerControllers()` lists them |
| `uf-controller-roster` | every connected controller: `variant="strip"` under the players, `"list"` in a Controls sheet; `rows` = core's `controllerRoster()`; a row's `availability` is `available` or `slotted`, `active` is input in the last second |
| `uf-controller-glyph` | a button prompt matching the controller (`button` role/position, `family` or page default via `UfControllerGlyph.setDefault`) |
| `uf-sheet` | one shell for panels and dialogs; Back/Esc/scrim close; `attachFocus()` |
| `uf-system-bar` | the bottom bar: Back + pills, linked to a `uf-flow` |
| `uf-setting` | a setting row (toggle or value) with an optional detail row |
| `uf-card` | a selectable content card (levels, garage) |
| `uf-join-code` + `uf-keypad` | show / type a join code with an on-screen keyboard |
| `uf-qr` | couch-sized QR (vendored `qrcode-generator`, MIT — `src/third_party/`) |
| `uf-person` | a signed-in player: picture, a Discord / Steam badge, name; `uf-player-controller` (`pic`, `source`) and `uf-controller-roster` rows (`person`) use it |
| `uf-player-card` | who a player is: avatar or initials, name, position line, stats, extra content (room, level summary) |
| `uf-achievement` | one achievement: earned · new · locked · progress; sm row or md card |
| `uf-achievement-grid` | every achievement as buttons by section, "n / N Unlocked"; `.achievements` + `.sections`; emits `uf-achievement-grid:select` |
| `uf-achievement-detail` | one achievement's card: badge, name, description, unlocked date / locked / progress bar, "No. n of N", its ID (`show-id`); `extraHtml` / `footHtml` for a game's own lines |
| `uf-achievement-sheet` | the grid in a `uf-sheet`; a badge lifts into its detail card; Back steps card → grid → closed; `attachFocus()` |
| `uf-stat` | one figure (icon, value, label); `variant=card` for team results |
| `uf-ledger` | earnings: line items, total, balance (coins, points…) |
| `uf-pips` | a level as dots (3 of 10) |

0.7 moves the kit to the vocabulary of [`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md) (Player, Controller, PlayerControllerSlot; lab #176). Nothing older breaks: a page written for 0.6 needs no change.

- **`<uf-player-controller>`** is the lobby element (was `<uf-seat>`). Its label is `position` (was `seat`): the game's own word for the place a player fills. The five states look and mean what they did:

  | `state` | player participation | controller availability |
  |---|---|---|
  | `open` | no player yet | none here: waiting for a press on any Available controller |
  | `candidate` | no player yet | Available (present, in no PlayerControllerSlot), offered for this position |
  | `joined` | joined | Slotted (its slot is bound and connected) |
  | `ready` | joined, and ready (the game's flag) | Slotted |
  | `locked` | none: the game has closed this position | none |

- **`<uf-controller-roster>`** rows say `availability: 'available' | 'slotted'`, and the list's chips read AVAILABLE and SLOTTED (they read CONNECTED and JOINED). `active` still means input in the last second, so an Available controller can be active. A row's `position` is the game's position for its player.
- **`uf-team.playerControllers()`** lists a team box's players.

### Deprecated in 0.7, removed with the next major

| Deprecated | Use | Still works how |
|---|---|---|
| `<uf-seat>`, `UfSeat`, `@usersfirst/ui/elements/uf-seat` | `<uf-player-controller>`, `UfPlayerController`, `…/elements/uf-player-controller` | `UfSeat` is a thin subclass on the old tag: same attributes, properties and looks. It warns once in the console. |
| `seat` attribute and property | `position` | Either name works on either tag. On `<uf-seat>` the reflected attribute is still `seat`. |
| class names `uf-seat__role`, `__who`, `__dev`, `__badge`, `__check` | `uf-player-controller__position`, `__who`, `__dev`, `__badge`, `__check` | `<uf-seat>` prints both sets, so page CSS for `uf-seat …` still matches. `<uf-player-controller>` prints the new set only. |
| keyframes `uf-seat-pop`, `uf-seat-bob` | `uf-player-controller-pop`, `-bob` | Both are defined. |
| `uf-team.seats()` | `playerControllers()` | Same list (both tags). |
| roster row `state: 'connected' | 'joined' | 'seated' | 'ready'` with no `availability` | add `availability` | `connected` reads as available; the other three as slotted. |
| roster row `seat` | `position` | Read when `position` is absent. |

The roster still says "seats taken", "seats full", "take a seat" and SEATED about the game's positions; that wording is not settled (lab #176).

0.6.1 adds `uf-achievement-detail` `.footHtml` (a game's own line under the status and its bar: Tandemonium's "Best: Daily Ride · date, time") and an item's own `kicker` / `status` for the card (Tandemonium's "Earned with a friend").

0.6 adds `uf-person`: `uf-player-controller` and controller rosters show the signed-in player (picture + sign-in badge) next to the controller.

0.5 adds the achievements set (`uf-achievement-grid`, `uf-achievement-detail`, `uf-achievement-sheet`), data-driven so any game (Tandemonium's 100, 7, 11, Doubles' 22) shows its own list.

0.4 also adds `uf-card layout=row` (+ `meta`, `level`/`levelMax` pips) for upgrade lists and `uf-sheet tone` + `headline` for result screens.

Text sizes ramp automatically from 1024px to TV sizes at 1920px (`tokens.css`); `--uf-stage-inset` reserves room for an art panel. Position words (captain, team names…) always come from the app. Plan: [`docs/UI-KIT-TV-COMPONENTS.md`](../../docs/UI-KIT-TV-COMPONENTS.md).

```
npm run typecheck            # tsc --checkJs, no emit
npm test -w @usersfirst/ui   # node:test
```

Usage in a page (raw ESM, no build):

```html
<link rel="stylesheet" href="./lib/ui/tokens.css">
<uf-button label="START RIDE" variant="accent" size="lg"></uf-button>
<script type="module" src="./lib/ui/index.js"></script>
```
