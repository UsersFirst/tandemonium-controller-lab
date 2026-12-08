# @usersfirst/ui

Typed, build-free Web Components and design tokens shared by Tandemonium and the controller lab. Plan and rationale: [`docs/UI-DESIGN-SYSTEM-PLAN.md`](../../docs/UI-DESIGN-SYSTEM-PLAN.md).

- `src/tokens.css` — the only place a colour / size / radius is a literal. Host pages `<link>` it.
- `src/uf-element.js` — `UfElement` base: typed `static props`, attribute ↔ property reflection with coercion, batched render, `update()` fast path, `emit()`.
- `src/elements/uf-*.js` — one element per file, light DOM, token-only styles. Scaffold with `npm run ui:new-element -- uf-name --props "…"` from the lab root.
- `src/elements.d.ts` — tag → class map so `document.createElement('uf-button')` is typed.
- `src/focus-controller.js` — `FocusController`: controller-driven focus engine (linear + spatial), the same engine Tandemonium uses; `src/inputs.js` — `GamepadInput` / `ManualInput` sources. `uf-flow.attachFocus(fc)` scopes it to the active `uf-step`'s `focusables()`.
- `gallery.html` — every element in every state; captured by `npm run ui:screenboard -- --manifest ui-gallery`. Published at lab.housetandem.com/ui/gallery.html.
- `test/browser.test.mjs` — the elements in headless Chrome (skips without puppeteer).

## Elements (0.11)

| element | what it is |
|---|---|
| `uf-button` | the one button; `sub` (second line), `align="start"`, `size="pill"` (icon + label) |
| `uf-chip` | status tag |
| `uf-step` / `uf-flow` | a screen / one active screen with history; `attachFocus()` also scopes any linked `uf-system-bar` |
| `uf-player-controller` | a player and its controller in a lobby: open · candidate · joined · ready · locked; `position` is the game's word for the place (First, Player 3…), `order` the player's order in its lab team; `hint` may hold a glyph. Was `uf-seat`, which still works (deprecated) |
| `uf-team` | the team box around `uf-player-controller`s (`tone` team-a · team-b · coop); `playerControllers()` lists them. Given a lab Team (`team`, `capacity`, `labels.places`) it renders the team's players in order, then the open places |
| `uf-controller-roster` | every connected controller: `variant="strip"` under the players, `"list"` in a Controls sheet; `rows` = core's `controllerRoster()`; a row is `available` (the controller's) and `slotted` (a slot exists for it), `active` is input in the last second, `teamNumber` / `orderInTeam` its player's lab team; `labels` are the game's own words for slots, places and teams |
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
| `uf-host-prompt` | the host prompt (0.11): the host's controller is gone; "connect it again, or press A on another controller"; `who`, `controller` (controller · phone), `reason` (unavailable · left), `confirm` (the glyph: A, ✕), `phones` (Become host), optional `qr`; DONE (focused) and Escape close "unavailable" (`uf-host-prompt:done`); "left" has no DONE |

