import type { MarketSummary } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { change24h, matches, oiValue, sortMarkets, volume24h } from "./summary";

const NOW = 1_800_000_000;
const base: MarketSummary = {
  slug: "quillfeather", id: "1", address: "252FNYQ2zxnKv5UwiDtG3tJBHoCrzz9q8qd17EFYqG4N", player: { name: "Tomas Quillfeather", club: "Saltmarsh Albion FC", position: "Forward", fictional: true },
  phase: "OPEN", markPrice: "5000000", oiLong: "15000000", maxOi: "5000000000", mark24hAgo: null, opening: null, volume24hUsdc: null, trades24h: null, mark24h: null, indexedSince: null, asOfSlot: 1,
};
const m = (over: Partial<MarketSummary>): MarketSummary => ({ ...base, ...over });

describe("markets index values", () => {
  it("takes the 24h change against the mark 24 hours ago", () => {
    expect(change24h(m({ mark24hAgo: "4000000" }), NOW)).toEqual({ ok: true, value: 250_000n, note: null });
  });

  it("takes it against the opening when the market opened less than 24 hours ago", () => {
    const c = change24h(m({ opening: { price: "4000000", blockTime: NOW - 3_600 } }), NOW);
    expect(c.ok && c.value).toBe(250_000n);
    expect(c.ok && c.note).toMatch(/^Since the opening at .+, less than 24 hours ago\.$/);
  });

  it("shows no change when the history does not cover the period, and says how much it covers, rounded down", () => {
    expect(change24h(m({ indexedSince: NOW - 3 * 3_600 - 12 * 60 - 59 }), NOW)).toEqual({ ok: false, reason: "Indexed history covers 3 h 12 min, less than 24 hours." });
    expect(change24h(m({ opening: { price: "4000000", blockTime: NOW - 90_000 } }), NOW).ok).toBe(false);
    expect(change24h(m({ phase: "PRE_OPENING", mark24hAgo: "4000000" }), NOW)).toEqual({ ok: false, reason: "The market is waiting for its opening auction." });
  });

  it("shows volume only when the indexer covered it", () => {
    expect(volume24h(m({ volume24hUsdc: "75000000", trades24h: 1 }), NOW)).toEqual({ ok: true, value: 75_000_000n, note: "1 trade with users in the last 24 hours." });
    expect(volume24h(m({ volume24hUsdc: "75000000", trades24h: 5, simulated24h: { volumeUsdc: "25000000", trades: 3 } }), NOW)).toEqual({ ok: true, value: 50_000_000n,
      note: "2 trades with users in the last 24 hours. Not counted: 3 fills of simulated activity between the operator's test accounts." });
    expect(volume24h(m({}), NOW).ok).toBe(false);
  });

  it("values open interest at the mark", () => {
    expect(oiValue(base)).toBe(75_000_000n);
  });

  it("sorts and puts rows without a covered value last", () => {
    const a = m({ id: "1", markPrice: "5000000", volume24hUsdc: "10" }), b = m({ id: "2", markPrice: "7000000" }), c = m({ id: "3", markPrice: "6000000", volume24hUsdc: "20" });
    expect(sortMarkets([a, b, c], "mark", "desc", NOW).map((x) => x.id)).toEqual(["2", "3", "1"]);
    expect(sortMarkets([a, b, c], "volume", "desc", NOW).map((x) => x.id)).toEqual(["3", "1", "2"]);
    expect(sortMarkets([a, b, c], "volume", "asc", NOW).map((x) => x.id)).toEqual(["1", "3", "2"]);
  });

  it("searches player, club and position without case or accents", () => {
    expect(matches(m({ player: { ...base.player, name: "Émile Ørsted" } }), "emile")).toBe(true);
    expect(matches(base, "saltmarsh")).toBe(true);
    expect(matches(base, "forward")).toBe(true);
    expect(matches(base, "keeper")).toBe(false);
    expect(matches(base, "  ")).toBe(true);
  });
});
