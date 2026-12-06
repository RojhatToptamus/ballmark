// Quotes of the test market maker (agent.ts): resting bids and asks around the market's own mark, inside the trade
// band, limited by an inventory cap and by free collateral. It quotes only while the market trades normally: never
// during a transfer fee's way to the market, a walk, a stale oracle or any phase other than OPEN. The mark is the only
// reference price. No outside valuation is used. Sizes are set in notional (test USDC) and turned into units at a
// sizing mark that changes only when the mark has moved more than a threshold (sizing below), so that a small mark
// move does not change every order's size and replace it.
import type { MarketPhase } from "../../../src/sdk/api-types.ts";

export interface QuoteConfig {
  /** Distance of the first level from the mark, in basis points. */
  spreadBps: number;
  /** Levels per side, and the extra distance of each further level, in basis points. */
  levels: number; levelStepBps: number;
  /** Size of one level in E6 units. */
  size: bigint;
  /** Largest position (long or short) in E6 units that the quotes may build. */
  maxPosition: bigint;
  /** Oracle age in slots above which the maker stops quoting. The guardian updates at least every 150 slots. */
  maxOracleAgeSlots: number;
  /** Quote while a transfer fee is on UMA or on its way to Solana. Off by default: the asserted fee is public, so
   *  quotes near the old mark would be taken by traders who expect the fixing. */
  quoteDuringAssertion: boolean;
}

export interface QuoteInput {
  phase: MarketPhase; mark: bigint; band: { low: bigint; high: bigint }; oracleAgeSlots: number;
  /** The market's feed holds a fee that the mark has not reached (a walk or an opening). */
  feedActive: boolean;
  /** A transfer claim is UNDER_REVIEW, APPROVED or CARRYING (GET /state activeClaimId). */
  activeClaim: boolean;
  /** Signed position in E6 units: long positive. */
  position: bigint;
  /** Collateral free for new positions (E6 test USDC). At 1x a new unit needs its full price. */
  freeCollateral: bigint;
}

export interface Quote { index: number; side: "bid" | "ask"; price: bigint; qty: bigint }
export type QuoteResult = { quotes: Quote[]; stopped: null } | { quotes: []; stopped: string };

const E6 = 1_000_000n;

export function quotes(i: QuoteInput, c: QuoteConfig): QuoteResult {
  const stop = (why: string): QuoteResult => ({ quotes: [], stopped: why });
  if (i.phase !== "OPEN") return stop(`the market phase is ${i.phase}`);
  if (i.feedActive) return stop("a fixing is running: the feed holds a fee that the mark has not reached");
  if (i.activeClaim && !c.quoteDuringAssertion) return stop("a transfer fee is on its way to the market");
  if (i.oracleAgeSlots > c.maxOracleAgeSlots) return stop(`the oracle is stale (${i.oracleAgeSlots} slots since the last update)`);
  if (i.mark <= 0n) return stop("no mark");

  const out: Quote[] = [];
  // Room on each side before the inventory cap; the part of a fill that only reduces the position needs no collateral.
  let bidRoom = c.maxPosition - i.position, askRoom = c.maxPosition + i.position;
  let bidCash = i.freeCollateral, askCash = i.freeCollateral;
  // what the bids can still close of a short, and the asks of a long, after the levels placed so far
  let bidReduce = i.position < 0n ? -i.position : 0n, askReduce = i.position > 0n ? i.position : 0n;
  for (let level = 0; level < c.levels; level++) {
    const off = BigInt(c.spreadBps + level * c.levelStepBps);
    const bid = clamp((i.mark * (10_000n - off)) / 10_000n, i.band), ask = clamp((i.mark * (10_000n + off) + 9_999n) / 10_000n, i.band);
    const bidQty = sized(c.size, bidRoom, bidReduce, bidCash, bid), askQty = sized(c.size, askRoom, askReduce, askCash, ask);
    if (bidQty > 0n && bid < i.mark) {
      out.push({ index: level * 2, side: "bid", price: bid, qty: bidQty });
      bidRoom -= bidQty; bidCash -= opening(bidQty, bidReduce, bid); bidReduce = bidReduce > bidQty ? bidReduce - bidQty : 0n;
    }
    if (askQty > 0n && ask > i.mark) {
      out.push({ index: level * 2 + 1, side: "ask", price: ask, qty: askQty });
      askRoom -= askQty; askCash -= opening(askQty, askReduce, ask); askReduce = askReduce > askQty ? askReduce - askQty : 0n;
    }
  }
  return { quotes: out, stopped: null };
}

const clamp = (p: bigint, b: { low: bigint; high: bigint }) => (p < b.low ? b.low : p > b.high ? b.high : p);
/** Collateral a fill of `qty` needs at 1x: only the part beyond what it closes. */
const opening = (qty: bigint, reducible: bigint, price: bigint) => (qty > reducible ? ((qty - reducible) * price) / E6 : 0n);
function sized(size: bigint, room: bigint, reducible: bigint, cash: bigint, price: bigint): bigint {
  let q = size < room ? size : room;
  if (q <= 0n) return 0n;
  const affordable = reducible + (cash > 0n ? (cash * E6) / price : 0n);
  if (q > affordable) q = affordable;
  return q > 0n ? q : 0n;
}

/** Units per level and the inventory cap in units, derived from notionals at `mark`. */
export interface Sizing { mark: bigint; size: bigint; maxPosition: bigint }

/** The sizing to use at `mark`: the previous one while the mark is within `resizeBps` of the mark it was derived at,
 *  otherwise new sizes from the notionals (E6 test USDC) at the current mark. */
export function sizing(mark: bigint, n: { levelNotional: bigint; inventoryCap: bigint; resizeBps: number }, prev: Sizing | null): Sizing {
  if (prev && prev.mark > 0n) {
    const d = mark > prev.mark ? mark - prev.mark : prev.mark - mark;
    if (d * 10_000n <= prev.mark * BigInt(n.resizeBps)) return prev;
  }
  if (mark <= 0n) return { mark, size: 0n, maxPosition: 0n };
  return { mark, size: (n.levelNotional * E6) / mark, maxPosition: (n.inventoryCap * E6) / mark };
}

/** Whether a resting order should be replaced: missing, another side or size, or its price moved by more than `bps`. */
export function needsReplace(resting: { side: "bid" | "ask"; price: bigint; qty: bigint } | undefined, want: Quote, bps: number): boolean {
  if (!resting || resting.side !== want.side || resting.qty !== want.qty) return true;
  const d = resting.price > want.price ? resting.price - want.price : want.price - resting.price;
  return d * 10_000n > want.price * BigInt(bps);
}
