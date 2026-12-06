# Day 16: The Running Order

"I have the pins," says Frau Zeiger, "and I have the notes. What I don't have is
the order they go in."

"Same way we order everything," says Oma Krümel, and she takes down the slate that
hangs by the back door. Each day's jobs are chalked on it, and under them, the
order to do them in.

```
TODAY'S JOBS

    KNEAD     K . K .
    PROOF     . t . t
    BAKE      . S . [S S]

RUNNING ORDER, one cycle each:

    KNEAD, KNEAD, PROOF, BAKE, RUSH

RUSH = KNEAD, PROOF, BAKE, BAKE,
       all squeezed into a single cycle

K = bd    t = hh    S = sd
```

## What you need to know

You can give a pattern a name with `const`, then use the name as often as you
like. The last line of your code is the one that plays.

`cat(a, b, ...)` plays patterns one after another, one cycle each. `seq(a, b, ...)`
squeezes them all into one cycle.

```js
const tick = s("hh*4")
const boom = s("bd bd")

// cycle 1: tick    cycles 2 and 3: boom    then round again
cat(tick, boom, boom)

// both inside one cycle, half each
seq(tick, boom)
```

## Part One

Name the three jobs, then play the running order: five cycles.
