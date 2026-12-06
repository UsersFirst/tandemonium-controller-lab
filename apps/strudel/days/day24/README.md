# Day 24: The Christmas Market

Christmas Eve. The stalls go up in the square, under a tower that is still dark and
still silent. Every stall has a small machine of its own, built by the same
grandfather, and every stall-keeper writes its rhythm down in their own way. You
have met all of those ways before.

```
1. CHESTNUT ROASTER, written as a sieve dial
       sound bd     KNOCKS 3     SLOTS 8     SLIDE 0

2. PRETZEL STAND, written as a proofing tray, four slots
       .   c   .   [c c]

3. CANDLE STALL, written as a rack log,
   eight steps per turn
       turn 1:    t t t t t t t t
       turn 2:    t t t t t t t o
       and so on, turn and turn about

4. TOY STALL, written as a gear: 3 teeth,
   eight clicks per cycle
       r . .

5. THE SLEIGH, written as a rolling-pin count
       sleighbells, four times a cycle, evenly

c = cp    t = hh    o = oh    r = rim
```

## What you need to know

Nothing new today. Everything here comes from an earlier day:

```
(knocks,slots)     Day 6          ~ and [ ]     Day 2
< >                Day 4          { }%n         Day 22
*                  Day 3          ,             Day 5
```

`sleighbells` is a sound name, just like `bd`.

## Part One

Play all five stalls at once. The checker listens for six cycles, which is how long
it takes the candle stall and the toy stall to come back round together.
