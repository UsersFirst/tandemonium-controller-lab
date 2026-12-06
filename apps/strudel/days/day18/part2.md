## Part Two

The big hammer works differently. It has no card. Its loudness comes from an accent
wheel with three teeth, turning once per cycle, and each hit takes whatever
loudness the wheel is showing at the moment the hit lands.

```
ACCENT WHEEL, three equal teeth per cycle:

    1     0.5     0.8

THE HITS, all read from the same wheel:

    t    eight times a cycle, evenly
    K    twice a cycle, evenly
```

## What you need to know

A gain pattern doesn't need the same number of steps as the sounds. The sounds keep
their own rhythm, and each one takes the gain that is in force when it starts.

```js
// the first two claps loud, the last two soft
s("cp*4").gain("1 0.5")
```

Which tooth is showing when each hit lands? The first tooth covers the first third
of the cycle, and so on.

Play the big hammer: hats and kicks, one cycle.
