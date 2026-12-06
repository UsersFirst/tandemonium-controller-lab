## Part Two

At the very back of the drawer is a card of a different kind. It's creased down the
middle, and in the corner, in pencil, it says PIN CARD.

```
THE BARREL (always turning underneath),
sixteen notes per cycle:

    steps 0 2 4 7 of C major from C4, four times round

PIN CARD, folded in half. The half you can see:

    1 1 0 1

    1 = pins in: the bells play.    0 = pins out: silence.

Unfolded, the hidden half is the mirror image of the
half you can see. The whole card covers one cycle.
```

## What you need to know

`.mask("...")` lets a pattern through where the mask says 1 and silences it where
the mask says 0. Unlike `.struct`, a mask adds no rhythm of its own. The pattern
underneath keeps its own steps, and the mask only opens and closes over it.

```js
// hats in the first half of the cycle only
s("hh*8").mask("1 0")

// each number covers two hats
s("hh*8").mask("1 0 1 1")
```

Unfold the card, then play the barrel through it: one cycle.
