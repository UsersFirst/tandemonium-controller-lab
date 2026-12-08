// Moving between tiles with arrows, a D-pad or a TV remote. Pure, so it can be tested in node.

/**
 * The tile to move to from `from` in direction `dir`, or `from` if there is none.
 * rects: [{ x, y, w, h }] in page coordinates, one per tile, in reading order.
 * Picks the nearest tile whose centre lies in that direction, weighting sideways distance
 * so a move stays in its row or column when it can.
 */
export function nextTile(rects, from, dir) {
  const c = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const a = c(rects[from]);
  let best = from;
  let bestScore = Infinity;
  rects.forEach((r, i) => {
    if (i === from) return;
    const b = c(r);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    let along;
    let across;
    if (dir === 'left') { along = -dx; across = dy; }
    else if (dir === 'right') { along = dx; across = dy; }
    else if (dir === 'up') { along = -dy; across = dx; }
    else if (dir === 'down') { along = dy; across = dx; }
    else return;
    if (along <= 1) return;
    const score = along + Math.abs(across) * 3;
    if (score < bestScore) { bestScore = score; best = i; }
  });
  return best;
}

/** Key → hub action. TV remotes send the arrow keys and Enter; Backspace/Escape are Back. */
export function keyAction(key) {
  return {
    ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down',
    Enter: 'ok', ' ': 'ok',
    Escape: 'back', Backspace: 'back', BrowserBack: 'back', GoBack: 'back',
  }[key] || null;
}

/**
 * Standard-mapping gamepad → newly pressed hub actions, given last frame's held set.
 * D-pad 12-15, left stick past 0.6, A (0) = ok, B (1) = back.
 */
export function padActions(pad, held) {
  const now = new Set();
  const b = (i) => !!(pad.buttons[i] && pad.buttons[i].pressed);
  const ax = pad.axes[0] || 0;
  const ay = pad.axes[1] || 0;
  if (b(12) || ay < -0.6) now.add('up');
  if (b(13) || ay > 0.6) now.add('down');
  if (b(14) || ax < -0.6) now.add('left');
  if (b(15) || ax > 0.6) now.add('right');
  if (b(0)) now.add('ok');
  if (b(1)) now.add('back');
  const pressed = [...now].filter((x) => !held.has(x));
  return { pressed, held: now };
}
