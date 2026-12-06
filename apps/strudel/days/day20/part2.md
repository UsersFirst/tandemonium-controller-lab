## Part Two

Somebody opens the back door and the wind gets in. Now every flake falls, but some
of them catch the draught on the way down:

```
WIND LOG       x = hh     o = the flake caught the wind: oh

    cycle 1:    o x x x x o o x
    cycle 2:    x x x o x x o x
    cycle 3:    x x x x x o x o
    cycle 4:    o x x x x x x x

The kick carries on underneath, twice a cycle.
The wind never touches it.
```

## What you need to know

`.sometimes(change)` applies a change to each event with a chance of one in two.
It has a family, from rare to common:

```
almostNever    1 time in 10
rarely         1 time in 4
sometimes      1 time in 2
often          3 times in 4
almostAlways   9 times in 10
```

`.sometimesBy(0.3, change)` lets you name the chance yourself.

```js
// most claps become rim clicks
s("cp*4").often(x => x.s("rim"))
```

Count the o's in the log, pick the word that fits, and play the wind: four cycles.
