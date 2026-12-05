## Part Two

The door creaks open. Inside, the shelves aren't all the same width. The bottom shelf
is wide and holds four crates; the shelf above it is narrow and holds three:

```
top shelf (3 spots):      [H] [O] [H]
bottom shelf (4 spots):   [K] [ ] [S] [K]
```

Both shelves still play across the same single cycle, so their crates won't line up.
Three against four is a polyrhythm, and it's a good one.

## What you need to know

The layers in a comma group don't need the same number of steps. You can also build
layers with `stack()`, one pattern per argument:

```js
stack(
  s("bd sd"),
  s("hh hh hh"),
)
```

Play the storeroom shelves: four bottom crates against three top crates.
