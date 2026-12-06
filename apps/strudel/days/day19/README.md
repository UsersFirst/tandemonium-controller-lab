# Day 19: The Wobbly Mixer

The mixer from Day 7 has developed a wobble. It isn't broken, exactly. It swells
and fades as it turns, and Frau Zeiger won't let anyone fix it.

"That's it. That's what the bells want," she says. "Not loud, soft, loud, soft,
like stairs. A slope." She has been reading the mixer's loudness gauge at every
tick:

```
LOUDNESS GAUGE, read at each of sixteen ticks (hh),
one cycle:

    0.20   0.25   0.30   0.35   0.40   0.45   0.50   0.55
    0.60   0.65   0.70   0.75   0.80   0.85   0.90   0.95

Then it drops straight back to 0.20 and climbs again.
```

## What you need to know

Until now every value has come in steps. A **signal** is a value that changes
smoothly all the time. Each sound reads the signal at the moment it starts.

`saw` climbs steadily from 0 to 1 over a cycle, then drops back. `sine` rises and
falls in a smooth wave. `tri` goes straight up to 1 at the half-way point and
straight back down. All of them run from 0 to 1, and `.range(low, high)` stretches
them to the range you want.

```js
// swells and fades once per cycle
s("cp*8").gain(sine)

// sweeps from left to right
s("cp*8").pan(saw)

// up from 0.5 towards 1 and back again
s("cp*8").gain(tri.range(0.5, 1))
```

## Part One

Play sixteen ticks that follow the gauge: one cycle. No quotes needed.
