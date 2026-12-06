import type { MarketParams, MarketState } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import type { MarketView } from "@ballmark/sdk";
import { carrySteps, chainPhase, marketStatus, pricedInEur, withChain } from "./market";

const params: MarketParams = {
  imBps: 10_000, mmBps: 2_000, minMm: "1000000", tradeFeeBps: 20, liqFeeBps: 100, maxMoveBps: 300, impactFeeBps: 10_000,
  maxStalenessSlots: 9_000, exitWindowSlots: 750, premiumDecaySlots: 4_800,
};
const state = (over: Partial<MarketState>): MarketState => ({
  slot: 20_000, phase: "OPEN", markPrice: "5000000", band: { low: "4850000", high: "5150000" }, premiumE6: "0",
  lastOracleSlot: 19_900, oracleAgeSlots: 100, oiLong: "0", oiShort: "0", maxOi: "5000000000", adlLong: "1000000000",
  adlShort: "1000000000", deficitMode: false, activeClaimId: null, ...over,
});

describe("marketStatus", () => {
  it("an open market with a fresh oracle allows new positions", () => {
    const s = marketStatus(state({}), params);
    expect(s).toMatchObject({ label: "Open", tone: "positive", note: null, stale: false, openBlocked: null, ordersAllowed: true });
  });
  it("a stale oracle pauses new positions", () => {
    const s = marketStatus(state({ oracleAgeSlots: 9_001 }), params);
    expect(s).toMatchObject({ label: "Paused", tone: "caution", stale: true, openBlocked: "Paused: oracle stale" });
    expect(s.note).toContain("9,001 slots");
  });
  it("the staleness limit itself is not stale", () => {
    expect(marketStatus(state({ oracleAgeSlots: 9_000 }), params).stale).toBe(false);
  });
  it("pre-opening accepts orders but not trades", () => {
    expect(marketStatus(state({ phase: "PRE_OPENING" }), params)).toMatchObject({ openBlocked: "Opens after the auction", ordersAllowed: true });
  });
  it("every fixing phase turns new positions off", () => {
    for (const phase of ["FIXING_UNDER_REVIEW", "FIXING_APPROVED", "FIXING_CARRYING"] as const)
      expect(marketStatus(state({ phase }), params).openBlocked).toBe("New positions are off during a transfer fixing");
  });
  it("names the step size of a carry from the market parameters", () => {
    expect(marketStatus(state({ phase: "FIXING_CARRYING" }), params).note).toContain("at most 3% per update");
  });
  it("a closed market accepts nothing", () => {
    expect(marketStatus(state({ phase: "RESOLVED" }), params)).toMatchObject({ ordersAllowed: false, openBlocked: "The market is closed" });
  });
});

describe("carrySteps", () => {
  it("counts the updates of at most 3% each, up and down", () => {
    expect(carrySteps(5_000_000n, 5_000_000n, 300)).toBe(0);
    expect(carrySteps(5_000_000n, 5_150_000n, 300)).toBe(1);
    expect(carrySteps(5_000_000n, 5_150_001n, 300)).toBe(2);
    expect(carrySteps(5_000_000n, 7_500_000n, 300)).toBe(14);
    expect(carrySteps(7_500_000n, 5_000_000n, 300)).toBe(14);
  });
  it("gives up when the mark cannot move", () => {
    expect(carrySteps(1n, 5_000_000n, 300)).toBeNull();
  });
});

describe("withChain", () => {
  const view = (over: Partial<MarketView>): MarketView => ({
    address: null as never, marketId: 1n, status: 0, deficitMode: false, markPrice: 5_100_000n,
    band: { low: 4_947_000n, high: 5_253_000n }, premiumE6: 0n, lastOracleSlot: 20_000n, oracleAgeSlots: 9_500n, stale: true,
    oiLong: 7n, oiShort: 7n, maxOi: 9n, rawBasisLong: 7n, rawBasisShort: 7n, adlLong: 1_000_000_000n, adlShort: 1_000_000_000n,
    params: null as never, ...over,
  });
  it("a stale oracle read from the chain pauses the market while the service is down", () => {
    const s = withChain(state({}), view({}));
    expect(s).toMatchObject({ markPrice: "5100000", oracleAgeSlots: 9_500, slot: 29_500, oiLong: "7", phase: "OPEN" });
    expect(marketStatus(s, params)).toMatchObject({ label: "Paused", stale: true });
  });
  it("keeps the phase the service derived from transfer claims", () => {
    expect(withChain(state({ phase: "FIXING_UNDER_REVIEW" }), view({ oracleAgeSlots: 10n })).phase).toBe("FIXING_UNDER_REVIEW");
  });
  it("takes the phase from the chain where the chain decides it, in the guardian's order", () => {
    expect(chainPhase("OPEN", { status: 1, deficitMode: true })).toBe("WIND_DOWN");
    expect(chainPhase("FIXING_CARRYING", { status: 0, deficitMode: true })).toBe("DEFICIT");
    expect(chainPhase("DEFICIT", { status: 0, deficitMode: false })).toBe("OPEN");
    expect(chainPhase("WIND_DOWN", { status: 0, deficitMode: false })).toBe("PRE_OPENING");
    expect(chainPhase("PRE_OPENING", { status: 0, deficitMode: false })).toBe("PRE_OPENING");
  });
});

describe("pricedInEur", () => {
  it("names only the market whose feed accepts the euro contract", () => {
    const oracle = (transferFeeOracle: string) => ({ oracle: { oracleProgram: "", feedProgram: "", feed: "", wormholeProgram: "", emitterChain: 10002, transferFeeOracle } });
    expect(pricedInEur(oracle("0xBF73a0EDd7495ad1dF3D16909417a17039623233"))).toBe(true);
    expect(pricedInEur(oracle("0x0000000000000000000000000000000000000001"))).toBe(false);
    expect(pricedInEur({})).toBe(false);
  });
});
