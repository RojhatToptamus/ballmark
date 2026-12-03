import type { BookOrder } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { aggregate } from "./book";

const ALICE = "7qZNHPvRk8fULPQMFYyARHQ2e99ANrnUkJphbPpCMVsX";
const BOB = "Ab4UMHF7KPQzMUBohN7LzNYAADgcGCVFdvtgJFjeeizN";
let n = 0;
const order = (side: "bid" | "ask", price: string, qty: string, owner = BOB): BookOrder =>
  ({ book: owner, owner, portfolio: owner, index: n++ % 8, side, price, qty, flags: 0, expirySlot: 0 });
const band = { low: "4850000", high: "5150000" };

describe("aggregate", () => {
  const orders = [
    order("ask", "5010000", "10000000"),
    order("ask", "5014000", "5000000", ALICE),
    order("ask", "5200000", "1000000"),
    order("bid", "4990000", "20000000"),
    order("bid", "4981000", "2000000"),
  ];

  it("groups asks up and bids down to the step, best level first", () => {
    const b = aggregate(orders, 10_000n, band, ALICE);
    expect(b.asks.map((l) => [l.price, l.qty])).toEqual([[5_010_000n, 10_000_000n], [5_020_000n, 5_000_000n], [5_200_000n, 1_000_000n]]);
    expect(b.bids.map((l) => [l.price, l.qty])).toEqual([[4_990_000n, 20_000_000n], [4_980_000n, 2_000_000n]]);
  });
  it("accumulates quantity from the middle outwards", () => {
    const b = aggregate(orders, 10_000n, band, ALICE);
    expect(b.asks.map((l) => l.cumulative)).toEqual([10_000_000n, 15_000_000n, 16_000_000n]);
  });
  it("keeps the exact notional of grouped orders", () => {
    const b = aggregate(orders, 1_000_000n, band, null);
    expect(b.bids[0]).toMatchObject({ price: 4_000_000n, qty: 22_000_000n, notional: 99_800_000n + 9_962_000n, orders: 2 });
  });
  it("marks own orders and levels outside the trade band", () => {
    const b = aggregate(orders, 10_000n, band, ALICE);
    expect(b.asks.map((l) => l.own)).toEqual([false, true, false]);
    expect(b.asks.map((l) => l.inBand)).toEqual([true, true, false]);
  });
  it("reports the best prices before grouping", () => {
    const b = aggregate(orders, 1_000_000n, band, null);
    expect([b.bestBid, b.bestAsk]).toEqual([4_990_000n, 5_010_000n]);
  });
  it("handles an empty book", () => {
    expect(aggregate([], 10_000n, band, null)).toEqual({ asks: [], bids: [], bestAsk: null, bestBid: null });
  });
});
