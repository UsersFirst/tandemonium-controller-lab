# Day 25: The Village Square

Christmas morning. The whole valley is in the square, stamping its feet. The
barrel is pinned, the gears are turning, the hammers know loud from soft. Frau
Zeiger puts a sheet of paper into your hands. It is written in three different
inks: a grandfather's, a baker's, and a clockmaker's.

"He never wrote it down in one place," says Oma Krümel. "So we did."

```
THE KLANGDORF GLOCKENSPIEL
pieced together from a recipe card,
a choir loft and a lift log

THE BELLS            sound: gm_glockenspiel
    The recipe card: scale steps 0 2 4 7 4 2 1 0,
    eight to a cycle. Four cycles, a scale for each:
    C major from C5, A minor from A4,
    F major from F4, G major from G4.

THE CHOIR            sound: piano
    C major, A minor, F major, G seventh.
    One chord per cycle, and the choir finds its own notes.

THE BASS OVEN        sound: sawtooth
    The lift: floors 0 2 4 2 7 4 2 0, eight to a cycle,
    as steps of C major from C2. Four trips, starting
    from floors 0, 5, 3 and 4.

THE BAKERY           drums
    bd: 3 knocks spread over 8 slots.
    cp: once, filling the second half of the cycle.
    hh: eight to a cycle.

THE ORDER
    4 cycles     the bells, alone
    4 cycles     bells and choir
    4 cycles     bells, choir and bass oven
    4 cycles     everyone
    1 cycle      the last chord: C4 E4 G4 C5 together
                 on the bells, one whole cycle long
```

## What you need to know

Nothing new. You have played every line of this already: the bells on Day 9, the
choir on Day 10, the bass oven on Day 11, the knocks on Day 6, and the order on
Day 16.

Today the checker listens to the notes **and** the sounds. So each part has to use
the sound the score names: put `.s("gm_glockenspiel")`, `.s("piano")` or
`.s("sawtooth")` on the end of it. The drums only need their names.

Build one part at a time. Give each a name with `const`, play it alone until it's
right, then put them in order with `arrange()`.

## The finale

Play the whole score: seventeen cycles.
