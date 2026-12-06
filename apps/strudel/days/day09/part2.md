## Part Two

You hum it back. Oma Krümel stops kneading.

"That's..." She shakes her head. "No. It's gone. Turn the card over."

```
BAKE IT FOUR DAYS RUNNING, one cycle for each day:

    first day      C major, from C4
    second day     A minor, from A3
    third day      F major, from F3
    fourth day     G major, from G3

Same numbers every day.
```

## What you need to know

The scale's name is a pattern too. With `< >` it changes once per cycle, and the
same step numbers land on different notes:

```js
// cycle 1: c e g     cycle 2: d f a
n("0 2 4").scale("<C:major D:minor>")
```

Play the card four days running: four cycles.
