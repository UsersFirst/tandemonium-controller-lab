## Part Two

Overnight somebody fitted a second inspector. Neither one is labelled, and the only
record is the log of the next twelve trays:

```
tray:   1   2   3   4   5   6   7   8   9   10  11  12
mark:   B   .   .   BD  .   .   B   D   .   B   .   D

B  = the tray was stamped backwards
D  = double-stamped: every knock landed twice,
     inside its own time
BD = both
```

Each inspector counts trays in its own way and has never heard of the other. Work
out each one's rule from the log.

## What you need to know

`.ply(2)` plays every event twice inside its own time, so `s("bd sd").ply(2)` is
the same as `s("[bd bd] [sd sd]")`.

Changes chain one after another, and each keeps its own count:

```js
s("hh cp").firstOf(2, rev).lastOf(3, x => x.ply(2))
```

Play all twelve trays: twelve cycles.
