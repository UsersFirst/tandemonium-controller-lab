# Day 10: The Choir Loft

A ladder goes up to the loft over the ovens, where the steam pipes end in rows of
whistles. "The steam choir," says Oma Krümel from below. "One whistle is a note.
Several at once is a chord, and a chord is the difference between a noise and a
feeling."

Pinned to a beam is the choir's sheet:

```
STEAM CHOIR, one cycle, four chords:

              1    2    3    4
    top       G    A    A    G
    middle    E    E    F    D
    bottom    C    C    C    B2

Each column sounds all at once.
B2 is the B just below C.
(No number means octave 3, as always.)
```

## What you need to know

A comma plays things at the same time, just as it did for the drum layers on Day 5.
Inside square brackets, a comma stacks notes into a chord that takes up one step:

```js
note("[c,e,g]")             // three notes at once
note("[c,e,g] [d,f,a]")     // two chords, half a cycle each

// two layers work too: c with e, then d with f
note("c d, e f")
```

## Part One

Play the choir's four chords in one cycle.
