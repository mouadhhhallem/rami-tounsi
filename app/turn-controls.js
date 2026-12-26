// Derive the visible action availability from the same turn state used by the table.
export function turnControlOptions({ mine, ser9a, stealAllowed, full, first, drawn,
  closing, stockCount, pileCount, takeAvailable }) {
  const stockAvailable = stockCount > 0 || pileCount > 0;
  const canDraw = mine && !first && !drawn && !closing && !full && stockAvailable;
  return {
    stock: ser9a ? stealAllowed && stockAvailable : canDraw,
    pile: ser9a ? stealAllowed && pileCount > 0 : takeAvailable,
  };
}
