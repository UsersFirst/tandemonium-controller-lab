# Day 11: The Bass Oven

Down the cellar steps is the oldest oven in the bakery. It doesn't knock and it
doesn't whistle. It hums, so low that the flour on the floor jumps. Oma Krümel
calls it the bass oven, and she lowers her voice when she does.

On its door is an iron wheel, marked in piano keys:

```
THE HUM, one cycle, four notes:      C2   C3   G2   C3

THE WHEEL, one click per cycle:      0    0    +5   +7

Each click moves the whole hum up by that many piano keys,
for one cycle. After four cycles the wheel starts again.
```

## What you need to know

`.transpose(n)` moves every note in a pattern by n piano keys: up for a positive
number, down for a negative one. Like most numbers in Strudel, n can be a pattern.

```js
// the same shape, one octave (12 keys) higher
note("c e g").transpose(12)

// cycle 1 as written, cycle 2 two keys up
note("c e g").transpose("<0 2>")
```

## Part One

Play the hum through all four clicks of the wheel: four cycles.
