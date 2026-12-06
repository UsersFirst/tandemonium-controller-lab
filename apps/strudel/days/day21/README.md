# Day 21: The Pick-and-Mix

Four days to the market, and the bakery's stall needs its sweet machine. Oma Krümel
wheels it out from under a dust sheet: a glass hopper, a brass arm, and a row of
paper bags. Mohn gets into one of the bags at once.

"It picks for you," says Oma Krümel. "Children love it. Grandfather built it with
the same well-behaved chance as the snow box, so every year it picks the same."

```
THE HOPPER fills one bag per cycle,
and picks which bag by chance:

    bag A:    bd*2 sd
    bag B:    bd [~ bd] sd ~
    bag C:    bd sd*2

LAST YEAR'S LOG, one bag per cycle:

    A  B  C  A  A  A  B  A
```

## What you need to know

`chooseCycles(a, b, ...)` picks one of its patterns for each cycle, by chance. In
the quotes, a `|` between alternatives does the same thing.

Like all of Strudel's chance, the picks are repeatable. The order you list the
choices in matters, because the same roll of the dice lands on whichever choice
sits in that position.

```js
// each cycle: four hats, or two claps
s(chooseCycles("hh*4", "cp*2"))
s("hh*4 | cp*2")                    // the same
```

## Part One

Load the three bags in order, A then B then C, and play eight cycles. If the bags
are in the right order, your picks will match last year's log.
