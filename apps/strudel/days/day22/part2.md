## Part Two

The two gears turn. Frau Zeiger nods, and points higher up. There are three gears
on the main shaft, and above them hangs the hour bell.

```
            TEETH     TOOTH BY TOOTH
BRASS       3         K . .
IRON        4         . S . .
COPPER      5         . . . t .

All three click together, four clicks per cycle.

THE HOUR BELL (cr) must strike on the one click where
all three gears sound at once, and on no other click.
It lasts one click.

K = bd    S = sd    t = hh
```

"Get the bell on the wrong click," says Frau Zeiger, "and the whole village is
late for Christmas."

## What you need to know

No new notation today. Start by working out how many clicks it takes for all three
gears to be back where they began: the checker listens for exactly that long, 60
clicks, which is 15 cycles.

Then find the one click in those 60 where all three sound together. A small
example with two gears:

```
gear A, 2 teeth:   x .       sounds on clicks 1, 3, 5, 7 ...
gear B, 3 teeth:   . . x     sounds on clicks 3, 6, 9 ...

Together on click 3, then again every 6 clicks.
```

The bell is one more gear: a very big one with a single sounding tooth. `!` from
Day 3 repeats a step, so `~!5` is five rests in a row:

```js
// a six-tooth gear that only sounds on its third tooth
s("{~!2 cp ~!3}%4")
```

Play the three gears and the hour bell: fifteen cycles.
