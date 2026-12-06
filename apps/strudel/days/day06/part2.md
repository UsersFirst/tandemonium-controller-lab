## Part Two

The sieve shudders, coughs out a cloud of flour, and stops. Mohn sneezes and stalks
out of the drum.

"Three screens," says Oma Krümel, wiping her glasses. "I forgot the middle one. And
they can't all start on the same slot, or the whole drum jams. That's what the third
number on the dial is for."

```
SCREEN    SOUND   KNOCKS   SLOTS   SLIDE
coarse    bd      3        8       0
middle    sd      2        8       2
fine      hh      5        8       ?
```

The fine screen's SLIDE number has worn off the dial. Somebody has pencilled what it
should sound like next to it:

```
fine screen, as it should be:    x . x x . x . x
```

## What you need to know

A third number slides the whole rhythm that many slots later. Whatever falls off the
end comes back around to the start.

```js
s("cp(3,8)")      // x . . x . . x .
s("cp(3,8,1)")    // . x . . x . . x     one slot later

// x . x . . x . .     two slots later:
//                     the last knock wrapped around
s("cp(3,8,2)")
```

Play all three screens together. For the fine screen, find the SLIDE that turns
`hh(5,8)` into the pencilled pattern. Work it out on paper, or try numbers and
listen.
