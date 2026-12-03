import type { OwnOrder } from "@ballmark/sdk";
import { describe, expect, it } from "vitest";
import { reserveSlot, sameOrder } from "./orderSlots";

const order = (index: number, over: Partial<OwnOrder> = {}): OwnOrder => ({ index, marketId: 1n, type: 0, side: "bid", price: 5_000_000n, qty: 1_000_000n, ...over }) as OwnOrder;

describe("reserveSlot", () => {
  it("skips slots that hold an order or a placement in flight", () => {
    const book = "book-a";
    const first = reserveSlot(book, [order(0)])!;
    const second = reserveSlot(book, [order(0)])!;
    expect([first.index, second.index]).toEqual([1, 2]);
    first.release();
    expect(reserveSlot(book, [order(0)])!.index).toBe(1);
  });
  it("refuses when all 8 slots are taken", () => {
    expect(reserveSlot("book-b", Array.from({ length: 8 }, (_, i) => order(i)))).toBeNull();
  });
});

describe("sameOrder", () => {
  it("matches only the same side, price and quantity in the same slot", () => {
    expect(sameOrder(order(3), order(3))).toBe(true);
    expect(sameOrder(order(3), order(3, { qty: 2_000_000n }))).toBe(false);
    expect(sameOrder(order(3), order(3, { side: "ask" }))).toBe(false);
  });
});
