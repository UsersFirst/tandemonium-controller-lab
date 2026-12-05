# Day 1: The Cold Oven

Klangdorf is a village high in the mountains, and every December its bakery bakes
strudel for the whole valley. This year the bakery woke up silent. The great oven is
cold, the mixers are still, and the head baker, Oma Krümel, is pacing the flour room.

"The machines in this bakery don't run on wood or coal," she tells you. "They run on
rhythm. My grandfather built them that way. Somebody has to play them back to life,
and you, I'm told, have a laptop."

She hands you the oven's manual. On the first page, under **WAKING THE OVEN**, it
says:

```
Knock four times, evenly, then repeat forever:

    THUMP   tick   CRACK   tick

THUMP = bd (bass drum)    tick = hh (hi-hat)    CRACK = sd (snare drum)
```

## What you need to know

In Strudel, `s("...")` plays sounds by name. Each word inside the quotes is a step,
and **all the steps in the quotes share one cycle evenly**. One cycle is the loop
that repeats forever, about 2 seconds at the default tempo.

```js
s("bd sd")        // two steps: bd for the first half, sd for the second half
s("bd sd hh")     // three steps: each gets a third of the cycle
```

## Part One

Write the pattern that wakes the oven: four steps, played as the manual says.

Play your pattern to hear it (ctrl+enter plays, ctrl+. stops), and check it when it
sounds right.
