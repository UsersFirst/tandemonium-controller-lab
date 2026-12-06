## Part Two

By the afternoon the knife has started to stick. Each time round it gets through
less of the board before it jumps back to the beginning:

```
THE BOARD, eight steps:     K t S t K K S o

STUCK KNIFE LOG

  cycle 1:   K t S t K K S o    the whole board
  cycle 2:   K t S t K t S t    the first half, twice
  cycle 3:   K t K t K t K t    the first quarter, 4 times
  cycle 4:   K K K K K K K K    the first eighth, 8 times

K = bd    t = hh    S = sd    o = oh
```

"Leave it," says Oma Krümel. "It always does that before the market. I think it
gets excited."

## What you need to know

`.linger(fraction)` keeps only the first part of each cycle, and repeats it to fill
the whole cycle. The fraction can be a pattern.

```js
s("bd sd hh cp").linger(0.5)       // bd sd bd sd

// the whole cycle: nothing changes
s("bd sd hh cp").linger(1)
```

Play the stuck knife for four cycles.
