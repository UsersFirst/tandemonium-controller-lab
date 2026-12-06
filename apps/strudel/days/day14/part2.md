## Part Two

Further in, the silo doesn't answer once. It answers, and answers again, fainter
every time.

```
YOU KNOCK, eight slots, one cycle:

    K . . . S . . .

THE DEEP SILO: every knock sounds three times in all (yours,
then two echoes), one slot apart. Each echo is 0.6 times as
loud as the sound before it.
```

## What you need to know

`.echo(count, time, feedback)` repeats every event: `count` times in all, `time`
cycles apart, with each repeat's loudness multiplied by `feedback`.

Loudness in Strudel is called `gain`, and 1 is normal. Today the checker listens to
the gain as well as the sound, so the echoes have to fade by the right amount.

```js
// cp at gain 1, then once more a quarter later at gain 0.5
s("cp ~ ~ ~").echo(2, 1/4, 0.5)
```

Play the deep silo: one cycle.
