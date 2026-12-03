// Uniform-price crossing of resting limit orders (opening auction). Only volume that could trade between different
// owners counts: the core rejects a trade of a wallet with itself, so each owner's own crossing bids and asks net
// out; of two orders linked one-cancels-other only the larger counts; and an owner's free collateral pays for its
// net side once, at the candidate price.
import { Market, Portfolio } from "../percolator/index.ts";
import { E6 } from "../config.ts";

export interface AuctionOrder {
  isBuy: boolean; limitPrice: bigint; qty: bigint;
  /** The portfolio the order fills against, and its owner. */
  portfolio: string; owner: string;
  /** The order's book and slot, and the slot of its one-cancels-other partner in the same book (null: none). */
  book: string; index: number; ocoLink: number | null;
}
export interface Clearing { price: bigint; qty: bigint; bids: number; asks: number }

/** Orders that could fill at `price`, with each one-cancels-other pair reduced to its larger order. */
function eligible(orders: AuctionOrder[], price: bigint): AuctionOrder[] {
  const live = orders.filter((o) => (o.isBuy ? o.limitPrice >= price : o.limitPrice <= price));
  const at = new Map(live.map((o) => [`${o.book}:${o.index}`, o]));
  return live.filter((o) => {
    const partner = o.ocoLink === null ? undefined : at.get(`${o.book}:${o.ocoLink}`);
    if (!partner || partner.ocoLink !== o.index) return true;
    return o.qty > partner.qty || (o.qty === partner.qty && o.index < partner.index);
  });
}

/** Buy and sell volume at `price` after netting each owner and capping it by the owner's free collateral. */
export function volumeAt(mk: Market, orders: AuctionOrder[], portfolios: Map<string, Portfolio>, price: bigint): { buy: bigint; sell: bigint } {
  const perUnit = (price * (mk.imBps + mk.tradeFeeBps)) / 10_000n;
  const net = new Map<string, bigint>(), owned = new Map<string, Set<string>>();
  for (const o of eligible(orders, price)) {
    net.set(o.owner, (net.get(o.owner) ?? 0n) + (o.isBuy ? o.qty : -o.qty));
    owned.set(o.owner, (owned.get(o.owner) ?? new Set()).add(o.portfolio));
  }
  let buy = 0n, sell = 0n;
  for (const [owner, n] of net) {
    let free = 0n;
    for (const k of owned.get(owner)!) { const p = portfolios.get(k); if (p) { const f = p.capital + p.totalLockedMm - p.totalIm; if (f > 0n) free += f; } }
    const cap = perUnit > 0n ? (free * E6) / perUnit : 0n, abs = n < 0n ? -n : n, q = abs < cap ? abs : cap;
    if (n > 0n) buy += q; else sell += q;
  }
  return { buy, sell };
}

export function clearAuction(mk: Market, orders: AuctionOrder[], portfolios: Map<string, Portfolio>): Clearing {
  let best = 0n, lo = 0n, hi = 0n;
  for (const p of [...new Set(orders.map((o) => o.limitPrice))].sort((a, b) => (a < b ? -1 : 1))) {
    const { buy, sell } = volumeAt(mk, orders, portfolios, p), v = buy < sell ? buy : sell;
    if (v > best) { best = v; lo = p; hi = p; } else if (v === best && v > 0n) hi = p;
  }
  return { price: best > 0n ? (lo + hi) / 2n : 0n, qty: best, bids: orders.filter((o) => o.isBuy).length, asks: orders.filter((o) => !o.isBuy).length };
}
