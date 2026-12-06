// The numbers printed in the documentation. A change of a parameter or of the SDK's arithmetic fails here first.
// The devnet run of 5 December 2026 (tests/e2e.ts) measured the same fees, margins and fill costs on chain.
import { describe, expect, it } from "vitest";
import { ALICE, BAND, BOB, CHARLIE, DAN, DEFICIT, FIXING, OI_CAP_UNITS, WALK } from "./scenario";

const n = (v: bigint | null) => (v === null ? null : Number(v) / 1e6);

describe("documentation scenario", () => {
  it("opening at 5.00: fees, margins, withdrawable", () => {
    expect([ALICE, BOB, CHARLIE].map((t) => [n(t.fee), n(t.equity), n(t.initialMargin), n(t.maintenanceMargin), n(t.withdrawable)])).toEqual([
      [3, 1997, 1500, 300, 497],
      [2, 1998, 1000, 200, 998],
      [1, 504, 500, 100, 4],
    ]);
    expect(n(OI_CAP_UNITS)).toBe(5000);
    expect([n(BAND.low), n(BAND.high)]).toEqual([4.85, 5.15]);
  });

  it("liquidation levels", () => {
    expect(ALICE.liquidation).toBeNull();
    expect([n(BOB.liquidation), n(BOB.bankrupt)]).toEqual([12.491666, 14.99]);
    expect([n(CHARLIE.liquidation), n(CHARLIE.bankrupt)]).toEqual([8.366666, 10.04]);
  });

  it("Dan's fill at the top of the band", () => {
    expect([n(DAN.spread), n(DAN.fee), DAN.premium, n(DAN.impact), n(DAN.total)]).toEqual([6, 0.4, 3529n, 5.9993, 12.3993]);
    expect(n(DAN.markAfter)).toBe(5.000091);
  });

  it("the walk from 5 to 10, the liquidation and ADL", () => {
    expect(WALK.length - 1).toBe(24);
    expect(FIXING.step).toBe(18);
    expect(n(FIXING.at)).toBe(8.512156);
    expect([n(FIXING.charlieEquityAt), n(FIXING.charlieMmAt), n(FIXING.liqFee), n(FIXING.charlieLeft)]).toEqual([152.7844, 170.24312, 8.512156, 144.272244]);
    expect(n(FIXING.aliceAfter)).toBe(200);
    expect([n(FIXING.aliceFirst), n(FIXING.aliceSecond), n(FIXING.aliceProfit), n(FIXING.aliceFull)]).toEqual([1053.6468, 297.5688, 1351.2156, 1500]);
    expect([n(FIXING.bobLoss), n(FIXING.bobEquityAfter), n(FIXING.bobMmAfter)]).toEqual([1000, 998, 400]);
    // zero-sum: Alice's profit is Bob's and Charlie's losses
    expect(FIXING.aliceProfit).toBe(FIXING.bobLoss + FIXING.charlieLoss);
  });

  it("the deficit split", () => {
    expect([n(DEFICIT.loss), n(DEFICIT.bobEquity), n(DEFICIT.uncovered), n(DEFICIT.alicePaid), n(DEFICIT.charliePaid)]).toEqual([600, 504, 96, 302.4, 201.6]);
  });
});
