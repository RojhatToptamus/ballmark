// The aggregated order book of one market. There is no global book on-chain: each wallet owns a personal
// LimitMatcher book with 8 order slots, and its orders fill only through a portfolio of the same owner that is
// bound to that book (core TradeWithMatcher plus LimitMatcher patch LM).
import { Connection, PublicKey } from "@solana/web3.js";
import * as L from "../percolator/index.ts";
import { LM } from "../percolator/index.ts";
import type { BookOrder } from "./api-types.ts";
import type { ChainConfig } from "./config.ts";
import { bookFilters, portfolioFilters } from "./accounts.ts";

export interface RestingOrder {
  /** The maker's book and the portfolio its fills settle against. */
  book: PublicKey;
  owner: PublicKey;
  portfolio: PublicKey;
  /** Slot of the order inside its book, 0..7. */
  index: number;
  side: "bid" | "ask";
  /** Limit price as stored. A PRICE_IMPROVE order fills at the mark when the mark is better for the maker. */
  price: bigint;
  /** Remaining quantity. */
  qty: bigint;
  flags: number;
  /** 0 = no expiry. */
  expirySlot: bigint;
  /** Slot of the one-cancels-other partner in the same book; absent when there is none (or not known, as in the API's
   *  wire format). Filling one of the two cancels the other. */
  ocoLink?: number;
}

/** Highest price first; ties in book and slot order, so the result is stable. */
export function compareOrders(a: RestingOrder, b: RestingOrder): number {
  if (a.price !== b.price) return a.price > b.price ? -1 : 1;
  const ka = a.book.toBase58(), kb = b.book.toBase58();
  return ka !== kb ? (ka < kb ? -1 : 1) : a.index - b.index;
}

/** All live LIMIT orders of the market: paused books, orders of other markets, expired orders and books without a
 *  bound portfolio of their owner are left out. Two getProgramAccounts calls. */
export async function fetchRestingOrders(conn: Connection, cfg: ChainConfig): Promise<{ slot: number; orders: RestingOrder[] }> {
  const slice = { offset: L.PflOff.owner, length: L.PflOff.matcherCtx + 32 - L.PflOff.owner };
  const [books, portfolios] = await Promise.all([
    conn.getProgramAccounts(cfg.limitMatcher, { commitment: "confirmed", withContext: true, filters: bookFilters(cfg) }),
    conn.getProgramAccounts(cfg.percolator, { commitment: "confirmed", withContext: true, filters: portfolioFilters(cfg), dataSlice: slice }),
  ]);
  const slot = Math.min(books.context.slot, portfolios.context.slot);
  // `${book}:${owner}` → the lowest-address portfolio of that owner bound to that book
  const fillVia = new Map<string, PublicKey>();
  for (const { pubkey, account: { data } } of portfolios.value) {
    const owner = new PublicKey(data.subarray(0, 32));
    const ctx = new PublicKey(data.subarray(L.PflOff.matcherCtx - slice.offset));
    const key = `${ctx.toBase58()}:${owner.toBase58()}`, prev = fillVia.get(key);
    if (!prev || pubkey.toBase58() < prev.toBase58()) fillVia.set(key, pubkey);
  }
  const orders: RestingOrder[] = [];
  for (const { pubkey, account } of books.value) {
    const b = LM.parseBook(account.data);
    const portfolio = fillVia.get(`${pubkey.toBase58()}:${b.owner.toBase58()}`);
    if (b.paused || !portfolio) continue;
    for (const o of b.orders) {
      const live = o.expirySlot === 0n || BigInt(slot) <= o.expirySlot;
      if (o.marketId !== cfg.marketId || o.type !== LM.ORD.LIMIT || o.remainingQty === 0n || !live) continue;
      orders.push({ book: pubkey, owner: b.owner, portfolio, index: o.slot, side: o.isBuy ? "bid" : "ask",
        price: o.limitPrice, qty: o.remainingQty, flags: o.flags, expirySlot: o.expirySlot, ...(o.ocoLink !== LM.OCO_NONE ? { ocoLink: o.ocoLink } : {}) });
    }
  }
  return { slot, orders: orders.sort(compareOrders) };
}

export const orderToWire = (o: RestingOrder): BookOrder => ({
  book: o.book.toBase58(), owner: o.owner.toBase58(), portfolio: o.portfolio.toBase58(), index: o.index, side: o.side,
  price: o.price.toString(), qty: o.qty.toString(), flags: o.flags, expirySlot: Number(o.expirySlot),
});

export const orderFromWire = (o: BookOrder): RestingOrder => ({
  book: new PublicKey(o.book), owner: new PublicKey(o.owner), portfolio: new PublicKey(o.portfolio), index: o.index, side: o.side,
  price: BigInt(o.price), qty: BigInt(o.qty), flags: o.flags, expirySlot: BigInt(o.expirySlot),
});
