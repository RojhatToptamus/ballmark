// Take planning: which resting orders a taker fills, in which order, at which prices. Pure functions that follow
// the LimitMatcher's fill rules (LimitMatcher.lean tryFillOrderSlot). Simulation (preview.ts) then checks the plan
// against the chain, because orders reserve no collateral and the book can change at any time.
import type { PublicKey } from "@solana/web3.js";
import { LM } from "../percolator/index.ts";
import type { RestingOrder } from "./book.ts";
import type { PositionView } from "./reads.ts";
import { closeCap, exactCloseQty, nettedClose, notional, type CloseState } from "./math.ts";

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
  /** Tolerance for fills priced at the mark, in basis points (default 10 = 0.1%, at most 300, the band). A PRICE_IMPROVE
   *  order fills at the mark, and an oracle update between preview and execution moves the mark: the fill's limit is
   *  then the mark moved by this tolerance against the taker. Fills at an order's own price keep that price as limit. */
  slippageBps?: number;
}
export const DEFAULT_SLIPPAGE_BPS = 10;
export interface MarketContext { markPrice: bigint; band: { low: bigint; high: bigint }; slot?: bigint }

export interface PlannedFill {
  order: RestingOrder;
  qty: bigint;
  /** Expected price: the order's limit, or the mark for a PRICE_IMPROVE order when the mark is better for the maker. */
  price: bigint;
  /** 4 NETTED, or 1 CLOSE for a REDUCE_ONLY order. */
  mode: 1 | 4;
  /** The taker's limit sent with this fill: `price`, or for a fill at the mark the mark moved by the tolerance against
   *  the taker. The matcher fills the first eligible order of the maker's book in slot order, so a wider limit could
   *  fill another order of the same maker; it stays within this limit. */
  limit: bigint;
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
  /** The worst price any fill may execute at: the highest fill limit for a buy, the lowest for a sell. */
  worstAcceptablePrice: bigint | null;
  slippageBps: number;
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
/** What an exact close needs (see planClose): the taker's leg, both sides of the market, and each maker portfolio's
 *  raw basis on the other side (base58 → raw; 0 or absent: none). */
export interface ExactClose { side: "long" | "short"; rawBasis: bigint; sides: SideState; makers?: Map<string, bigint> }

/** With `close` (for a closing request), each fill is replayed as the core executes it (sdk/math nettedClose) and gets
 *  at most exactCloseQty, so the position ends at exactly zero and never crosses it; a fill-or-kill order that would
 *  be filled only in part is left out, and the next order is used instead. */
export function planTake(orders: RestingOrder[], req: TakeRequest, market: MarketContext, close?: ExactClose): TakePlan {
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
  const bps = BigInt(slippageOf(req));
  /** A fill at the mark follows the mark: its limit is the mark moved by the tolerance against the taker. */
  const limitOf = (o: RestingOrder, price: bigint) => !(o.flags & LM.FLAG.PRICE_IMPROVE) || price !== market.markPrice ? price
    : buy ? (market.markPrice * (BPS + bps)) / BPS : (market.markPrice * (BPS - bps) + BPS - 1n) / BPS;
  const fills: PlannedFill[] = [];
  let left = req.qty;
  let s: CloseState | null = null;
  const legs = new Map(close?.makers ?? []); // the makers' legs as the fills change them
  if (close) {
    const long = close.side === "long", m = close.sides;
    s = { leg: close.rawBasis, side: long ? { oi: m.oiLong, raw: m.rawBasisLong } : { oi: m.oiShort, raw: m.rawBasisShort }, maker: 0n,
      other: long ? { oi: m.oiShort, raw: m.rawBasisShort } : { oi: m.oiLong, raw: m.rawBasisLong } };
  }
  for (const { o, price } of candidates) {
    if (left === 0n) break;
    let most = left;
    if (s) {
      if (closeCap(s.leg, s.side.oi, s.side.raw) === 0n) break;
      s = { ...s, maker: legs.get(o.portfolio.toBase58()) ?? 0n };
      const exact = exactCloseQty(s);
      if (exact < most) most = exact;
    }
    if ((o.flags & LM.FLAG.FOK) && most < o.qty) continue; // fill-or-kill: only in full
    const qty = o.qty < most ? o.qty : most;
    if (qty === 0n) continue;
    fills.push({ order: o, qty, price, mode: o.flags & LM.FLAG.REDUCE_ONLY ? 1 : 4, limit: limitOf(o, price) });
    left -= qty;
    if (s) { s = nettedClose(s, qty).state; legs.set(o.portfolio.toBase58(), s.maker); }
  }
  // closing: what the request still asks for and the position still has
  const open = s ? closeCap(s.leg, s.side.oi, s.side.raw) : left;
  return summarize(req, market.markPrice, fills, left < open ? left : open);
}

const BPS = 10_000n;
function slippageOf(req: TakeRequest): number {
  const bps = req.slippageBps ?? DEFAULT_SLIPPAGE_BPS;
  if (!Number.isInteger(bps) || bps < 0 || bps > 300) throw new RangeError("slippageBps must be a whole number from 0 to 300");
  return bps;
}

function summarize(req: TakeRequest, markPrice: bigint, fills: PlannedFill[], unfilledQty: bigint): TakePlan {
  const filledQty = fills.reduce((s, f) => s + f.qty, 0n), value = fills.reduce((s, f) => s + f.qty * f.price, 0n);
  const limits = fills.map((f) => f.limit), buy = req.side === "buy";
  const worstAcceptablePrice = limits.length ? limits.reduce((a, b) => ((buy ? b > a : b < a) ? b : a)) : null;
  const groups: PlannedFill[][] = [];
  for (let i = 0; i < fills.length; i += MAX_FILLS_PER_TRANSACTION) groups.push(fills.slice(i, i + MAX_FILLS_PER_TRANSACTION));
  return {
    request: req, markPrice, fills, groups, filledQty, unfilledQty,
    averagePrice: filledQty > 0n ? value / filledQty : null, worstPrice: fills.at(-1)?.price ?? null, worstAcceptablePrice, slippageBps: slippageOf(req),
    notional: fills.reduce((s, f) => s + notional(f.qty, f.price), 0n),
  };
}

/** Open interest and raw basis of both sides (a MarketView has them). After ADL they differ, and a close must follow
 *  the core's rounding. */
export interface SideState { oiLong: bigint; oiShort: bigint; rawBasisLong: bigint; rawBasisShort: bigint }

/** Plan to close `position` completely: sell a long, buy back a short. With the position's `rawBasis`, the market's
 *  side state (a MarketView has it) and `makers`, each maker's raw basis on the other side, the plan ends at exactly
 *  zero (planTake with `close`): after ADL a netted fill of the close cap against a maker who can close only part of
 *  it would end one raw unit beyond zero. Without `makers` every maker counts as having no position there. */
export function planClose(orders: RestingOrder[], position: Pick<PositionView, "side" | "closeQty"> & { rawBasis?: bigint }, market: MarketContext & Partial<SideState>,
  opts: Pick<TakeRequest, "limitPrice" | "excludeOwner" | "excludeBooks" | "slippageBps"> & { makers?: Map<string, bigint> } = {}): TakePlan {
  const { makers, ...rest } = opts;
  const { oiLong, oiShort, rawBasisLong, rawBasisShort } = market;
  const close = position.rawBasis !== undefined && oiLong !== undefined && oiShort !== undefined && rawBasisLong !== undefined && rawBasisShort !== undefined
    ? { side: position.side, rawBasis: position.rawBasis, sides: { oiLong, oiShort, rawBasisLong, rawBasisShort }, makers } : undefined;
  return planTake(orders, { ...rest, side: position.side === "long" ? "sell" : "buy", qty: position.closeQty, reduce: true }, market, close);
}
