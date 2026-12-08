import type { TransferClaimView } from "@ballmark/sdk/api-types";
import { describe, expect, it } from "vitest";
import { claimPath, lifecycle, pendingStage, stageSummary, transferStage } from "./transfer";

const T0 = Date.parse("2026-12-05T12:00:00Z");
const uma = (over: Partial<NonNullable<TransferClaimView["uma"]>> = {}): NonNullable<TransferClaimView["uma"]> => ({
  assertionId: `0x${"ab".repeat(32)}`, asserter: "0x18905069adE333C79F444f6a7B070A88D6953CB6", assertedAt: T0 / 1000, challengeEndsAt: T0 / 1000 + 7_200,
  txHash: `0x${"cd".repeat(32)}`, block: 100, disputed: false, wormholeSequence: null, delivered: false, ...over,
});
const claim = (over: Partial<TransferClaimView>): TransferClaimView => ({
  id: "c1", player: "Test Player", feeUsd: "10000000", source: "TEST", proposer: "p", proposedAt: new Date(T0 - 60_000).toISOString(),
  document: { url: null, sha256: "00", bytes: 1, contentType: "text/plain", fetchedAt: new Date(T0 - 60_000).toISOString() },
  status: "PROPOSED", history: [{ at: new Date(T0 - 60_000).toISOString(), status: "PROPOSED", by: "p" }], execution: null, uma: null, ...over,
});
const states = (c: TransferClaimView, now: number) => lifecycle(c, now).map((s) => s.state);

describe("transferStage", () => {
  it("follows the claim through UMA and Wormhole", () => {
    expect(transferStage(claim({}), T0)).toBe("proposed");
    expect(transferStage(claim({ status: "UNDER_REVIEW", uma: uma() }), T0 + 1_000)).toBe("challenge");
    expect(transferStage(claim({ status: "UNDER_REVIEW", uma: uma() }), T0 + 7_200_000)).toBe("settling");
    expect(transferStage(claim({ status: "UNDER_REVIEW", uma: uma({ disputed: true }) }), T0 + 1_000)).toBe("disputed");
    expect(transferStage(claim({ status: "APPROVED", uma: uma() }), T0)).toBe("delivering");
    expect(transferStage(claim({ status: "CARRYING", uma: uma({ delivered: true }) }), T0)).toBe("walking");
  });
  it("the market trades as usual only while the fee is on its way", () => {
    expect(["challenge", "settling", "disputed", "delivering"].every((s) => pendingStage(s as never))).toBe(true);
    expect(["proposed", "walking", "done", "rejected"].some((s) => pendingStage(s as never))).toBe(false);
  });
});

describe("stageSummary", () => {
  it("names the end of the challenge period and the time left", () => {
    const s = stageSummary(claim({ status: "UNDER_REVIEW", uma: uma() }), T0 + 3_600_000);
    expect(s.title).toBe("Challenge period on UMA");
    expect(s.text).toContain("1 h from now");
    expect(s.text).toContain("2026");
  });
  it("names the Wormhole message once it is published", () => {
    expect(stageSummary(claim({ status: "APPROVED", uma: uma({ wormholeSequence: "42" }) }), T0).text).toContain("Wormhole message 42");
  });
  it("tells why a claim was rejected", () => {
    expect(stageSummary(claim({ status: "REJECTED" }), T0).text).toContain("dropped");
    expect(stageSummary(claim({ status: "REJECTED", uma: uma({ disputed: true }) }), T0).text).toContain("not true");
    expect(stageSummary(claim({ status: "REJECTED", uma: uma({ delivered: true, wormholeSequence: "1" }) }), T0).text).toContain("newer verified fee");
  });
});

describe("lifecycle", () => {
  it("a proposal has done its first step and waits for submission", () => {
    expect(states(claim({}), T0)).toEqual(["done", "next", "next", "next", "next"]);
  });
  it("marks the current step", () => {
    expect(states(claim({ status: "UNDER_REVIEW", uma: uma() }), T0)).toEqual(["done", "current", "next", "next", "next"]);
    expect(states(claim({ status: "UNDER_REVIEW", uma: uma({ disputed: true }) }), T0)).toEqual(["done", "done", "current", "next", "next"]);
    expect(states(claim({ status: "APPROVED", uma: uma() }), T0)).toEqual(["done", "done", "done", "current", "next"]);
    expect(states(claim({ status: "CARRYING", uma: uma({ delivered: true }) }), T0)).toEqual(["done", "done", "done", "done", "current"]);
    expect(states(claim({ status: "DONE", uma: uma({ delivered: true }) }), T0)).toEqual(["done", "done", "done", "done", "done"]);
  });
  it("marks where a rejected claim stopped", () => {
    expect(states(claim({ status: "REJECTED" }), T0)).toEqual(["done", "failed", "skipped", "skipped", "skipped"]);
    expect(states(claim({ status: "REJECTED", uma: uma({ disputed: true }) }), T0)).toEqual(["done", "done", "failed", "skipped", "skipped"]);
    expect(states(claim({ status: "REJECTED", uma: uma({ delivered: true }) }), T0)).toEqual(["done", "done", "done", "done", "failed"]);
  });
  it("a disputed assertion is labelled as decided by the vote", () => {
    expect(lifecycle(claim({ status: "UNDER_REVIEW", uma: uma({ disputed: true }) }), T0)[2].label).toContain("UMA's vote");
  });
});

describe("claimPath", () => {
  it("puts the claim under its market", () => {
    expect(claimPath("brindlemoor", "mxdda45y-c4e3b8c9")).toBe("/markets/brindlemoor/transfers/mxdda45y-c4e3b8c9");
  });
  it("encodes both parts", () => {
    expect(claimPath("a b", "x/y?z")).toBe("/markets/a%20b/transfers/x%2Fy%3Fz");
  });
});
