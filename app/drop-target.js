// Match the visible hand even when the table editor has moved or resized it.
export function pointInRects(x, y, rects, padding = 12) {
  return rects.some(r => r.width > 0 && r.height > 0 &&
    x >= r.left - padding && x <= r.right + padding &&
    y >= r.top - padding && y <= r.bottom + padding);
}
