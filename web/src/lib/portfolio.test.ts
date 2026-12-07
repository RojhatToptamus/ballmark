import type { Activity } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { mergeActivity, sumKnown } from "./portfolio";

const deposit = (id: string, slot: number): Activity => ({ id, signature: null, slot, blockTime: null, type: "deposit", amount: "1", capitalAfter: "1" });

describe("sumKnown", () => {
  it("adds known values", () => {
    expect(sumKnown([1_000_000n, 2_500_000n, -500_000n])).toBe(3_000_000n);
    expect(sumKnown([])).toBe(0n);
  });
  it("is null while one value is not known", () => {
    expect(sumKnown([1n, undefined])).toBeNull();
    expect(sumKnown([null, 1n])).toBeNull();
  });
});

describe("mergeActivity", () => {
  it("lists the entries of every market newest first, each with its market", () => {
    const merged = mergeActivity([
      { market: "a", items: [deposit("a3", 30), deposit("a1", 10)] },
      { market: "b", items: [deposit("b4", 40), deposit("b2", 20)] },
    ]);
    expect(merged.map((m) => `${m.market}:${m.activity.id}`)).toEqual(["b:b4", "a:a3", "b:b2", "a:a1"]);
  });
  it("keeps each list's order within a slot, markets in their given order", () => {
    const merged = mergeActivity([
      { market: "a", items: [deposit("a2", 5), deposit("a1", 5)] },
      { market: "b", items: [deposit("b1", 5)] },
    ]);
    expect(merged.map((m) => m.activity.id)).toEqual(["a2", "a1", "b1"]);
  });
  it("keeps an entry that two lists hold once", () => {
    const merged = mergeActivity([
      { market: "a", items: [deposit("same", 7)] },
      { market: "b", items: [deposit("same", 7), deposit("b1", 3)] },
    ]);
    expect(merged.map((m) => `${m.market}:${m.activity.id}`)).toEqual(["a:same", "b:b1"]);
  });
});
