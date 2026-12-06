# Day 23: The Chopping Board

Two days to go. The gears are turning, the barrel is pinned, and the bakery smells
of apples, because five hundred strudels need filling. The chopping machine has a
board, a knife, and a habit: each time round it gives one quarter of the board a
double chop, and each time it's the next quarter along.

```
THE BOARD, one cycle:     K   S   t   c

CHOPPER LOG

    cycle 1:    [K K]   S       t       c
    cycle 2:    K       [S S]   t       c
    cycle 3:    K       S       [t t]   c
    cycle 4:    K       S       t       [c c]

K = bd    S = sd    t = hh    c = cp
```

## What you need to know

`.chunk(n, change)` cuts the cycle into n equal pieces and applies a change to just
one piece per cycle: the first piece on the first cycle, the second on the next,
and so on round.

The double chop is `.ply(2)`, from Day 13.

```js
// one quarter of open hats, moving along each cycle
s("hh*8").chunk(4, x => x.s("oh"))
```

## Part One

Play the chopper for four cycles.
