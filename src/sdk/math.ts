// Integer arithmetic of the core program, reproduced exactly (E6 fixed point, floor or ceiling as the core does).
// These functions explain and attribute on-chain results; balances shown to users come from accounts or simulation.

export const E6 = 1_000_000n;
const BPS = 10_000n;

/** ceil(a × b / d) for non-negative operands. */
export const mulDivCeil = (a: bigint, b: bigint, d: bigint) => (a * b + d - 1n) / d;

/** Inclusive execution band: a fill may be at most floor(mark × maxMoveBps / 10,000) away from the mark. */
export function priceBand(mark: bigint, maxMoveBps: bigint): { low: bigint; high: bigint } {
  const d = (mark * maxMoveBps) / BPS;
  return { low: mark - d, high: mark + d };
}

/** Notional value in test USDC (E6) of `qty` units at `price`, rounded down. */
export const notional = (qty: bigint, price: bigint) => (qty * price) / E6;

/** Core computeMarginWithFloor: ceil(ceil(qty × mark / 1e6) × bps / 10,000), at least `floor` (Market.minMm).
 *  With imBps it is the initial margin, with mmBps the maintenance margin. Zero for no position. */
export function marginFor(qty: bigint, mark: bigint, bps: bigint, floor: bigint): bigint {
  if (qty === 0n) return 0n;
  const m = mulDivCeil(mulDivCeil(qty, mark, E6), bps, BPS);
  return m < floor ? floor : m;
}

/** Core trade fee on `qty` at the mark: ceil(ceil(qty × mark / 1e6) × tradeFeeBps / 10,000). */
export const tradeFee = (qty: bigint, mark: bigint, tradeFeeBps: bigint) => (qty === 0n ? 0n : mulDivCeil(mulDivCeil(qty, mark, E6), tradeFeeBps, BPS));

/** Cash that changes hands because a fill is away from the mark: ceil(qty × |exec − mark| / 1e6). The buyer pays it
 *  when exec > mark, the seller when exec < mark. */
export const spreadAmount = (qty: bigint, exec: bigint, mark: bigint) => mulDivCeil(qty, exec > mark ? exec - mark : mark - exec, E6);

/**
 * Marks at which a single-market position becomes liquidatable, derived from the core's margin rule
 * (takeover: equity < maintenance margin; ADL liquidation: equity < half of it, or bankrupt). `value` is equity
 * plus pending profit at mark `mark`. A short is liquidatable above the returned marks, a long below them; null
 * means never. Derived values: they ignore rounding, the minimum-margin floor and later fees.
 */
export function liquidationMarks(side: "long" | "short", qty: bigint, value: bigint, mark: bigint, mmBps: bigint): { takeover: bigint | null; adl: bigint | null; bankrupt: bigint | null } {
  if (qty === 0n) return { takeover: null, adl: null, bankrupt: null };
  if (side === "short") {
    // value − q(m − m0) < q·m·mm  ⇔  m > (value + q·m0) / (q·(1 + mm))
    const base = value * E6 + qty * mark;
    return { takeover: (base * BPS) / (qty * (BPS + mmBps)), adl: (base * 2n * BPS) / (qty * (2n * BPS + mmBps)), bankrupt: base / qty };
  }
  // value + q(m − m0) < q·m·mm  ⇔  m < (q·m0 − value) / (q·(1 − mm))
  const base = qty * mark - value * E6;
  if (base <= 0n) return { takeover: null, adl: null, bankrupt: null };
  return { takeover: (base * BPS) / (qty * (BPS - mmBps)), adl: (base * 2n * BPS) / (qty * (2n * BPS - mmBps)), bankrupt: base / qty };
}

/** The core's close cap of a leg: the most a trade can close of it now (Program.lean legCloseCapU64). `oiSide` and
 *  `rawSide` are the open interest and the raw basis of the leg's side; they differ after ADL. */
export function closeCap(rawLeg: bigint, oiSide: bigint, rawSide: bigint): bigint {
  if (rawLeg === 0n || oiSide === 0n || rawSide === 0n) return 0n;
  if (oiSide === rawSide) return rawLeg < oiSide ? rawLeg : oiSide;
  const q = mulDivCeil(rawLeg, oiSide, rawSide);
  return q < oiSide ? q : oiSide;
}

/** Raw basis removed from a leg when `qty` of it is closed, rounded up (Program.lean proportionalRawRedU64). */
export function rawReduction(qty: bigint, rawLeg: bigint, rawSide: bigint, oiSide: bigint): bigint {
  if (oiSide === 0n || rawSide === 0n) return rawLeg;
  if (oiSide === rawSide) return qty < rawLeg ? qty : rawLeg;
  const c = mulDivCeil(qty, rawSide, oiSide), r = c === 0n ? 1n : c;
  return r < rawLeg ? r : rawLeg;
}

/** Open interest and raw basis of one side of a market. */
export interface SideTotals { oi: bigint; raw: bigint }
/** Before one netted fill (core mode 4): the taker's leg that is being closed and its side, and the maker's leg on the
 *  other side (0: the maker has none) and that side. */
export interface CloseState { leg: bigint; side: SideTotals; maker: bigint; other: SideTotals }

/** One netted fill of `qty` against a taker who closes, as Program.lean tradeNettedCore executes it: both sides first
 *  close what both can (mode 1, which lowers both sides' open interest and raw basis, the raw basis rounded up), then
 *  the taker hands what is left of its leg to the maker (mode 2 or 3, which moves raw basis and leaves both sides as
 *  they are), and whatever is still left opens a position on the other side for the taker (`opened`). */
export function nettedClose(s: CloseState, qty: bigint): { state: CloseState; opened: bigint } {
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  let { leg, maker, side, other } = s;
  const both = min(qty, min(closeCap(leg, side.oi, side.raw), closeCap(maker, other.oi, other.raw)));
  if (both > 0n) {
    const rt = rawReduction(both, leg, side.raw, side.oi), rm = rawReduction(both, maker, other.raw, other.oi);
    leg -= rt; maker -= rm;
    side = { oi: side.oi - both, raw: side.raw - rt }; other = { oi: other.oi - both, raw: other.raw - rm };
  }
  let left = qty - both;
  const handOff = min(left, closeCap(leg, side.oi, side.raw));
  if (handOff > 0n) { leg -= rawReduction(handOff, leg, side.raw, side.oi); left -= handOff; }
  return { state: { leg, maker, side, other }, opened: left };
}

/** The largest quantity of one netted fill that does not open the other side, and that leaves the taker's leg at
 *  exactly zero when the fill closes it. It is the close cap, except when the maker can close part of it only: then
 *  the rounded-up raw reduction of that part leaves a close cap one raw unit short, and the close cap would cross zero. */
export function exactCloseQty(s: CloseState): bigint {
  const cap = closeCap(s.leg, s.side.oi, s.side.raw), makerCap = closeCap(s.maker, s.other.oi, s.other.raw);
  if (makerCap === 0n || makerCap >= cap) return cap;
  const r = rawReduction(makerCap, s.leg, s.side.raw, s.side.oi);
  return makerCap + closeCap(s.leg - r, s.side.oi - makerCap, s.side.raw - r);
}
