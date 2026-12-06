# 🥨 Advent of Strudel

A 25-day calendar for learning [Strudel](https://strudel.cc), the live-coding music
language, one puzzle at a time. It borrows the shape of Advent of Code: one day a
day, two parts per day, a star for each part, and a story running through it all.

Each puzzle describes a sound. You write the Strudel pattern that makes it, and the
checker plays your pattern inside Node and compares every event (which sound plays,
when it starts, and how long it lasts) against the target. When they match, you get
the star.

## Play

In the browser: **https://lab.housetandem.com/strudel/**. Your code and stars stay in that browser.

In a terminal, from this folder (run `npm install` once at the repo root):

```bash
npm run aos                    # the calendar and your stars
npm run aos -- start 1         # copy Day 1's starter files into my/day01/
npm run aos -- read 1          # the puzzle (Part Two appears after the first star)
npm run aos -- listen 1 1      # a strudel.cc link that plays the target sound
npm run aos -- check 1 1       # check my/day01/part1.strudel
npm run aos -- link 1 1        # a strudel.cc link to your own code, to share
```

Write your code in `my/dayNN/partN.strudel`. It's plain Strudel, exactly what you'd
type in the browser REPL, so paste it into [strudel.cc](https://strudel.cc) to hear
it (ctrl+enter plays, ctrl+. stops). `my/` holds your work and your stars, and git
ignores it.

When a check fails, it lists the events you're missing and the extra ones you made,
with times in cycles (`1/4 → 1/2` is the second quarter of the first cycle).

## The calendar

| Day | Title | Learn |
| --- | --- | --- |
| 1 | The Cold Oven | s(), steps share a cycle |
| 2 | The Proofing Trays | ~ rests, [ ] subdivision |
| 3 | The Rolling Pins | * speed up a step, @ stretch a step, ! repeat a step |
| 4 | The Turning Racks | < > one step per cycle, nested alternation |
| 5 | Stacks in the Storeroom | , play layers at once, stack(), layers with different step counts |
| 6 | The Sieve | (k,n) euclidean rhythms, (k,n,r) rotation |
| 7 | The Slow Mixer | / slow a step down, .slow() and .fast(), patterned speed |
| 8 | The Tuning Fork | note(), octaves, sharps and flats, note numbers |
| 9 | The Recipe Card | n() and .scale(), a scale per cycle |
| 10 | The Choir Loft | chords: notes at once, chord() and .voicing() |
| 11 | The Bass Oven | .transpose() by keys, .add() by scale steps |
| 12 | The Backwards Clock | .rev(), .palindrome(), .iter() |
| 13 | Every Third Tray | .firstOf() and .lastOf(), x => functions, chained conditions |
| 14 | The Echo Chamber | .off(), .superimpose(), .echo() |
| 15 | The Stencil | .struct(), .mask() |
| 16 | The Running Order | const names, cat() and seq(), arrange() |
| 17 | Left Oven, Right Oven | .pan(), .jux() |
| 18 | The Loud and the Soft | .gain(), gain patterns with their own steps |
| 19 | The Wobbly Mixer | signals: saw, sine, tri, .range(), .segment() |
| 20 | Chance of Snow | .degradeBy() and ?, .sometimes() and friends |
| 21 | The Pick-and-Mix | chooseCycles() and |, choose() and wchoose() |
| 22 | The Gears | { } polymeter, % steps per cycle, when gears line up |
| 23 | The Chopping Board | .ply(), .chunk(), .linger() |
| 24 | The Christmas Market | five layers, five notations, an arrangement |
| 25 | The Village Square | the whole score, the 50th star |

Days 1 to 24 have two parts and a star for each. Day 25 has one part. Its second
star, the fiftieth, can't be earned by a check: it lights by itself once the other
49 are in, and brings the end of the story with it (`days/day25/epilogue.md`).

The story and the reasoning behind each day are in [PLAN.md](PLAN.md).

## Folders

```
web/             the browser version (index.html, app.js, markdown.js); published at /strudel
days/dayNN/      published with the site: puzzle text (README.md, part2.md), starter code, day.json, targets.json
reference/dayNN/ reference solutions and alternates (spoilers! never published)
lib/check.mjs    events, compare, links, playback: no imports, shared by the CLI and the web page
lib/node.mjs     runs Strudel in Node for the CLI and tests
bin/aos.mjs      the CLI
scripts/         builds targets.json from the references; --test proves each day sound
```

## Writing a day

1. Write `days/dayNN/day.json` (title, concepts, and per part: how many `cycles` to
   check and which `keys` to compare, such as `["s"]` or `["note"]`).
2. Write the puzzle in `README.md` (Part One) and `part2.md`.
3. Write starter files `part1.strudel` and `part2.strudel`. They must run but not pass.
4. Put the reference solution in `reference/dayNN/partN.strudel`, and every other
   way of solving it you can think of in `partN.alt1.strudel`, `partN.alt2.strudel`...
5. Run `npm test`. It rebuilds `targets.json` and `days/index.json` and checks that each reference makes
   events, each starter fails, each alternate passes, and the listen link sounds
   exactly like the target.

## The web version

The page loads Strudel's own editor, `<strudel-editor>` from `@strudel/repl` (pinned, from
unpkg), so the lab repo bundles no Strudel code. Check runs your code through that
editor's engine without playing it and compares the events with `lib/check.mjs`, the
same file the CLI uses. "Hear the target" plays the spoiler-free playback in the editor
without changing your code.

The site build (`scripts/build-site.js` at the repo root) publishes `web/`, `days/` and
`lib/check.mjs` to `/strudel`. To try it locally: `node scripts/build-site.js --env staging`
at the repo root, then serve `public/` and open `/strudel/`.
