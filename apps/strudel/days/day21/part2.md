## Part Two

Under the bags is a tray, and the brass arm fills it one scoop at a time. It picks
a jar for every scoop, and the jars are not equally full:

```
THE SCOOP ARM: eight scoops per cycle.
For each scoop it picks a jar:

    jar       sound    how often
    mints     hh       5 scoops in every 8, on average
    toffee    oh       2 in every 8
    fudge     cp       1 in every 8

LAST YEAR'S LOG       x = hh     o = oh     c = cp

    cycle 1:    x o x x x x x x
    cycle 2:    x o o x x x x x
    cycle 3:    c c x o x x o x
    cycle 4:    x x c x x c o o
```

## What you need to know

`choose(a, b, c)` picks one of its values by chance, with equal odds. It is a
signal, like `saw` on Day 19: it has no steps of its own, so `.segment(8)` asks it
for a pick eight times per cycle.

`wchoose([value, weight], ...)` is the same with weights. A value with weight 3 is
picked three times as often as a value with weight 1.

```js
// four picks per cycle, even odds
s(choose("bd", "sd").segment(4))

// bd three times as likely as sd
s(wchoose(["bd", 3], ["sd", 1]).segment(4))
```

List the jars in the order of the table, and play four cycles.
