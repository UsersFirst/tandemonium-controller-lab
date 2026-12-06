# Day 20: Chance of Snow

It snows properly at last, and the valley goes soft and quiet. Inside, above the
cooling racks, hangs the snow box: a sifter that shakes icing sugar over the
strudel, a flake here and a flake there, never the same way twice.

"Except it is the same way twice," says Oma Krümel. "Grandfather didn't trust
luck. Chance in this bakery is very well behaved. Run the box tonight and it will
drop exactly the flakes it dropped last night."

```
SNOW BOX

A steady drum underneath: K, twice a cycle.
On top, eight flakes (hh) per cycle, but each flake only
has a chance of falling. The dial sets the chance that a
flake is LOST. It clicks into five positions:
0, 0.25, 0.5, 0.75 and 1.

LAST NIGHT'S LOG       x = the flake fell     . = lost

    cycle 1:    . x . . . . . .
    cycle 2:    x x x . x . . x
    cycle 3:    x x . x . . x .
    cycle 4:    . . x . . x x x
```

## What you need to know

`.degradeBy(amount)` removes each event with that chance: 0 never, 1 always, 0.5 a
coin toss. Inside the quotes, a `?` after a step is short for `.degradeBy(0.5)`.

Strudel's chance is repeatable. The same code drops the same events every time you
play it, which is the only reason a log like this can be matched.

```js
// each clap has a 2 in 10 chance of going missing
s("cp*4").degradeBy(0.2)
s("cp*4?")                   // each clap is a coin toss

// only the claps are left to chance
s("bd, cp*4?")
```

## Part One

Count how many flakes fell in the log to guess the dial. Then play the snow box so
it matches last night, flake for flake: four cycles, with the kick underneath.
