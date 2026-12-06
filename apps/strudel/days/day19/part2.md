## Part Two

The mixer hums as it wobbles, and the hum's pitch follows a second gauge. Somebody
has charted it on the wall in flour:

```
scale
step
  8 |             x
  6 |          x     x
  4 |       x           x
  2 |    x                 x
  0 | x
    +--------------------------
      1  2  3  4  5  6  7  8        eight hums, one cycle

Steps of C major, from C4.
```

## What you need to know

A signal has no steps of its own, so by itself it can't make notes. `.segment(n)`
reads it n times per cycle and turns the readings into n steps:

```js
// steps 0 1 2 3, which is c d e f
n(saw.range(0, 4).segment(4)).scale("C:major")
```

Which signal has the shape on the wall?

Play the hum: eight notes, one cycle.
