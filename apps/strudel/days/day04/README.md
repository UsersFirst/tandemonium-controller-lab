# Day 4: The Turning Racks

The cooling room is full of tall racks that turn slowly, like carousels, so every
strudel cools evenly. They turn by listening, and each rack changes its tune a
little every time it comes around.

The racks' logbook records what the first rack played on its last four turns. Each
turn is one cycle, and every cycle has four equal steps:

```
turn 1:   bd  sd  bd  hh
turn 2:   bd  cp  bd  oh
turn 3:   bd  sd  bd  hh
turn 4:   bd  cp  bd  oh
```

You could write out all four turns, but a rack's memory is tiny. It only fits **one**
cycle's worth of steps, so the steps that change must change by themselves.

## What you need to know

Angle brackets hold choices, and a step plays **one choice per cycle**, taking turns:

```js
s("bd <sd cp>")    // cycle 1: bd sd   cycle 2: bd cp   cycle 3: bd sd ...
```

## Part One

Write the first rack's pattern: four steps, two of which take turns.