0.11 adds `<uf-host-prompt>` for the lab's Host ([`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md), *Host*; controller-core 0.16, lab #196). controller-core decides when the prompt shows (`mgr.hostPrompt`, `'host-prompt-changed'`) and who takes the role (only the confirm button; a phone controller's Become host button); the element says so in the house words ("connect", "phone controller"; never "remote", "plug in", "hook up" or "pair"), with the confirm glyph of the controllers present (`confirmLabelFor(families)`: A, ✕, or both). On the "unavailable" prompt DONE has the focus, and DONE or Escape close it (call `mgr.dismissHostPrompt()`; close it on a pad's back or Start too). The "left" prompt has no DONE: it stays until someone takes the role. `heading` / `message` replace the default words for a game with a rule of its own; `hostPromptWords()` gives them to a game that draws its own panel. Sized for a TV and for a phone held sideways.

0.9 adds the lab's teams ([`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md), *Team*; controller-core 0.12). A team is an ordered group of players; the lab has no name for a player's place in it, only its order, so the game passes its words.

- **`<uf-team>` renders a lab Team.** Set `team` (core's `mgr.teams[i]`, or anything with an ordered `players` list) and the box makes one `<uf-player-controller>` per player in order, then open places up to `capacity`. `labels` are the game's words: `places` (the word for each order), `tones`, `open`, `openHint`, `unavailable`. `describePlayer(player, order)` adds the game's own view of a player (name, ready…). Without `team` the box keeps the children the app rendered, as before.

  ```js
  teamEl.team = mgr.teams[0];
  teamEl.capacity = mgr.maxPlayersPerTeam;
  teamEl.labels = { places: ['First', 'Second'], tones: ['first', 'second'] };   // the game's words for order 0 and 1
  ```

  Tandemonium passes Captain / Stoker as labels.
- **Tones `first` / `second`** (and `--uf-color-first` / `--uf-color-second`) colour order 0 and 1 in a team. The older tone names and tokens from kit 0.8 and before (`captain` / `stoker`) were removed in 0.10.
- **`<uf-player-controller order="…">`**: the player's order in its lab team (0 first, `-1` when not said). `position` stays the game's word for it.
- **`<uf-controller-roster>`** reads `teamNumber` and `orderInTeam` on a row (core 0.12 sends them on slot rows). The labels `places` and `teams` (lists of words) name them: the badge shows `places[orderInTeam]`, the list line `teams[teamNumber - 1] · places[orderInTeam]`. A row's own `position` still wins. With neither label set nothing changes. `positioned` and `takePosition` are unchanged: they are for a game that keeps positions of its own, picked after joining (Tandemonium's seats today).
- **Past a lowered limit** (core's `team.withinTeamLimit` / `player.withinPlayerLimit` false): `<uf-team>` marks the player's element `data-beyond-limit` and shows `labels.beyondLimit` as its line when the game gives one (Tandemonium: 'watching'); the roster adds a `labels.beyondLimit` chip for a row with `withinLimits: false`. Nothing shows by default.
- **`roster.labels`** now also returns `places: []`, `teams: []` and `beyondLimit: ''`.

0.8 brings the kit to the model of [`docs/CONTROLLERS-AND-PLAYERS.md`](../../docs/CONTROLLERS-AND-PLAYERS.md) (lab #176): a controller is Available or Unavailable, a PlayerControllerSlot exists from bind to unbind, a player has no state, and a position belongs to the game.

- **`<uf-controller-roster>` reads two row fields:** `available` (the controller's) and `slotted` (a slot exists for it). They are what controller-core 0.11's `controllerRoster()` sends. Rows in the older shape (`state: 'connected' | 'joined' | 'seated' | 'ready'`) are read as before: `connected` has no slot, the other three are slotted.
- **Its default words follow the rows' shape.** Rows in the new shape (a boolean `slotted`, as core 0.11 sends) get slot words: "2 of 4 slots taken", "slots full", SLOTTED, AVAILABLE, and every slotted row takes a place. Rows in the older shape only (`state` and no `slotted`) get exactly 0.6's words and counting: "1 of 2 seats taken" (seated and ready rows), "seats full", "joined · ✕ take a seat", and the list chips CONNECTED, JOINED, JOINED + SEATED, JOINED + READY. A page that hasn't moved sees no change. Setting `labels` replaces both defaults; `labels = null` goes back to them.
- **A game passes its own words through `labels`:**

  ```js
  roster.labels = { slots: 'seats', slotted: 'JOINED', positioned: 'SEATED', takePosition: 'take a seat' };   // Tandemonium
  ```

  | Label | Default | Where it shows |
  |---|---|---|
  | `slots` | `slots` | "2 of 4 slots taken", "slots full" |
  | `slotted` | `SLOTTED` | the list chip of a slotted row |
  | `available` | `AVAILABLE` | the list chip of a row with no slot |
  | `positioned` | (none) | the list chip of a row whose player has a position, in place of `slotted` |
  | `ready` | `READY` | a ready player |
  | `unavailable` | `Unavailable` | a slotted row whose controller is Unavailable |
  | `takePosition` | (none) | Set it when players pick a position after they join ("take a seat"). Places are then counted by position: a slotted row with no position hasn't taken one, and its strip chip says "joined · ✕ take a seat" (the `slotted` word, then this one). |

- **A slotted controller that is Unavailable says so:** the strip chip reads "Unavailable" and the list row gets an UNAVAILABLE chip. A row needs `available: false` for that. It is not a new state, and nothing else is listed while Unavailable.
- **The empty list** says "press a button on one, or connect it".
- **`<uf-player-controller>`** is unchanged. Its `position` is the game's label, and its five `state` values are looks (open · candidate · joined · ready · locked), not states of a player. When a joined player's controller is Unavailable the app says so in `dev` or `hint`.

### Removed in 0.10.0 (lab #176 step 8)

**Breaking: every older name is gone.** A page that still uses one shows an unknown tag or an unstyled row; nothing warns. Rows from controller-core 0.11 and later already have the new shape.

| Removed in 0.10 | Use |
|---|---|
| `<uf-seat>`, `UfSeat`, `@usersfirst/ui/elements/uf-seat` | `<uf-player-controller>`, `UfPlayerController`, `…/elements/uf-player-controller` |
| `seat` attribute and property | `position` |
| class names `uf-seat__role`, `__who`, `__dev`, `__badge`, `__check` | `uf-player-controller__position`, `__who`, `__dev`, `__badge`, `__check` |
| keyframes `uf-seat-pop`, `uf-seat-bob` | `uf-player-controller-pop`, `-bob` |
| `uf-team.seats()` | `playerControllers()` |
| tones `captain` / `stoker`, tokens `--uf-color-captain` / `--uf-color-stoker` | `first` / `second`, `--uf-color-first` / `--uf-color-second` (the same colours) |
| roster row `state` (`'connected'`, `'joined'`, `'seated'`, `'ready'`) | `slotted`, `available`, `position`, `ready` |
| roster row `seat` | `position` |
| the 0.6 words a roster gave rows with only `state` (CONNECTED, JOINED, SEATED, "seats taken") | set `roster.labels` |

A page that wants "seats taken", "seats full", "take a seat" and SEATED sets `labels` as above.

0.7 was the first step of the same move (the element `<uf-player-controller>`, `position`, `uf-team.playerControllers()`). Its roster row field `availability` followed an earlier draft of the model and is gone; it was never on `main`.

0.6.1 adds `uf-achievement-detail` `.footHtml` (a game's own line under the status and its bar: Tandemonium's "Best: Daily Ride · date, time") and an item's own `kicker` / `status` for the card (Tandemonium's "Earned with a friend").

0.6 adds `uf-person`: `uf-player-controller` and controller rosters show the signed-in player (picture + sign-in badge) next to the controller.

0.5 adds the achievements set (`uf-achievement-grid`, `uf-achievement-detail`, `uf-achievement-sheet`), data-driven so any game (Tandemonium's 100, 7, 11, Doubles' 22) shows its own list.

0.4 also adds `uf-card layout=row` (+ `meta`, `level`/`levelMax` pips) for upgrade lists and `uf-sheet tone` + `headline` for result screens.

Text sizes ramp automatically from 1024px to TV sizes at 1920px (`tokens.css`); `--uf-stage-inset` reserves room for an art panel. Position words (place names, team names…) always come from the app. Plan: [`docs/UI-KIT-TV-COMPONENTS.md`](../../docs/UI-KIT-TV-COMPONENTS.md).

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
