# Day 17: Left Oven, Right Oven

The tower's bells hang in two racks, one on each side of the clock face, and the
tune is shared between them. "It has to move across the square," says Frau Zeiger.
"Otherwise it's just a music box."

To practise, Oma Krümel points you at the bakehouse, which has an oven at each end.
Put your headphones on for this one.

```
THE BAKEHOUSE FLOOR, four paces wide

  left wall                                  right wall
  pace 0     pace 1     pace 2     pace 3     pace 4
  [left oven]                              [right oven]

One cycle, four knocks:

    1.   K    at the left oven
    2.   t    one pace in from the left wall
    3.   S    at the right oven
    4.   t    one pace in from the right wall

K = bd    t = hh    S = sd
```

## What you need to know

`.pan()` places a sound between your left ear (0) and your right ear (1). The
middle is 0.5. Today the checker listens to where each sound is as well as what it
is.

```js
// the first hat hard left, the second hard right
s("hh hh").pan("0 1")
s("cp").pan(0.5)           // dead centre
```

## Part One

Play the four knocks, each in its place. Turn each position into a pan value: the
left wall is 0 and the right wall is 1.
