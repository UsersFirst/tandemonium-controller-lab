# Advent of Strudel: plan

## What it is

A 25-day calendar that teaches Strudel from the first `s("bd")` to a finished piece.
It takes its shape from Advent of Code (AoC):

| AoC | Advent of Strudel |
| --- | --- |
| One puzzle a day, Dec 1–25 | Same |
| Story told across the days | Klangdorf's bakery: its machines run on rhythm, and you play them back to life before the Christmas market |
| Part Two appears after Part One, and twists it | Same: Part Two adds one new idea on top of Part One |
| Puzzle input to decode | Each day hands you a diagram, ticket, log or table to turn into a pattern |
| An answer you can check | The checker evaluates your Strudel in Node and compares every event (sound, start, length) with the target |
| Brute force works, elegance is pride | Writing out every event usually passes; "Baker's pride" notes dare you to go shorter |

Some days echo a well-loved AoC puzzle idea, in new words and with a musical twist.
They nod to the old puzzles; they don't copy them.

## How checking works

- `lib/strudel.mjs` loads `@strudel/core`, `mini`, `tonal` and `transpiler`, runs the
  learner's code exactly as the REPL would, and queries `cycles` cycles of events.
- Only the `keys` a part lists are compared (`s`, `note`, `gain`, `pan`...), so
  extras like `.bank()` or `.room()` never cost a star.
- Notes are compared as MIDI numbers, so `c3`, `C3` and `48` are equal.
- Strudel's random functions (`degradeBy`, `sometimes`, `choose`) give the same result
  every run, so days about randomness can be checked too (tested).
- `listen` builds a strudel.cc link that places each target event by hand with
  `compress()`. It sounds identical to the answer but doesn't show the idiom.
- `npm test` proves each day sound: the reference makes events, the starter fails,
  every alternate solution passes, and the listen playback matches the target.

All of these were tried in Node and check cleanly: `degradeBy`, `sometimes`,
`scale`, `off`, `jux` (pan), `sine.segment` (gain), `every`, `{}%`, euclid `(3,8)`,
`chord().voicing()`.

## The 25 days

Week 1 builds mini-notation. Week 2 adds pitch. Week 3 is transformations. Week 4
is texture, chance and signals. Days 23–25 put it all together.

| Day | Title | Part One | Part Two | AoC echo |
| --- | --- | --- | --- | --- |
| 1 ✅ | The Cold Oven | `s()`, steps share a cycle | decode a `(`/`)` ticket into 8 steps | 2015 Day 1 (brackets as instructions) |
| 2 ✅ | The Proofing Trays | `~` rests | `[ ]` groups | |
| 3 ✅ | The Rolling Pins | `*` | `@` and `!` | |
| 4 ✅ | The Turning Racks | `< >` alternation | nested alternation, read from a log | |
| 5 ✅ | Stacks in the Storeroom | `,` layers | `stack()`, 3 against 4 | 2022 Day 5 (crate stacks) |
| 6 | The Sieve | euclid `bd(3,8)` | rotation `(3,8,2)`, several at once | |
| 7 | The Slow Mixer | `/` and `.slow()` / `.fast()` | patterned speed `.fast("<1 2>")` | |
| 8 | The Tuning Fork | `note("c e g")` | octaves, sharps and flats, `note` numbers | |
| 9 | The Recipe Card | `n()` + `.scale()` | scale changes per cycle | 2023 Day 1 (digits hidden in words) |
| 10 | The Choir Loft | `stack` of notes, chords | `chord().voicing()` | |
| 11 | The Bass Oven | `.add()` / transposition | a bassline from a list of jumps | 2015 Day 1 again: floors up and down as pitch |
| 12 | The Backwards Clock | `rev`, `palindrome` | `iter` | |
| 13 | Every Third Tray | `every`, `firstOf`, `lastOf` | stacked conditions | 2018 Day 1 (looping frequency list) |
| 14 | The Echo Chamber | `off`, `superimpose` | `echo` / `stut`-style layers | |
| 15 | The Stencil | `struct` | `mask` | 2021 Day 13 (folding a grid to reveal letters) |
| 16 | The Running Order | `cat`, `seq` | `arrange` song sections | |
| 17 | Left Oven, Right Oven | `.pan()` | `jux(rev)` | |
| 18 | The Loud and the Soft | `.gain()` patterns | accents with `"1 .5 .8"` | |
| 19 | The Wobbly Mixer | `sine`, `saw`, `.range()` | `.segment()` to turn a signal into steps | |
| 20 | Chance of Snow | `degradeBy`, `?` | `sometimes`, `rarely` | |
| 21 | The Pick-and-Mix | `choose`, `chooseCycles` | `wchoose` weights | |
| 22 | The Gears | `{ }` polymeter, `%` | three gears, find when they line up | 2020 Day 13 (buses lining up) |
| 23 | The Chopping Board | `chunk`, `ply` | `linger`, `ribbon`-style slicing | |
| 24 | The Christmas Market | build a full groove from five machine logs | layer it with an arrangement | |
| 25 | The Village Square | one star: play the finale score | the 50th star appears when all 49 others are in, as in AoC | |

Days 6–25 are a draft. Each one gets written and tested the way Days 1–5 were, and
any of them can change once real players try them.

## Roadmap

Each step needs the one before it; there are no dates.

1. **Days 1–5 playable in the CLI.** Done.
2. **Playtest Days 1–5** with a few people new to Strudel. Watch where they get stuck,
   and fix the puzzle text and the checker's messages.
3. **Write Days 6–12**, one at a time, `npm test` green after each.
4. **Web version.** A static page per day with the puzzle, an embedded Strudel editor
   (`@strudel/repl`), a Check button running the same `lib/strudel.mjs` in the
   browser, and stars saved in localStorage. Same day files, no second copy.
5. **Write Days 13–25.**
6. **Daily unlock and sharing.** Days open one at a time through December; each
   solution gets a share card with its strudel.cc link.
7. **Optional later:** private leaderboards, a "golf" score (shortest code that passes),
   a free-form Part Three that's judged by ear, not checked.

## Open questions

- **Name and home.** Keep "Advent of Strudel"? Publish it under House Tandem, or as
  a separate community project? It's worth asking the Strudel community, since it
  teaches their tool.
- **License.** Strudel is AGPL-3.0. Running it locally is fine; a public web version
  that bundles it should be AGPL too, or load Strudel from its own CDN.
- **Samples.** The checker only compares sound names. In the browser they play from
  Strudel's default sample bank, which needs a network connection.
