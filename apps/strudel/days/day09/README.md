# Day 9: The Recipe Card

Oma Krümel brings out a tin box of recipe cards, soft at the corners. "Grandfather
hid numbers in everything," she says. "He used to say a recipe you can't hum isn't
finished." She hands you the one on top.

```
APFELSTRUDEL          in C major, from C4

Take zero shortcuts. Crack two eggs into four cups
of flour. Peel seven apples. Add four spoons of sugar,
two of butter and one pinch of salt. Leave zero lumps.
```

"Read out only the number words, in order," she says. "Each one is a step of the
scale. And bakers count from zero: zero is the first note of the scale, one is the
next note up, and so on. Seven is the first note again, an octave higher."

## What you need to know

A scale is a set of notes that belong together. `n("...")` holds step numbers, and
`.scale("C:major")` turns them into notes: the scale's first note, a colon, then
its kind (`major` sounds bright, `minor` sounds darker). Put an octave number after
the first note to start higher or lower.

```js
n("0 1 2").scale("C:major")       // c d e

// a b c: same numbers, different scale
n("0 1 2").scale("A:minor")

// g4 b4 d5: this scale starts from g4
n("0 2 4").scale("G4:major")
```

## Part One

Play the card: eight number words, eight notes, one cycle.

(Writing the eight notes out with `note("...")` also earns the star. But then you'd
have to work out the scale yourself, and the card is about to make that a chore.)
