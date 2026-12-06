// When the operator may open a market at its current mark instead of at an auction price (POST /admin/open with
// atMark). The auction always has priority: with crossing orders the market opens through the auction. Without them,
// opening at the mark is allowed in two cases only: a market of a fictional player (its mark is the declared listing
// price), or a market that a completed deficit reset left closed (its mark is the market's own last price). It is never
// allowed on an open market, and it never reprices one: the price stays the current mark.

export interface AtMarkInput {
  fictional: boolean;
  /** A deficit reset finished and the market has not opened since (Guardian state `afterReset`). */
  afterReset: boolean;
  /** The guardian's record and the chain's cap: an open market has a cap above one raw unit. */
  opened: boolean; maxOi: bigint;
  /** Quantity the auction would match now. */
  crossingQty: bigint;
}

/** Why the market cannot open at its current mark now, or null. */
export function atMarkProblem(i: AtMarkInput): string | null {
  if (i.opened || i.maxOi > 1n) return "the market is open; opening at the mark applies only to a closed market";
  if (i.crossingQty > 0n) return "resting orders cross; the market opens at the auction price";
  if (!i.fictional && !i.afterReset) return "opening at the mark is allowed only for a market of a fictional player or to reopen after a deficit reset; this market opens through the auction";
  return null;
}
