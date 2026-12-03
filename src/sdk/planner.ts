// Take planning: which resting orders a taker fills, in which order, at which prices. Pure functions that follow
// the LimitMatcher's fill rules (LimitMatcher.lean tryFillOrderSlot). Simulation (preview.ts) then checks the plan
// against the chain, because orders reserve no collateral and the book can change at any time.
import type { PublicKey } from "@solana/web3.js";
import { LM } from "../percolator/index.ts";
import type { RestingOrder } from "./book.ts";
import type { PositionView } from "./reads.ts";
import { notional } from "./math.ts";

export interface TakeRequest {
  side: "buy" | "sell";
  qty: bigint;
  /** Worst acceptable price. Omitted: any price inside the band. */
  limitPrice?: bigint;
  /** The taker's wallet: its own orders are skipped (the core rejects a trade of a portfolio with itself). */
  excludeOwner?: PublicKey;
  /** Makers to leave out, for example after one failed in simulation. */
  excludeBooks?: PublicKey[];
  /** Closing a position: REDUCE_ONLY orders become eligible and fill in mode 1, which reduces both sides. */
  reduce?: boolean;
}
export interface MarketContext { markPrice: bigint; band: { low: bigint; high: bigint }; slot?: bigint }

export interface PlannedFill {
  order: RestingOrder;
  qty: bigint;
  /** Expected price: the order's limit, or the mark for a PRICE_IMPROVE order when the mark is better for the maker. */
  price: bigint;
  /** 4 NETTED, or 1 CLOSE for a REDUCE_ONLY order. */
  mode: 1 | 4;
}
export interface TakePlan {
  request: TakeRequest;
  markPrice: bigint;
  fills: PlannedFill[];
  /** Fills per transaction, in sending order. */
  groups: PlannedFill[][];
  filledQty: bigint;
  /** Requested quantity that no eligible order covers right now. */
  unfilledQty: bigint;
  averagePrice: bigint | null;
  worstPrice: bigint | null;
  notional: bigint;
}

/** Fills per transaction. Each fill adds about 100 bytes (two maker accounts, a refresh and the trade instruction),
 *  so six stay well below the 1,232-byte limit; previewTake reports the compute units actually used. */
export const MAX_FILLS_PER_TRANSACTION = 6;

/** Price at which `o` would fill now, or null when the matcher would skip it (expired, post-only crossing, or
 *  outside the band). */
export function fillPrice(o: RestingOrder, m: MarketContext): bigint | null {
  if (o.expirySlot !== 0n && m.slot !== undefined && m.slot > o.expirySlot) return null;
  const bid = o.side === "bid", mark = m.markPrice;
  if ((o.flags & LM.FLAG.POST_ONLY) && (bid ? o.price > mark : o.price < mark)) return null;
  const p = o.flags & LM.FLAG.PRICE_IMPROVE ? (bid ? (mark < o.price ? mark : o.price) : (mark > o.price ? mark : o.price)) : o.price;
  return p >= m.band.low && p <= m.band.high ? p : null;
}

function tieBreak(a: RestingOrder, b: RestingOrder): number {
  const ka = a.book.toBase58(), kb = b.book.toBase58();
  return ka !== kb ? (ka < kb ? -1 : 1) : a.index - b.index;
}

/** Best prices first. Within one book, orders at the same price fill in slot order, as the matcher scans. Each fill
 *  becomes one TradeWithMatcher with the fill's price as the taker limit, so the matcher picks that order (or one at
 *  the same price in a lower slot). */
export function planTake(orders: RestingOrder[], req: TakeRequest, market: MarketContext): TakePlan {
  if (req.qty <= 0n) throw new RangeError("quantity must be positive");
  const buy = req.side === "buy", skip = new Set((req.excludeBooks ?? []).map((b) => b.toBase58()));
  const within = (p: bigint) => req.limitPrice === undefined || (buy ? p <= req.limitPrice : p >= req.limitPrice);
  const candidates: { o: RestingOrder; price: bigint }[] = [];
  for (const o of orders) {
    if (o.side !== (buy ? "ask" : "bid") || skip.has(o.book.toBase58()) || req.excludeOwner?.equals(o.owner)) continue;
    if ((o.flags & LM.FLAG.REDUCE_ONLY) && !req.reduce) continue;
    const price = fillPrice(o, market);
    if (price !== null && within(price)) candidates.push({ o, price });
  }
  candidates.sort((a, b) => (a.price !== b.price ? ((a.price < b.price) === buy ? -1 : 1) : tieBreak(a.o, b.o)));
  const fills: PlannedFill[] = [];
  let left = req.qty;
  for (const { o, price } of candidates) {
    if (left === 0n) break;
    if ((o.flags & LM.FLAG.FOK) && left < o.qty) continue; // fill-or-kill: only in full
    const qty = o.qty < left ? o.qty : left;
    fills.push({ order: o, qty, price, mode: o.flags & LM.FLAG.REDUCE_ONLY ? 1 : 4 });
    left -= qty;
  }
  const filledQty = req.qty - left, value = fills.reduce((s, f) => s + f.qty * f.price, 0n);
  const groups: PlannedFill[][] = [];
  for (let i = 0; i < fills.length; i += MAX_FILLS_PER_TRANSACTION) groups.push(fills.slice(i, i + MAX_FILLS_PER_TRANSACTION));
  return {
    request: req, markPrice: market.markPrice, fills, groups, filledQty, unfilledQty: left,
    averagePrice: filledQty > 0n ? value / filledQty : null, worstPrice: fills.at(-1)?.price ?? null,
    notional: fills.reduce((s, f) => s + notional(f.qty, f.price), 0n),
  };
}

/** Plan to close `position` completely: sell a long, buy back a short. NETTED fills only reduce the taker as long as
 *  the quantity does not exceed the position; the plan uses the core's exact close quantity. */
export function planClose(orders: RestingOrder[], position: Pick<PositionView, "side" | "closeQty">, market: MarketContext, opts: Pick<TakeRequest, "limitPrice" | "excludeOwner" | "excludeBooks"> = {}): TakePlan {
  return planTake(orders, { ...opts, side: position.side === "long" ? "sell" : "buy", qty: position.closeQty, reduce: true }, market);
}
