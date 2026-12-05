# Day 3: The Rolling Pins

The pastry bench has a row of mechanical rolling pins that flatten dough for the
strudel. They're jammed. The repair sheet pinned above the bench explains that each
pin listens for its own count, and the counts are written in the bakers' shorthand:

```
PIN RHYTHM, ONE CYCLE, FOUR EQUAL BEATS

beat 1:  K
beat 2:  t, twice, evenly
beat 3:  S
beat 4:  t, four times, evenly

K = bd    S = sd    t = hh
```

## What you need to know

`*` repeats a step inside its own time. `hh*2` is the same as `[hh hh]`.

```js
s("bd hh*2")      // same as s("bd [hh hh]")
s("hh*8")         // eight hi-hats in one cycle
```

## Part One

Play the pin rhythm: four beats in one cycle, following the sheet.


**Baker's pride (no star, just honor):** can you write it in under 25 characters?
