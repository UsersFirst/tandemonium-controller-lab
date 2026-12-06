# Day 14: The Echo Chamber

"The square is all stone," says Frau Zeiger. "Whatever the bells play comes back
off the church wall a moment later. I want to hear the tune the way the square will
hear it."

The nearest thing the bakery has to a stone square is the flour silo, which stands
empty until the next delivery. You climb in with a lantern. Mohn comes too, to
supervise.

```
YOU SING, eight slots, one cycle:

    C3  .  Eb3  .  G3  .  .  .

THE SILO ANSWERS everything you sing, one slot later
(one eighth of a cycle), and one octave higher (12 keys).
```

## What you need to know

`.off(time, change)` plays the pattern, plus a copy that arrives `time` cycles
later with a change applied to it. `.superimpose(change)` does the same with no
delay at all.

```js
// a hi-hat a quarter cycle after each drum
s("bd ~ sd ~").off(1/4, x => x.s("hh"))

// every note, plus the note 7 keys above it
note("c e").superimpose(x => x.transpose(7))
```

## Part One

Sing into the silo: your three notes and its three answers, in one cycle.
