# Day 13: Every Third Tray

Frau Zeiger has gone back to the tower to measure the barrel, and the bakery still
has a valley to feed. Trays ride a conveyor to the oven, and each tray is stamped
on the way. Above the belt hangs a brass arm that Oma Krümel calls the inspector.
On certain trays, it does something special.

```
STAMPER (one tray is one cycle):    K  S  [. K]  S

INSPECTOR'S LOG

    tray:    1   2   3   4   5   6   7   8
    mark:    .   .   .   F   .   .   .   F

F = that tray was stamped twice as fast
    (the whole pattern, twice over)

K = bd    S = sd
```

## What you need to know

`.firstOf(n, change)` applies a change on the first cycle of every n cycles.
`.lastOf(n, change)` applies it on the last.

The change is a tiny function. `x => x.fast(2)` means: take the pattern, call it
`x`, and give back `x.fast(2)`. When the change needs no settings you can pass its
name alone, like `rev`.

```js
// fast on cycles 1, 5, 9 ...
s("hh cp").firstOf(4, x => x.fast(2))

// fast on cycles 4, 8, 12 ...
s("hh cp").lastOf(4, x => x.fast(2))

// backwards on every second cycle
s("hh cp").lastOf(2, rev)
```

(`.every(n, change)` is another name for `.firstOf`.)

## Part One

Play the stamper with its inspector for four trays: four cycles.
