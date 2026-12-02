// Uniform-price crossing of resting limit orders (opening auction). Each order counts only up to what its
// portfolio could open at the candidate price.
import { Market, Portfolio } from "../percolator/index.ts";
import { E6 } from "../config.ts";

export interface AuctionOrder { isBuy: boolean; limitPrice: bigint; qty: bigint; portfolio: string }
export interface Clearing { price: bigint; qty: bigint; bids: number; asks: number }

export function clearAuction(mk: Market, orders: AuctionOrder[], portfolios: Map<string, Portfolio>): Clearing {
  const free = new Map<string, bigint>();
  for (const [k, p] of portfolios) { const f = p.capital + p.totalLockedMm - p.totalIm; free.set(k, f > 0n ? f : 0n); }
  const sideQty = (isBuy: boolean, price: bigint): bigint => {
    const left = new Map(free);
    const perUnit = (price * (mk.imBps + mk.tradeFeeBps)) / 10_000n;
    let sum = 0n;
    for (const o of orders.filter((o) => o.isBuy === isBuy && (isBuy ? o.limitPrice >= price : o.limitPrice <= price))) {
      const have = left.get(o.portfolio) ?? 0n, cap = (have * E6) / perUnit, q = o.qty < cap ? o.qty : cap;
      left.set(o.portfolio, have - (q * perUnit) / E6); sum += q;
    }
    return sum;
  };
  let best = 0n, lo = 0n, hi = 0n;
  for (const p of [...new Set(orders.map((o) => o.limitPrice))].sort((a, b) => (a < b ? -1 : 1))) {
    const b = sideQty(true, p), a = sideQty(false, p), v = b < a ? b : a;
    if (v > best) { best = v; lo = p; hi = p; } else if (v === best && v > 0n) hi = p;
  }
  return { price: best > 0n ? (lo + hi) / 2n : 0n, qty: best, bids: orders.filter((o) => o.isBuy).length, asks: orders.filter((o) => !o.isBuy).length };
}
