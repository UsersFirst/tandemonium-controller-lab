# Day 5: Stacks in the Storeroom

The storeroom behind the bakery holds crates of sugar, raisins, and apples, stacked
in columns. Long ago, the bakers found that a stack of crates rings when you tap it,
and they started writing their rhythms as crate drawings. Oma Krümel finds the one
for the storeroom door:

```
    [C]
[H] [H] [O]
[K] [S] [K]
 1   2   3
```

"Each shelf is a row," she explains. "Every row plays at the same time as the others,
and each row plays its crates left to right across the whole cycle. An empty spot is
a rest."

```
K = bd    S = sd    H = hh    O = oh (open hi-hat)    C = cp (clap)
```

## What you need to know

Inside the quotes, a comma separates layers that play **at the same time**. Each
layer divides the cycle on its own.

```js
s("bd sd, hh hh hh hh")   // a two-step kick/snare under four hi-hats
```

## Part One

Play the storeroom door: one layer per shelf, all three at once.
