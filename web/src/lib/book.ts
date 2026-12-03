// Aggregation of the personal LimitMatcher books into price levels for display. Asks and bids are sorted from
// the middle outwards; grouping rounds prices away from the middle (asks up, bids down). Once the market is open,
// each order is shown at the price it fills at now: an order flagged PRICE_IMPROVE that crosses the mark fills at
// the mark (the SDK's fillPrice rule), so it is shown there and not at its limit.
import { ORDER_FLAG } from "@ballmark/sdk";
import type { BookOrder, PriceBand } from "@ballmark/sdk/api-types";

export interface Level {
  /** Grouped price in E6. */
  price: bigint;
  /** Remaining quantity at this level in units (E6). */
  qty: bigint;
  /** Quantity from the best level up to and including this one. */
  cumulative: bigint;
  /** Sum of price × quantity of the orders at this level, in test USDC (E6). */
  notional: bigint;
  orders: number;
  /** At least one order at this level belongs to the connected wallet. */
  own: boolean;
  /** Every order at this level is priced inside the trade band. */
  inBand: boolean;
}

export interface Book {
  asks: Level[];
  bids: Level[];
  bestAsk: bigint | null;
  bestBid: bigint | null;
}

const E6 = 1_000_000n;

/** The price an order fills at now. Without a mark (before the opening) it is the order's limit. */
export function displayPrice(o: BookOrder, mark: bigint | null): bigint {
  const limit = BigInt(o.price);
  if (mark === null || !(o.flags & ORDER_FLAG.PRICE_IMPROVE)) return limit;
  return o.side === "bid" ? (mark < limit ? mark : limit) : mark > limit ? mark : limit;
}

function levels(orders: BookOrder[], side: "bid" | "ask", step: bigint, band: PriceBand, owner: string | null, mark: bigint | null): Level[] {
  const low = BigInt(band.low), high = BigInt(band.high);
  const map = new Map<bigint, Level>();
  for (const o of orders) {
    if (o.side !== side) continue;
    const raw = displayPrice(o, mark), qty = BigInt(o.qty);
    const price = side === "ask" ? ((raw + step - 1n) / step) * step : (raw / step) * step;
    const level = map.get(price) ?? { price, qty: 0n, cumulative: 0n, notional: 0n, orders: 0, own: false, inBand: true };
    level.qty += qty;
    level.notional += (raw * qty) / E6;
    level.orders += 1;
    level.own ||= o.owner === owner;
    level.inBand &&= raw >= low && raw <= high;
    map.set(price, level);
  }
  // Levels that can trade now come first, from the middle out; levels outside the band follow, whichever side of
  // the band they are on (an old ask below the band cannot be taken either).
  const sorted = [...map.values()].sort((a, b) =>
    a.inBand !== b.inBand ? (a.inBand ? -1 : 1) : side === "ask" ? (a.price < b.price ? -1 : 1) : a.price > b.price ? -1 : 1,
  );
  let running = 0n;
  for (const l of sorted) l.cumulative = running += l.qty;
  return sorted;
}

/** `step` is the grouping precision in E6 (10_000n groups to 0.01). `mark` is null before the opening. */
export function aggregate(orders: BookOrder[], step: bigint, band: PriceBand, owner: string | null, mark: bigint | null): Book {
  const asks = levels(orders, "ask", step, band, owner, mark);
  const bids = levels(orders, "bid", step, band, owner, mark);
  // Best prices and the spread count only orders inside the band: the others cannot be taken now.
  const low = BigInt(band.low), high = BigInt(band.high);
  const prices = (side: "bid" | "ask") =>
    orders.filter((o) => o.side === side).map((o) => displayPrice(o, mark)).filter((p) => mark === null || (p >= low && p <= high));
  const bestAsk = prices("ask").reduce<bigint | null>((m, p) => (m === null || p < m ? p : m), null);
  const bestBid = prices("bid").reduce<bigint | null>((m, p) => (m === null || p > m ? p : m), null);
  return { asks, bids, bestAsk, bestBid };
}
