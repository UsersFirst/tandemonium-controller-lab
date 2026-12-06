# Day 6: The Sieve

With the storeroom open, you and Oma Krümel haul sacks of flour to the sifting room.
The sieve is a brass drum as tall as you are. Curled up inside it, asleep and dusted
white, is a black cat.

"That's Mohn," says Oma Krümel. "She's the night shift." Mohn opens one eye and
stays exactly where she is.

The sieve shakes when it's knocked, and it's fussy: the knocks have to be spread
around the drum **as evenly as they will go**. A dial on the side has two numbers,
KNOCKS and SLOTS, and the label shows one setting drawn out:

```
KNOCKS 3, SLOTS 8:     x . . x . . x .

(three knocks, shared out as evenly as
 possible over eight slots)
```

The drum has two screens, and each one wants its own setting:

```
SCREEN    SOUND   KNOCKS   SLOTS
coarse    bd      3        8
fine      hh      5        8
```

## What you need to know

Right after a sound's name, `(knocks,slots)` spreads that many hits as evenly as
possible over that many steps. Musicians call these Euclidean rhythms, and a
surprising number of the world's drum patterns turn out to be one.

```js
s("cp(2,4)")      // same as s("cp ~ cp ~")
s("cp(3,4)")      // same as s("cp cp cp ~")
```

## Part One

Set both screens shaking at once: the coarse screen and the fine screen, each spread
over eight slots. (The comma from Day 5 plays two layers together.)

You could work out where five knocks go by hand, but you don't have to.
