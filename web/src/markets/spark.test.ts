import { describe, expect, it } from "vitest";
import { sparkSeries } from "./spark";

const NOW = 1_800_000_000;
const pt = (t: number, price: number) => ({ t, p: String(price) });

describe("sparkline series from mark24h", () => {
  it("covers the last 24 hours from the mark in effect at the start", () => {
    const s = sparkSeries({ mark24h: [pt(NOW - 90_000, 5_000_000), pt(NOW - 3_600, 5_100_000)], opening: { price: "1", blockTime: NOW - 900_000 }, indexedSince: NOW - 900_000 }, NOW);
    expect(s.ok && s.points).toEqual([{ t: NOW - 86_400, v: 5 }, { t: NOW - 3_600, v: 5.1 }, { t: NOW, v: 5.1 }]);
    expect(s.ok && s.direction).toBe("up");
    expect(s.ok && s.label).toBe("Last 24 hours");
  });

  it("starts at the opening when the market is younger than 24 hours", () => {
    const s = sparkSeries({ mark24h: [pt(NOW - 600, 7_500_000), pt(NOW - 60, 7_400_000)], opening: { price: "7500000", blockTime: NOW - 600 }, indexedSince: NOW - 700 }, NOW);
    expect(s.ok && s.from).toBe(NOW - 600);
    expect(s.ok && s.direction).toBe("down");
    expect(s.ok && s.label).toMatch(/^Since the opening at /);
  });

  it("draws no line without coverage, and says why", () => {
    expect(sparkSeries({ mark24h: null, opening: null, indexedSince: NOW - 7_200 }, NOW)).toEqual({ ok: false, reason: "Indexed history covers 2 h, less than 24 hours." });
    expect(sparkSeries({ mark24h: null, opening: null, indexedSince: null }, NOW)).toEqual({ ok: false, reason: "Indexed history does not cover the last 24 hours." });
    expect(sparkSeries({ mark24h: [], opening: null, indexedSince: NOW - 100_000 }, NOW)).toEqual({ ok: false, reason: "The market has not opened yet." });
  });

  it("keeps a flat mark as a flat line", () => {
    const s = sparkSeries({ mark24h: [pt(NOW - 90_000, 5_000_000)], opening: { price: "5000000", blockTime: NOW - 900_000 }, indexedSince: NOW - 900_000 }, NOW);
    expect(s.ok && s.direction).toBe("flat");
    expect(s.ok && s.points.length).toBe(2);
  });
});
