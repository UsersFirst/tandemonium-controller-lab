## Part Two

"Now both ovens at once," says Oma Krümel. "The right one has always been
contrary. Whatever the left oven plays, the right one plays backwards."

```
LEFT OVEN  (hard left):     K  t  S  [t o]

RIGHT OVEN (hard right):    the same pattern, backwards,
                            at the same time

o = oh
```

## What you need to know

`.jux(change)` plays a pattern in your left ear as it is, and a changed copy of it
in your right ear, both at once.

```js
// left: bd sd     right: bd sd bd sd
s("bd sd").jux(x => x.fast(2))
```

Play both ovens: one cycle.
