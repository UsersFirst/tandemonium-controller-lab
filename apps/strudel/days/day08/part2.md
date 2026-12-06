## Part Two

The lower kettles whistle. The upper shelf stays quiet. Its kettles are older, and
they're labelled in her grandfather's own handwriting, the way he learned his notes
as a boy:

```
UPPER SHELF, one cycle, eight slots:

    C4  Es4  G4  B4  As4  G4  [66]  G4

HOW HE WROTE THEM
    The number is the octave: C4 is one octave above C3.
    -is on the end means sharp:         Fis = f#
    -es or -s on the end means flat:    Es = eb    As = ab
    B means b flat (bb). The note you call b, he called H.
    [66]: this kettle's label has burned off.
          Only its number is left.
```

## What you need to know

A number after the letter picks the octave. `c3` is what you get when you leave the
number off, and `c4` is one octave higher. `#` makes a note sharp and `b` makes it
flat.

Every note also has a plain number, counting piano keys: `c4` is 60, and each step
of 1 is the very next key, black keys included. So 61 is `c#4` and 62 is `d4`.

```js
note("c3 c4 c5")      // the same note in three octaves
note("f#3 bb3")       // a sharp and a flat
note("60 62 64")      // c4 d4 e4, by number
```

Play the upper shelf: eight slots in one cycle.
