## Part Two

The pins roll, but the long pin at the end of the bench is still stuck. Its sheet
counts in units instead of beats:

```
LONG PIN, ONE CYCLE, SEVEN EQUAL UNITS

K  lasts 3 units
S  lasts 1 unit
t  then 3 times, 1 unit each
```

## What you need to know

`@` stretches a step: it takes up that many units of time. `!` repeats a step as
separate full steps, so `hh!3` is the same as `hh hh hh`.

```js
s("bd@3 sd")      // bd for 3/4 of the cycle, sd for the last 1/4
s("bd sd!2")      // same as s("bd sd sd")
```

Play the long pin. The checker compares when each sound starts **and how long it
lasts**, so `bd ~ ~` (a short kick, then silence) is not the same as `bd@3`.
