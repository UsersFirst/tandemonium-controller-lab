## Part Two

The choir sings, and the loft fills with warm air. Then you notice a second rank of
pipes behind the first, with a card tied on in newer ink.

"That one's mine," says Oma Krümel. "I never learned to read his dots. I write the
chords by name and let the choir sort itself out."

```
SECOND RANK, one chord per cycle:

    C major      A minor      F major      G seventh
```

## What you need to know

`chord("...")` takes chord names, and `.voicing()` turns each name into actual
notes. A voicing is the choice of exactly which notes, in which octaves, play a
chord. Strudel picks them so each chord sits close to the one before, the way a
choir moves as little as it can.

```
CHORD NAMES
    C       C major (just the letter)
    Cm      C minor
    C7      C seventh
    Cm7     C minor seventh
```

```js
// D major, then E minor, one per cycle
chord("<D Em>").voicing()
```

Play the second rank: four chords, one per cycle.

If you're curious which notes the choir chose, break the pattern on purpose and
read the checker's list of what's missing.
