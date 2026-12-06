# Day 8: The Tuning Fork

"Bread only needs a beat," says Oma Krümel. "Strudel needs a tune."

She opens a drawer and unwraps a tuning fork from a tea towel. It was her
grandfather's. Along the glazing bench stands a row of copper kettles, and each one,
when it boils, whistles a single note. He tuned every one of them with that fork,
and stamped the note's letter on the lid.

```
GLAZING KETTLES, one cycle, eight slots:

    G  E  C  E  G  G  C  .

A letter is the note that kettle whistles.    . = no whistle
```

## What you need to know

`note("...")` plays pitches by letter: `c d e f g a b`. Everything you know about
`s("...")` still works: steps share the cycle, `~` is a rest, and so on.

With no sound named you hear a plain synth. Add `.s("piano")` to change the
instrument. From today the checker often listens to the **notes** and ignores which
instrument plays them.

```js
// three notes, one after another
note("c e g")
note("c e g").s("piano")    // the same, on a piano

// brackets, rests and the rest work as before
note("c [e g]")
```

## Part One

Play the kettles' call: eight slots in one cycle.
