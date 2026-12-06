# Day 18: The Loud and the Soft

Frau Zeiger has brought a bell hammer down from the tower, and she isn't happy
with it. "Every pin strikes just as hard as the last," she says. "A bell struck the
same way every time is an alarm."

"The kneading hammers have a card for that," says Oma Krümel. Her grandfather
wrote it in the Italian that musicians use:

```
KNEADING HAMMERS, eight hits (hh), one cycle:

    f    p    mf   p    f    p    mf   p

    f    forte: loud                gain 1
    mf   mezzo-forte: medium        gain 0.7
    p    piano: soft                gain 0.4
```

## What you need to know

`.gain()` sets how loud each sound is. You met it in the silo on Day 14: 1 is
normal, and smaller is quieter. Given a pattern, the gains line up with the steps.
Today the checker listens to the gain of every sound.

```js
s("cp*4").gain("1 0.5 1 0.5")     // loud, soft, loud, soft

// everything a little quieter
s("bd sd").gain(0.8)
```

## Part One

Play the kneading hammers with the card's loud and soft: one cycle.
