# Day 15: The Stencil

Under the pastry bench is a drawer of stencils: thin metal strips with holes cut in
them, for dusting sugar onto a strudel in patterns. Frau Zeiger picks one up and
holds it to the light.

"So that's how he did it," she says. "A barrel is only a stencil rolled into a
tube. Where there's a hole, there's a pin. Show me how these work."

```
THE SUGAR (what falls through), one chord per cycle:

    cycle 1:   C4 E4 G4 together
    cycle 2:   B3 D4 G4 together

THE STENCIL, eight slots per cycle, x = a hole:

    x . . x . x x .
```

## What you need to know

`.struct("...")` stamps a rhythm onto a pattern. You hear sound only where the
struct has an `x`, and the pattern underneath decides what that sound is.

```js
// c three times, in that rhythm
note("c").struct("x ~ x x")

// the rhythm stays put; the note changes each cycle
note("<c e>").struct("x x ~ x")
```

## Part One

Dust the two chords through the stencil: two cycles.
