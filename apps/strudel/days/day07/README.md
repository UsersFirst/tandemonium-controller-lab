# Day 7: The Slow Mixer

Flour, at last. It goes into the mixer: a copper bowl the size of a bathtub, with a
paddle like an oar. The paddle is far too heavy to hurry, and the plate riveted to
the bowl says so:

```
PADDLE: one full turn takes TWO cycles.
Eight equal positions per turn:

    K . . K   S . K .

TIMER: ticks four times in every cycle,
whatever the paddle is doing:

    t t t t

K = bd    S = sd    t = hh
```

So the paddle's eight positions are stretched across two cycles, four in each, while
the timer keeps its own pace on top.

## What you need to know

`/` slows a step down. `/2` makes it last twice as long, so a group followed by `/2`
needs two cycles to play once. Outside the quotes, `.slow(2)` does the same to a
whole pattern, and `.fast(2)` does the opposite (like `*2`).

```js
// cycle 1: bd sd     cycle 2: hh cp
s("[bd sd hh cp]/2")
s("bd sd hh cp").slow(2)    // the same thing
s("bd sd").fast(2)          // same as s("[bd sd]*2")
```

## Part One

Play the paddle and the timer together: the paddle's turn spread over two cycles,
the timer ticking four times in each.
