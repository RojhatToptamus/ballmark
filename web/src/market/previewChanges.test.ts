import type { TradePreview } from "@ballmark/sdk";
import { describe, expect, it } from "vitest";
import { listText, previewChanges } from "./previewChanges";

const preview = (over: Partial<TradePreview> = {}, after: { side: "long" | "short"; qty: bigint } | null = { side: "long", qty: 20n }, withdrawable = 500n): TradePreview =>
  ({
    plan: { groups: [[]] }, failure: null, dropped: [], fills: [], filledQty: 20n, averagePrice: 5_000_000n, notional: 100n,
    fees: { trade: 1n, impact: 0n, spread: 0n }, before: null, after: { position: after, withdrawable }, units: [], exact: true, ...over,
  }) as unknown as TradePreview;

describe("previewChanges", () => {
  it("finds nothing when the fresh preview is the same", () => {
    expect(previewChanges(preview(), preview())).toEqual([]);
  });
  it("names every difference the user would sign", () => {
    const fresh = preview({ averagePrice: 5_010_000n, fees: { trade: 1n, impact: 2n, spread: 0n }, plan: { groups: [[], []] } as never }, { side: "short", qty: 30n }, 400n);
    expect(previewChanges(preview(), fresh)).toEqual([
      "the average price", "the fees", "the position after the trade", "the withdrawable amount after the trade", "the number of transactions",
    ]);
  });
  it("a fresh failure stops the trade", () => {
    expect(previewChanges(preview(), preview({ failure: new Error("x") as never }))).toEqual(["the trade can no longer execute"]);
  });
  it("joins the list in words", () => {
    expect(listText(["a", "b", "c"])).toBe("a, b and c");
  });
});
