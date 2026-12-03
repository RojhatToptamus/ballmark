// Aggregation of the personal LimitMatcher books into price levels for display. Asks and bids are sorted from
// the middle outwards; grouping rounds prices away from the middle (asks up, bids down).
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

function levels(orders: BookOrder[], side: "bid" | "ask", step: bigint, band: PriceBand, owner: string | null): Level[] {
  const low = BigInt(band.low), high = BigInt(band.high);
  const map = new Map<bigint, Level>();
  for (const o of orders) {
    if (o.side !== side) continue;
    const raw = BigInt(o.price), qty = BigInt(o.qty);
    const price = side === "ask" ? ((raw + step - 1n) / step) * step : (raw / step) * step;
    const level = map.get(price) ?? { price, qty: 0n, cumulative: 0n, notional: 0n, orders: 0, own: false, inBand: true };
    level.qty += qty;
    level.notional += (raw * qty) / E6;
    level.orders += 1;
    level.own ||= o.owner === owner;
    level.inBand &&= raw >= low && raw <= high;
    map.set(price, level);
  }
  const sorted = [...map.values()].sort((a, b) => (side === "ask" ? (a.price < b.price ? -1 : 1) : a.price > b.price ? -1 : 1));
  let running = 0n;
  for (const l of sorted) l.cumulative = running += l.qty;
  return sorted;
}

/** `step` is the grouping precision in E6 (10_000n groups to 0.01). */
export function aggregate(orders: BookOrder[], step: bigint, band: PriceBand, owner: string | null): Book {
  const asks = levels(orders, "ask", step, band, owner);
  const bids = levels(orders, "bid", step, band, owner);
  const bestAsk = orders.filter((o) => o.side === "ask").reduce<bigint | null>((m, o) => (m === null || BigInt(o.price) < m ? BigInt(o.price) : m), null);
  const bestBid = orders.filter((o) => o.side === "bid").reduce<bigint | null>((m, o) => (m === null || BigInt(o.price) > m ? BigInt(o.price) : m), null);
  return { asks, bids, bestAsk, bestBid };
}
