## Part Two

The second rack is older and stranger. Its log shows six turns, and the steps
don't even stay the same length:

```
turn 1:   bd       sd
turn 2:   [bd bd]  cp
turn 3:   bd       rim
turn 4:   [bd bd]  sd
turn 5:   bd       cp
turn 6:   [bd bd]  sd
```

Every turn has two equal halves. Look closely at the second half: it's working through
a list, but one item in that list is itself a list that takes turns.

## What you need to know

The choices inside `< >` can be groups, and they can be another `< >`. A nested
alternation only advances when its outer one lands on it:

```js
s("<bd [bd bd]>")         // bd, then [bd bd], then bd ...
s("<a b <c d>>")          // a b c a b d a b c ...
```

Write the second rack's pattern in one short line. (Writing out all six turns as
`<[...] [...] ...>` also earns the star, but it's like counting cards on your
fingers.)
