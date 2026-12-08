// TV menus driven by a phone as controller, a gamepad or a TV remote: move the focus among
// the visible buttons and links of a page, and press the focused one. No imports, so a game
// can keep an identical copy (test/play-hub.test.mjs checks the copies match):
//   apps/overlay/src/js/tv-focus.js, apps/strudel/web/hub/tv-focus.js
//
//   moveFocus('down')            move to the nearest control below the focused one
//   moveFocus('ok')              press the focused control
//   moveFocus('right', { root }) only controls inside root (an open dialog, say)

export const FOCUS_ACTIONS = ['up', 'down', 'left', 'right', 'ok'];
const SELECTOR = 'button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/**
 * The index to move to from `from` in direction `dir`, or `from` if there is none.
 * rects: [{ x, y, w, h }], one per control. Picks the nearest control whose centre lies in
 * that direction, weighting sideways distance so a move stays in its row or column.
 */
export function nearestInDirection(rects, from, dir) {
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

/** The controls a person could press now, in page order. */
export function focusables(root = document) {
  return [...root.querySelectorAll(SELECTOR)].filter((el) =>
    !el.disabled && !el.closest('[hidden], [inert], [aria-hidden="true"]') &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden');
}

/**
 * Move the focus, or press the focused control. With nothing focused yet, any action
 * focuses `first` (or the first control). Returns the control focused or pressed, or null.
 * @param {'up'|'down'|'left'|'right'|'ok'} action
 * @param {{root?: ParentNode, first?: Element|null}} [opts]
 */
export function moveFocus(action, { root = document, first = null } = {}) {
  const list = focusables(root);
  if (!list.length) return null;
  const at = list.indexOf(document.activeElement);
  if (at < 0) {
    const el = first && list.includes(first) ? first : list[0];
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: 'nearest' });
    return el;
  }
  if (action === 'ok') { list[at].click(); return list[at]; }
  const rects = list.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  const el = list[nearestInDirection(rects, at, action)];
  el.focus({ preventScroll: true });
  el.scrollIntoView?.({ block: 'nearest' });
  return el;
}

/** What to show on a phone for the focused control: its label, short. */
export function focusLabel(el) {
  if (!el) return '';
  const t = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  return t.length > 40 ? t.slice(0, 39) + '…' : t;
}
