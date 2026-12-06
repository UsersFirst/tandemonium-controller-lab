## Part Two

The bass oven is fed by the dough lift, the same lift whose ticket you knocked on
Day 1. It keeps a log, and the oven hums along with it:

```
LIFT LOG

The lift starts at floor 0.
Then it moves:    +2   +2   -2   +5   -3   -2   -2

The oven hums the floor the lift is on: once at the
start, and once after every move. Eight hums, one cycle.

Floors are steps of C major, counted from C2
(floor 0 is C2).
```

Pencilled underneath: *Second trip starts from floor 5, third from floor 3, fourth
from floor 4. Same moves every trip.*

## What you need to know

First work out which floor the lift is on for each hum: 0, then 2, and so on. Those
are step numbers for `n()` and `.scale()` from Day 9.

To move a whole pattern of step numbers, add to the numbers **before** they become
notes. `.add()` goes on the string of numbers, inside the brackets of `n( )`:

```js
// 2 3 4, which is e f g
n("0 1 2".add(2)).scale("C:major")

// c d e, then e f g
n("0 1 2".add("<0 2>")).scale("C:major")
```

Part One's `.transpose()` moves by piano keys, so it can leave the scale. Adding to
the step numbers moves along the scale, so every note stays in key.

(Careful: `.add()` placed after the closing bracket of `n( )` quietly does nothing.)

Play all four trips of the lift: four cycles.

As the last trip rumbles up, you can hear Oma Krümel in the bakery overhead,
humming the recipe card. The two fit together like a lid on a pot. Neither of you
says anything about it.
