# Day 2: The Proofing Trays

With the oven warm, Oma Krümel leads you to the proofing room, where dough rests
before baking. Along the wall stands a rack of long wooden trays, each one divided
into slots. A dusty brass plate reads: *A TRAY PLAYS WHAT IT HOLDS, SLOT BY SLOT.*

The first tray has eight slots:

```
K . S . K K S .

K = bd     S = sd     . = an empty slot (silence)
```

## What you need to know

An empty step is written `~` (a dash `-` works too). It takes up a step's worth of
time but makes no sound.

```js
s("bd ~ sd ~")    // bd, silence, sd, silence
```

## Part One

Play the first tray: eight slots in one cycle, with silence where a slot is empty.
