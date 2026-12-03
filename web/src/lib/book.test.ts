import type { BookOrder } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { ORDER_FLAG } from "@ballmark/sdk";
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
    const b = aggregate(orders, 10_000n, band, ALICE, null);
    expect(b.asks.map((l) => [l.price, l.qty])).toEqual([[5_010_000n, 10_000_000n], [5_020_000n, 5_000_000n], [5_200_000n, 1_000_000n]]);
    expect(b.bids.map((l) => [l.price, l.qty])).toEqual([[4_990_000n, 20_000_000n], [4_980_000n, 2_000_000n]]);
  });
  it("accumulates quantity from the middle outwards", () => {
    const b = aggregate(orders, 10_000n, band, ALICE, null);
    expect(b.asks.map((l) => l.cumulative)).toEqual([10_000_000n, 15_000_000n, 16_000_000n]);
  });
  it("keeps the exact notional of grouped orders", () => {
    const b = aggregate(orders, 1_000_000n, band, null, null);
    expect(b.bids[0]).toMatchObject({ price: 4_000_000n, qty: 22_000_000n, notional: 99_800_000n + 9_962_000n, orders: 2 });
  });
  it("marks own orders and levels outside the trade band", () => {
    const b = aggregate(orders, 10_000n, band, ALICE, null);
    expect(b.asks.map((l) => l.own)).toEqual([false, true, false]);
    expect(b.asks.map((l) => l.inBand)).toEqual([true, true, false]);
  });
  it("reports the best prices before grouping", () => {
    const b = aggregate(orders, 1_000_000n, band, null, null);
    expect([b.bestBid, b.bestAsk]).toEqual([4_990_000n, 5_010_000n]);
  });
  it("handles an empty book", () => {
    expect(aggregate([], 10_000n, band, null, null)).toEqual({ asks: [], bids: [], bestAsk: null, bestBid: null });
  });
  it("shows an order that fills at the mark at the mark once the market is open", () => {
    const improve = (side: "bid" | "ask", price: string): BookOrder => ({ ...order(side, price, "20000000"), flags: ORDER_FLAG.PRICE_IMPROVE });
    // An auction ask far below the mark fills at the mark; an auction bid below the mark fills at its limit.
    const live = [improve("ask", "4950000"), improve("bid", "4800000"), order("bid", "4990000", "1000000")];
    const open = aggregate(live, 1_000n, band, null, 5_000_000n);
    expect(open.asks.map((l) => [l.price, l.inBand])).toEqual([[5_000_000n, true]]);
    expect([open.bestBid, open.bestAsk]).toEqual([4_990_000n, 5_000_000n]);
    expect(open.bids.map((l) => l.price)).toEqual([4_990_000n, 4_800_000n]);
    // Before the opening the auction shows the limits.
    expect(aggregate(live, 1_000n, band, null, null).bestAsk).toBe(4_950_000n);
  });
  it("puts levels outside the band after the tradable ones and leaves them out of the best prices", () => {
    // After a large move: a plain ask far below the band cannot be taken.
    const live = [order("ask", "4000000", "20000000"), order("ask", "5010000", "1000000"), order("bid", "4990000", "1000000")];
    const b = aggregate(live, 100n, band, null, 5_000_000n);
    expect(b.asks.map((l) => [l.price, l.inBand])).toEqual([[5_010_000n, true], [4_000_000n, false]]);
    expect([b.bestBid, b.bestAsk]).toEqual([4_990_000n, 5_010_000n]);
  });
});
