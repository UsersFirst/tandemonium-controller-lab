# Day 12: The Backwards Clock

The bakery's wall clock has been running backwards since the frost. Nobody
mentioned it, because nobody bakes by it. This morning it starts to chime,
backwards, and it won't stop.

A woman in a long grey coat lets herself in, shaking snow from a ring of keys.
"Zeiger," she says. "I keep the tower clock in the square. Yours follows mine,
Krümel, and mine has gone wrong. Get that one to behave and I'll tell you the rest."

Inside the clock's door is a card:

```
THE CHIME, as written:       C4  E4  G4  [A4 G4]

    Pendulum swings right: plays as written (one cycle).
    Pendulum swings left:  plays backwards (one cycle).

THE TOCK, as written:        C3  G3  .  G2

    Stuck in reverse: it plays backwards, every cycle.
```

## What you need to know

`.rev()` plays every cycle backwards. `.palindrome()` plays one cycle forwards and
the next one backwards, over and over. Groups are reversed on the inside too.

```js
note("c d e f").rev()            // f e d c
note("c d [e f]").rev()          // [f e] d c

// c d e, then e d c, then c d e ...
note("c d e").palindrome()
```

`stack(a, b)` from Day 5 plays two patterns together.

## Part One

Play the clock as it is right now: the chime swinging both ways, and the tock
running backwards underneath. Two cycles.
