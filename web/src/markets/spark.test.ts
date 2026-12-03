import type { MarkPoint } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { sparkSeries } from "./spark";

const NOW = 1_800_000_000;
const p = (t: number, price: number, kind: MarkPoint["kind"] = "follow"): MarkPoint => ({ slot: t, blockTime: t, price: String(price), kind, signature: "x" });

describe("sparkline series", () => {
  it("covers the last 24 hours from the mark in effect at the start", () => {
    const s = sparkSeries([p(NOW - 90_000, 5_000_000), p(NOW - 3_600, 5_100_000)], null, NOW);
    expect(s.ok && s.points).toEqual([{ t: NOW - 86_400, v: 5 }, { t: NOW - 3_600, v: 5.1 }, { t: NOW, v: 5.1 }]);
    expect(s.ok && s.direction).toBe("up");
    expect(s.ok && s.label).toBe("Last 24 hours");
  });

  it("starts at the opening when the market is younger than 24 hours", () => {
    const s = sparkSeries([p(NOW - 600, 7_500_000, "opening"), p(NOW - 60, 7_400_000)], { blockTime: NOW - 600 }, NOW);
    expect(s.ok && s.from).toBe(NOW - 600);
    expect(s.ok && s.direction).toBe("down");
    expect(s.ok && s.label).toMatch(/^Since the opening at /);
  });

  it("draws no line when the history does not reach back to the window's start", () => {
    expect(sparkSeries([p(NOW - 7_200, 5_000_000), p(NOW - 60, 5_000_000)], null, NOW)).toEqual({ ok: false, reason: "Indexed history covers 2 h, less than 24 hours." });
    expect(sparkSeries([], null, NOW)).toEqual({ ok: false, reason: "No indexed oracle update yet." });
  });

  it("keeps a flat mark as a flat line", () => {
    const s = sparkSeries([p(NOW - 90_000, 5_000_000)], null, NOW);
    expect(s.ok && s.direction).toBe("flat");
    expect(s.ok && s.points.length).toBe(2);
  });
});
