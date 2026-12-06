## Part Two

The dough comes together, and as it thickens the mixer has to change gear. Beside
the bowl is a gear lever, and a log of the last good batch:

```
RECIPE (four steps):   K t S t

GEAR LOG, one line per cycle, then start again:

    cycle 1:   gear 1    (the recipe once)
    cycle 2:   gear 1
    cycle 3:   gear 2    (the recipe twice)
    cycle 4:   gear 4    (the recipe four times)
```

## What you need to know

The number you give `.fast()` or `.slow()` can be a pattern itself, written in
quotes. With `< >` it changes once per cycle:

```js
// cycle 1: bd sd     cycle 2: bd sd bd sd
s("bd sd").fast("<1 2>")

// the same idea, inside the quotes
s("hh*<2 4>")
```

Play the recipe through the gear log: four cycles.

When you're done, the mixer keeps turning without you. "It'll run till closing,"
says Oma Krümel. "Other years I never had to start it at all. Something kept time
for the whole bakery, and every machine just followed along. Then, the first night
of frost, it stopped." She shrugs, but she's looking out of the window, toward the
village square.
