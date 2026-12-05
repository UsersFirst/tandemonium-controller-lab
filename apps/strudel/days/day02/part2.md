## Part Two

The second tray is fancier. Some of its slots are split into smaller compartments,
and each compartment holds its own little piece of dough:

```
[K K] S . [. S K]
```

A bracketed slot takes the same time as any other slot, but its contents share that
time between them.

## What you need to know

Square brackets group steps so they share one step's time:

```js
s("bd [sd sd]")       // bd for half the cycle, then two quick sds in the other half
s("bd [~ [sd sd]]")   // groups can nest
```

Play the second tray: four slots in one cycle.
