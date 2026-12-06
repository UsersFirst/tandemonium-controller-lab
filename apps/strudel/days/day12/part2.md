## Part Two

The clock settles into a steady, sulky tick. Frau Zeiger sits down on a flour sack.

"The tower has a Glockenspiel," she says. "Twenty-three bells, and a barrel studded
with pins that plays them. Every machine in this bakery takes its beat from those
bells. On the first night of frost the barrel seized and half its pins sheared off,
and the whole valley went quiet. I can cut new pins. But the tune was never written
down. Your grandfather pinned that barrel by ear."

"He wrote it down," says Oma Krümel slowly. "Just never in one place. The recipe
card. The choir loft. The lift." She turns to you. "We've been playing it all week."

Frau Zeiger opens her notebook. "Then first I need to know how the barrel turns.
It never plays the same way two hours running. Each hour it starts a little further
round." She shows you the tower log:

```
hour 1:    C4 D4 E4 G4 A4 G4 E4 D4
hour 2:    E4 G4 A4 G4 E4 D4 C4 D4
hour 3:    A4 G4 E4 D4 C4 D4 E4 G4
hour 4:    E4 D4 C4 D4 E4 G4 A4 G4

One hour is one cycle.
```

## What you need to know

`.iter(n)` cuts the cycle into n equal pieces. Each cycle starts one piece later
than the last, and the pieces it skipped go on the end.

```js
// bd hh sd cp, then hh sd cp bd, then sd cp bd hh ...
s("bd hh sd cp").iter(4)
```

Before you choose n, look at how far the tune moves each hour.

Play the barrel for four hours: four cycles.
