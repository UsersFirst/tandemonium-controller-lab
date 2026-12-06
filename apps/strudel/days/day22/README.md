# Day 22: The Gears

You climb the tower at last: ninety-one steps, with Frau Zeiger's keys jingling
ahead of you. Behind the clock face it is all gears, taller than you are, and none
of them are moving.

"They all click at the same pace," she says. "One tooth at a time, four clicks to a
cycle. But a gear with three teeth is back where it started after three clicks,
and a gear with four needs four. So they drift against each other. That drift is
the whole secret of a clock."

```
BRASS GEAR, 3 teeth:      K . .
IRON GEAR,  4 teeth:      t t o t

Both gears click one tooth at a time, together,
four clicks per cycle. When a gear runs out of teeth
it carries straight on from its first tooth.

K = bd    t = hh    o = oh
```

## What you need to know

Curly braces hold layers, separated by commas, that all step at the same pace. A
shorter layer simply comes round again sooner. This is called polymeter.

The first layer sets how many steps fit in a cycle, unless you say so yourself with
`%` after the closing brace.

```js
// 2 steps per cycle (set by the first layer);
// the hats drift
s("{cp rim, hh hh hh}")

// three sounds stepping at four steps per cycle
s("{cp rim sd}%4")
```

## Part One

Set both gears turning at four clicks per cycle, and play three cycles. After three
cycles, both are back where they began.
