## Part Two

The oven rumbles and glows orange. Then a little printer on its side clatters and
spits out a paper ticket:

```
(()(()))
```

"The dough lift," says Oma Krümel. "It won't move until you knock this ticket back to
it." The back of the manual explains how to read one:

```
DOUGH LIFT TICKETS

Each mark on the ticket is one knock.
    (   means a THUMP  (bd)
    )   means a CRACK  (sd)
Knock them in order, left to right, all inside one cycle.
```

The brackets aren't code here, just marks on paper. You turn each one into a sound
name.

## Example

A shorter ticket, `(()`, has three marks: `(`, `(`, `)`. That's THUMP, THUMP, CRACK,
so the dough lift wants:

```js
s("bd bd sd")
```

Your ticket has eight marks, so your pattern has eight sounds. Write it out, then play
it next to your Part One answer. Eight steps in one cycle play twice as fast as four:
the more steps share a cycle, the shorter each one gets.
