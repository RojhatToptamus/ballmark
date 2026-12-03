// Opening auction: only volume that could trade between different owners counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { clearAuction, type AuctionOrder } from "../../src/guardian/auction.ts";
import type { Market, Portfolio } from "../../src/percolator/index.ts";

const mk = { imBps: 10_000n, tradeFeeBps: 20n } as Market;
const Q = (n: number) => BigInt(Math.round(n * 1e6));
const rich = { capital: Q(1_000_000), totalLockedMm: 0n, totalIm: 0n } as Portfolio;
let slot = 0;
const order = (owner: string, side: "bid" | "ask", px: number, qty: number, ocoLink: number | null = null): AuctionOrder =>
  ({ isBuy: side === "bid", limitPrice: Q(px), qty: Q(qty), portfolio: `pf-${owner}`, owner, book: `bk-${owner}`, index: slot++ % 8, ocoLink });
const pfls = (...owners: string[]) => new Map(owners.map((o) => [`pf-${o}`, rich]));

test("a wallet's own crossing bid and ask set no opening price", () => {
  const c = clearAuction(mk, [order("a", "bid", 5.1, 100), order("a", "ask", 4.9, 100)], pfls("a"));
  assert.equal(c.qty, 0n);
});

test("crossing between two owners clears; an owner's own crossing volume nets out", () => {
  assert.equal(clearAuction(mk, [order("a", "bid", 5.1, 100), order("b", "ask", 4.9, 100)], pfls("a", "b")).qty, Q(100));
  // a bids 100 and asks 60 at crossing prices: net bid 40
  assert.equal(clearAuction(mk, [order("a", "bid", 5.1, 100), order("a", "ask", 4.9, 60), order("b", "ask", 4.9, 100)], pfls("a", "b")).qty, Q(40));
});

test("of two orders linked one-cancels-other only the larger counts", () => {
  slot = 0;
  const bid1 = order("a", "bid", 5.1, 100, 1), bid2 = order("a", "bid", 5.0, 80, 0);
  assert.equal(clearAuction(mk, [bid1, bid2, order("b", "ask", 4.9, 300)], pfls("a", "b")).qty, Q(100));
});

test("an owner's free collateral pays for its net side once", () => {
  const poor = { capital: Q(501), totalLockedMm: 0n, totalIm: 0n } as Portfolio; // 100 units at 5.00 need 500 + 1 fee
  const c = clearAuction(mk, [order("a", "bid", 5, 300), order("b", "ask", 5, 300)], new Map([["pf-a", poor], ["pf-b", rich]]));
  assert.equal(c.qty, Q(100));
});
