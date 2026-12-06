## Part Two

Frau Zeiger turns the slate over. On the back, in chalk so old it has stained the
stone, is a second list:

```
MARKET DAY

    2 cycles     KNEAD
    2 cycles     KNEAD and PROOF together
    3 cycles     KNEAD, PROOF and BAKE together
    1 cycle      a single crash (cr), one whole cycle long
```

"Sections," she says, copying it down. "Of course. He'd have built the tune the
same way."

## What you need to know

`arrange([cycles, pattern], ...)` plays each section for the number of cycles you
give it, one after another. Use `stack()` for the sections where several jobs
happen together.

```js
arrange(
  [2, tick],
  [1, stack(tick, boom)],
)
```

Every section starts its patterns from their beginning.

Play Market Day: eight cycles.
